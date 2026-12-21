// Disposable desktop authority and Chromium only. No installed profile or OS trust changes.
import { desktop } from "./fixtures/rc8-desktop.mjs";
import { chromium } from "playwright";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setDefaultCACertificates } from "node:tls";
import { digest, token } from "../src/lib/local/inbound/proof.ts";
const out = process.argv[2] || "test-results/mcp-settings";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  chromiumSandbox: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
try {
  for (const lang of ["en", "it"]) {
    const f = await desktop();
    const it = lang === "it",
      t = (en, italian) => (it ? italian : en);
    const context = await browser.newContext({
      locale: it ? "it-IT" : "en-GB",
      viewport: { width: 1440, height: 1000 },
      extraHTTPHeaders: { "x-siaas-desktop-key": f.key },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    const api = "/api/local/mcp-server",
      admin = (action, input = {}, code = 200) =>
        f.get(api, { action, ...input }, code);
    const role = (role, name) => page.getByRole(role, { name, exact: true });
    const button = (en, it) => role("button", t(en, it));
    const label = (en, it) => page.getByLabel(t(en, it), { exact: true });
    const panel = page.locator(".mcp-settings");
    const shot = async (name, locator) => {
      await page.evaluate(() => document.fonts.ready);
      assert(
        await panel.evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
        "panel width " + name,
      );
      await (locator || page).screenshot({
        path: join(out, lang + "-" + name + ".png"),
        animations: "disabled",
      });
    };
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    const base = "https://127.0.0.1:" + port,
      resource = base + "/mcp";
    try {
      await f.start();
      for (const action of [
        "status",
        "certificate",
        "register",
        "options",
        "configure",
        "start",
        "consent",
        "revoke",
      ]) {
        const r = await fetch(f.origin + api, {
          method: "POST",
          headers: { origin: f.origin, "content-type": "application/json" },
          body: JSON.stringify({ action }),
        });
        assert.equal(r.status, 403);
      }
      await admin("options", { project: f.project.id }, 403);
      await admin("configure", {
        settings: { enabled: false, host: "127.0.0.1", port },
      });
      await page.goto(f.origin + "/?lang=" + lang);
      await button("Settings", "Impostazioni").click();
      await button("MCP Server", "Server MCP").focus();
      await page.keyboard.press("Enter");
      const toggle = role(
        "switch",
        t("Enable MCP Server", "Abilita server MCP"),
      );
      await button("Create certificate", "Crea certificato").waitFor();
      assert(await toggle.isDisabled());
      assert(!(await toggle.isChecked()));
      await shot("off");
      await button("Create certificate", "Crea certificato").click();
      const exp = button("Export public PEM", "Esporta PEM pubblico");
      await exp.waitFor();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        exp.click(),
      ]);
      const pem = readFileSync(await download.path(), "utf8");
      const initial = await admin("status");
      assert(initial.certificate.valid);
      assert.equal(pem, initial.certificate.pem);
      assert(!JSON.stringify(initial).includes("PRIVATE KEY"));
      setDefaultCACertificates([pem]);
      await toggle.click();
      await button("Start", "Avvia").waitFor();
      await admin(
        "options",
        { project: f.project.id, assistant: f.outside.id },
        403,
      );
      const target = { project: f.project.id, assistant: f.a.id };
      const { choices } = await admin("options", target);
      assert(choices["assistants.execute"]);
      assert(!choices["projects.import"]);
      assert(!choices["projects.update"]);
      assert(!choices["actions.execute"]);
      await button("Start", "Avvia").click();
      await panel.getByRole("alert").waitFor();
      assert(!(await admin("status")).running);
      await shot("error");
      probe.close();
      await once(probe, "close");
      await button("Start", "Avvia").click();
      await button("Restart", "Riavvia").waitFor();
      await button("Restart", "Riavvia").click();
      await button("Add client", "Aggiungi client").click();
      const dpop = role("radio", t("DPoP (recommended)", "DPoP (consigliato)"));
      assert(await dpop.isChecked());
      const name = label("Client name", "Nome client"),
        callback = label("Exact OAuth callback", "Callback OAuth esatto");
      const redirect_uri =
        "http://127.0.0.1:" + (port === 45672 ? 45673 : 45672) + "/callback";
      await name.fill("Studio Reader");
      await callback.fill("https://wrong.invalid");
      const reg = button("Register client", "Registra client");
      assert(await reg.isDisabled());
      await callback.fill(redirect_uri);
      await role(
        "radio",
        t("Bearer · read only", "Bearer · sola lettura"),
      ).click();
      await label("Project", "Progetto").selectOption(f.project.id);
      const scope = label("Operation scope", "Ambito operazione");
      await scope.waitFor();
      assert(
        (await scope.locator("option").allTextContents()).every((x) =>
          x.endsWith(".read"),
        ),
      );
      await button("Add permission", "Aggiungi permesso").click();
      assert(await reg.isDisabled());
      await role(
        "checkbox",
        t(
          "I accept the replay risk for this client",
          "Accetto il rischio di riutilizzo per questo client",
        ),
      ).check();
      await shot("enroll", panel.locator("fieldset"));
      await reg.click();
      await button("Revoke", "Revoca").waitFor();
      const c = (await admin("status")).clients[0];
      assert.equal(c.mode, "bearer");
      assert.equal(c.rights.length, 1);
      const client_id = c.id;
      for (const grant of [false, true]) {
        const state = token() + "+/=",
          verifier = token();
        const redirect = fetch(
          base +
            "/authorize?" +
            new URLSearchParams({
              response_type: "code",
              resource,
              client_id,
              redirect_uri,
              scope: "projects.read",
              state,
              code_challenge: digest(verifier),
              code_challenge_method: "S256",
            }),
          { redirect: "manual", signal: AbortSignal.timeout(30000) },
        );
        const approve = button("Approve", "Approva");
        await approve.waitFor();
        if (grant) await shot("consent");
        await (grant ? approve : button("Refuse", "Rifiuta")).click();
        const response = await redirect;
        assert.equal(response.status, 302);
        const url = new URL(response.headers.get("location"));
        assert.equal(url.origin + url.pathname, redirect_uri);
        assert.deepEqual(url.searchParams.getAll("iss"), [base]);
        assert.deepEqual(url.searchParams.getAll("state"), [state]);
        if (!grant) {
          assert.equal(url.searchParams.get("error"), "access_denied");
          assert(!url.searchParams.has("code"));
          await approve.waitFor({ state: "hidden" });
          continue;
        }
        const r = await fetch(base + "/token", {
          method: "POST",
          body: new URLSearchParams({
            code: url.searchParams.get("code"),
            client_id,
            grant_type: "authorization_code",
            code_verifier: verifier,
            redirect_uri,
            resource,
          }),
        });
        assert.equal(r.status, 200);
        const pair = await r.json();
        assert.equal(pair.expires_in, 120);
        const send = () =>
          fetch(resource, {
            method: "POST",
            headers: {
              authorization: "Bearer " + pair.access_token,
              "mcp-protocol-version": "2025-11-25",
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
              id: 1,
              jsonrpc: "2.0",
              method: "tools/list",
            }),
          });
        assert.equal((await send()).status, 200);
        await page.getByText(t("Active", "Attivo"), { exact: true }).waitFor();
        await page
          .locator("summary")
          .filter({
            hasText: t("Permissions and expiry", "Permessi e scadenza"),
          })
          .click();
        await shot("active");
        const content = await panel.innerText();
        for (const secret of [pair.access_token, pair.refresh_token, verifier])
          assert(!content.includes(secret));
        await button("Revoke", "Revoca").click();
        await button("Cancel", "Annulla").click();
        assert.equal((await send()).status, 200);
        await button("Revoke", "Revoca").click();
        await button("Confirm", "Conferma").click();
        await page
          .getByText(new RegExp(t("Client revoked", "Client revocato")))
          .waitFor();
        assert.equal((await send()).status, 401);
      }
      await button("Add client", "Aggiungi client").click();
      await name.fill("Private desktop");
      await callback.fill(redirect_uri);
      await label(
        "ES256 public key thumbprint",
        "Impronta della chiave pubblica ES256",
      ).fill(token());
      await label("Project", "Progetto").selectOption(f.project.id);
      const assistant = label("Assistant", "Assistente");
      assert(
        !(await assistant.locator("option").allTextContents()).some((s) =>
          s.includes("Other project"),
        ),
      );
      await assistant.selectOption(f.a.id);
      await scope.selectOption("assistants.read");
      assert(
        !(await scope.locator("option").allTextContents()).includes(
          "projects.read",
        ),
      );
      await role("radio", t("Ask", "Chiedi")).check();
      await button("Add permission", "Aggiungi permesso").click();
      await shot("dpop", panel.locator("fieldset"));
      await reg.click();
      await button("Revoke", "Revoca").waitFor();
      const reader = (await admin("status")).clients[0];
      assert.equal(reader.rights[0].decision, "ask");
      assert.equal(reader.rights[0].assistant, f.a.id);
      assert(reader.thumb);
      await button("Stop", "Arresta").click();
      await button("Start", "Avvia").waitFor();
      await toggle.click();
      await button("Confirm", "Conferma").click();
      await page
        .getByText(t("Disabled", "Disabilitato"), { exact: true })
        .waitFor();
      const key = join(f.db.directory, "rc9-listener.key");
      renameSync(key, key + ".lost");
      await button("Refresh status", "Aggiorna stato").click();
      await page
        .getByText(new RegExp(t("Invalid certificate", "Certificato o chiave")))
        .waitFor();
      assert(await exp.isDisabled());
      assert(await toggle.isDisabled());
      await page
        .locator("summary")
        .filter({ hasText: t("Fingerprint", "Impronta") })
        .click();
      await button("Replace certificate", "Sostituisci certificato").click();
      await button("Confirm", "Conferma").click();
      await page
        .getByText(new RegExp(t("Valid until", "Valido fino al")))
        .waitFor();
      assert.notEqual(
        (await admin("status")).certificate.fingerprint,
        initial.certificate.fingerprint,
      );
      await shot("trust");
      await page.setViewportSize({ width: 720, height: 960 });
      await shot("compact");
      assert.deepEqual(errors, []);
      console.log(
        "PASS",
        lang,
        "desktop-only admin, keyboard, OFF, HTTPS export, occupied port recovery, controls, Bearer risk consent, refusal, PKCE, issuer, live revocation, DPoP Ask, invalid key, rotation, responsive layout",
      );
    } catch (e) {
      await page.screenshot({ path: join(out, "failure.png") }).catch(() => {});
      throw e;
    } finally {
      if (probe.listening) probe.close();
      await context.close();
      await f.close();
    }
  }
} finally {
  await browser.close();
}

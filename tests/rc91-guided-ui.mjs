// Two sandboxed renderers with separate compiled desktop authorities.
// Scripted operator actions on synthetic fixtures only. No native acceptance.
import { chromium } from "playwright";
import { desktop } from "./fixtures/rc8-desktop.mjs";
import { mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
  chromiumSandbox: true,
});
try {
  for (const lang of ["it", "en"]) {
    const t = (en, it) => (lang === "it" ? it : en);
    const a = await desktop(),
      b = await desktop(true);
    const errors = [];
    const contexts = [];
    const status = (f) => f.get("/api/local/mcp-server", { action: "status" });
    async function open(f) {
      await f.start();
      const ctx = await browser.newContext({
        locale: t("en-GB", "it-IT"),
        viewport: { width: 1366, height: 840 },
      });
      contexts.push(ctx);
      const page = await ctx.newPage();
      page.setDefaultTimeout(12000);
      page.on("pageerror", (e) => errors.push(e.name));
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === f.origin
          ? route.continue({
              headers: {
                ...route.request().headers(),
                "x-siaas-desktop-key": f.key,
              },
            })
          : route.abort(),
      );
      await page.goto(f.origin + "/?lang=" + lang);
      const button = (en, it) =>
        page.getByRole("button", { name: t(en, it), exact: true });
      await button("Settings", "Impostazioni").click();
      await button("MCP Server", "Server MCP").focus();
      await page.keyboard.press("Enter");
      const panel = page.locator(".mcp-settings");
      await panel.locator(".mcp-identity").waitFor();
      async function shot(key, target = panel) {
        await page.evaluate(() => document.fonts.ready);
        assert(
          await panel.evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
          key + " overflow",
        );
        if (out)
          await target.screenshot({
            path: out + "/" + lang + "-" + key + ".png",
            animations: "disabled",
          });
      }
      return {
        page,
        button,
        panel,
        shot,
        summary: (str) => panel.locator("summary").filter({ hasText: str }),
      };
    }
    async function file(view, button) {
      const [download] = await Promise.all([
        view.page.waitForEvent("download"),
        button.click(),
      ]);
      return await download.path();
    }
    try {
      const x = await open(a),
        y = await open(b);
      await x.shot("01-profile");
      const toggle = y.panel.getByRole("switch");
      assert(await toggle.isDisabled());
      await y.button("Create certificate", "Crea certificato").click();
      const pem = await file(
        y,
        y.button("Export public PEM", "Esporta PEM pubblico"),
      );
      await toggle.click();
      await y.button("Start", "Avvia").click();
      await y.button("Restart", "Riavvia").waitFor();
      await y.summary(/Fingerprint, trust|Impronta, attendibilità/).click();
      const cert = (await status(b)).certificate;
      assert.equal(readFileSync(pem, "utf8"), cert.pem);
      await y.panel.getByText(cert.fingerprint, { exact: true }).waitFor();
      await x.summary(/Connect to another|Collega un’altra/).click();
      await x.panel.locator('input[type="file"]').setInputFiles(pem);
      await x.panel.getByText(cert.fingerprint, { exact: true }).waitFor();
      const trust = x.button("Trust this instance", "Autorizza questa istanza");
      assert(await trust.isDisabled());
      await x.shot("02-trust", x.panel.locator(".mcp-peer"));
      await x.panel
        .getByText(/I verified the destination|Ho verificato la destinazione/)
        .click();
      await trust.click();
      const request = await file(
        x,
        x.button("Export public request", "Esporta richiesta pubblica"),
      );
      const body = readFileSync(request, "utf8");
      assert.equal(JSON.parse(body).fingerprint, cert.fingerprint);
      await y.button("Add client", "Aggiungi client").click();
      const upload = y.panel.locator('input[accept=".json"]');
      await upload.setInputFiles({
        name: "invalid.json",
        mimeType: "application/json",
        buffer: Buffer.from(body.replace("28976", "28975")),
      });
      await y.panel.getByText(/Wrong request|Richiesta, porta/).waitFor();
      await upload.setInputFiles(request);
      await y.panel
        .getByText(JSON.parse(body).thumb, { exact: true })
        .waitFor();
      assert.equal((await status(b)).clients.length, 0);
      await y.page
        .getByLabel(t("Project", "Progetto"), { exact: true })
        .selectOption(b.project.id);
      await y.button("Add permission", "Aggiungi permesso").click();
      const register = y.button("Register client", "Registra client");
      assert(await register.isDisabled());
      await y.shot(
        "03-register",
        y.panel
          .locator("fieldset")
          .filter({ hasText: /New client|Nuovo client/ })
          .first(),
      );
      await y.panel
        .getByText(/I compared both|Ho confrontato entrambi/)
        .click();
      await register.click();
      await y.button("Revoke", "Revoca").waitFor();
      const [client] = (await status(b)).clients;
      assert.equal(client.thumb, JSON.parse(body).thumb);
      assert.equal(client.rights.length, 1);
      await x.page
        .getByLabel(t("Public client ID", "ID client pubblico"), {
          exact: true,
        })
        .fill(client.id);
      const ask = x.button("Request consent", "Richiedi consenso");
      await ask.click();
      await y.button("Refuse", "Rifiuta").click();
      await x.panel
        .getByText(/Connection not confirmed|Connessione non confermata/)
        .waitFor();
      assert(!(await status(b)).clients[0].refreshUntil);
      await ask.click();
      await y.button("Approve", "Approva").waitFor();
      await y.shot(
        "04-consent",
        y.panel
          .locator(".mcp-note")
          .filter({ has: y.button("Approve", "Approva") }),
      );
      await y.button("Approve", "Approva").click();
      await x.button("Refresh and verify", "Rinnova e verifica").waitFor();
      await x.page.setViewportSize({ width: 1024, height: 768 });
      await x.shot("05-grant", x.panel.locator(".mcp-peer"));
      assert(!(await status(a)).settings.enabled);
      await x.button("Revoke grant", "Revoca consenso").click();
      await x.button("Cancel", "Annulla").click();
      assert((await status(b)).clients[0].refreshUntil);
      await x.button("Revoke grant", "Revoca consenso").click();
      await x.button("Confirm", "Conferma").click();
      await ask.waitFor();
      assert(!(await status(b)).clients[0].refreshUntil);
      await toggle.click();
      await y.button("Confirm", "Conferma").click();
      const replace = y.button(
        "Replace certificate",
        "Sostituisci certificato",
      );
      await replace.click();
      await y.button("Confirm", "Conferma").click();
      await y.panel
        .getByText(cert.fingerprint, { exact: true })
        .waitFor({ state: "detached" });
      assert.notEqual(
        (await status(b)).certificate.fingerprint,
        cert.fingerprint,
      );
      // Synthetic status fault only. Real failed close is covered by rc9-disable.
      let fenced = true;
      const stopped = await status(a);
      await x.page.route("**/api/local/mcp-server", (route) => {
        const action = route.request().postDataJSON().action;
        if (action === "status" && fenced)
          return route.fulfill({ json: { ...stopped, shutdownPending: true } });
        if (action === "stop") fenced = false;
        return route.fallback();
      });
      const retry = x.button("Retry stop", "Riprova arresto");
      await retry.waitFor();
      assert(await x.panel.getByRole("switch").isDisabled());
      await x.shot("06-recovery");
      await retry.click();
      await retry.waitFor({ state: "detached" });
      assert(!fenced);
      assert(!(await status(a)).settings.enabled);
      assert.deepEqual(errors, []);
      console.log(
        "PASS",
        lang,
        "two Settings views, manual trust, draft import, owner gates, refusal, approval, cancellation, revocation and renewal",
      );
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
      await Promise.all([a.close(), b.close()]);
    }
  }
} finally {
  await browser.close();
}

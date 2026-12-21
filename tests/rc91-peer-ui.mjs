// Sandboxed Chromium, two production Next backends, disposable profile receipts.
// Destination administration and clipboard outcomes are scripted.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import { desktop } from "./fixtures/rc8-desktop.mjs";

const browser = await chromium.launch({
  chromiumSandbox: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
try {
  for (const lang of ["en", "it"]) {
    const a = await desktop(),
      b = await desktop(true);
    const t = (en, it) => (lang === "it" ? it : en);
    const admin = (f, action, data = {}) =>
      f.get("/api/local/mcp-server", { action, ...data });
    const context = await browser.newContext({
      locale: t("en-GB", "it-IT"),
      viewport: { width: 1440, height: 1000 },
    });
    try {
      await a.start();
      await b.start();
      const { certificate } = await admin(b, "certificate", { previous: null });
      await admin(b, "configure", {
        settings: { enabled: true, port: 28976, host: "127.0.0.1" },
      });
      await admin(b, "start");
      const page = await context.newPage();
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === a.origin
          ? route.continue({
              headers: {
                ...route.request().headers(),
                "x-siaas-desktop-key": a.key,
              },
            })
          : route.abort(),
      );
      await page.addInitScript(() =>
        Object.defineProperty(navigator, "clipboard", {
          value: {
            writeText: async (text) => {
              if (window.copied) throw Error();
              window.copied = text;
            },
          },
        }),
      );
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.name));
      const button = (en, it) =>
        page.getByRole("button", { name: t(en, it), exact: true });
      await page.goto(a.origin + "/?lang=" + lang);
      await button("Settings", "Impostazioni").click();
      await button("MCP Server", "Server MCP").focus();
      await page.keyboard.press("Enter");
      const panel = page.locator(".mcp-settings");
      await panel
        .locator("summary")
        .filter({
          hasText: t(
            "Connect to another Personal instance",
            "Collega un’altra istanza Personal",
          ),
        })
        .click();
      await panel
        .locator("input[type=file]")
        .setInputFiles({
          name: "peer.pem",
          mimeType: "application/x-pem-file",
          buffer: Buffer.from(certificate.pem),
        });
      await panel.getByText(certificate.fingerprint, { exact: true }).waitFor();
      const trust = button("Trust this instance", "Autorizza questa istanza");
      assert(await trust.isDisabled());
      await panel
        .getByText(/I verified the destination|Ho verificato la destinazione/)
        .click();
      await trust.click();
      const copy = button("Copy DPoP thumbprint", "Copia impronta DPoP");
      await copy.click();
      await panel.getByText(t("Copied", "Copiato"), { exact: true }).waitFor();
      const { trust: info } = await admin(a, "peerStatus");
      assert.equal(await page.evaluate(() => window.copied), info.thumb);
      await copy.click();
      await panel.getByText(/Copy failed|Copia non riuscita/).waitFor();
      const { id: client } = await admin(b, "register", {
        client: {
          mode: "dpop",
          name: "Primary",
          thumb: info.thumb,
          redirect: info.callback,
          expires: Date.now() + 3600000,
          rights: [
            {
              operation: "projects.read",
              decision: "allow",
              project: b.project.id,
            },
          ],
        },
      });
      await page
        .getByLabel(t("Public client ID", "ID client pubblico"), {
          exact: true,
        })
        .fill(client);
      await button("Request consent", "Richiedi consenso").click();
      let consent = false;
      for (let i = 0; i < 120; i++) {
        const [q] = (await admin(b, "status")).pending;
        if (q) {
          assert.equal(q.client, client);
          assert.equal(q.scope, "projects.read");
          await admin(b, "consent", { id: q.id, allow: true });
          consent = true;
          break;
        }
        await wait(50);
      }
      assert(consent);
      await panel
        .getByText(
          t("DPoP authentication verified", "Autenticazione DPoP verificata"),
        )
        .waitFor();
      await button("Refresh and verify", "Rinnova e verifica").click();
      await panel
        .getByText(
          t("Grant renewed and verified", "Consenso rinnovato e verificato"),
        )
        .waitFor();
      assert(!(await admin(a, "status")).settings.enabled);
      assert.deepEqual(errors, []);
      console.log(
        "PASS",
        lang,
        "peer Settings approval, copy outcomes, DPoP and refresh",
      );
    } finally {
      await context.close();
      await Promise.all([a.close(), b.close()]);
    }
  }
} finally {
  await browser.close();
}

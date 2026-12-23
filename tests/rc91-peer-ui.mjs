// Sandboxed Chromium, two production Next backends, disposable profile receipts.
// Destination administration and clipboard outcomes are scripted.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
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
      await panel.locator("input[type=file]").setInputFiles({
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
            ...(lang === "en"
              ? [
                  {
                    operation: "assistants.execute",
                    decision: "allow",
                    project: b.project.id,
                    assistant: b.a.id,
                  },
                ]
              : []),
          ],
        },
      });
      await page
        .getByLabel(t("Public client ID", "ID client pubblico"), {
          exact: true,
        })
        .fill(client);
      if (lang === "en") {
        await panel
          .locator("summary")
          .filter({ hasText: "Requested permissions" })
          .click();
        await panel
          .getByRole("checkbox", { name: "assistants.execute", exact: true })
          .check();
      }
      // Seed only these throwaway profiles. No saturation campaign.
      const seed = (fn) => {
        const db = new DatabaseSync(
          join(b.db.directory, "rc9-authorization.sqlite"),
        );
        try {
          fn(db);
        } finally {
          db.close();
        }
      };
      seed((db) =>
        db
          .prepare(
            `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3968)
        INSERT INTO spent SELECT 'ui-'||i,?,? FROM n`,
          )
          .run(client, Date.now() + 3600000),
      );
      await button("Request consent", "Richiedi consenso").click();
      let consent = false;
      for (let i = 0; i < 120; i++) {
        const [q] = (await admin(b, "status")).pending;
        if (q) {
          assert.equal(q.client, client);
          assert.equal(
            q.scope,
            lang === "en"
              ? "projects.read assistants.execute"
              : "projects.read",
          );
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
      const warning = t(
        "Remaining refreshes at last check",
        "Rinnovi disponibili all’ultima verifica",
      );
      await panel.getByText(warning + ": 128.", { exact: false }).waitFor();
      await button("Refresh and verify", "Rinnova e verifica").click();
      await panel
        .getByText(
          t("Grant renewed and verified", "Consenso rinnovato e verificato"),
        )
        .waitFor();
      await panel.getByText(warning + ": 127.", { exact: false }).waitFor();
      assert(!(await admin(a, "status")).settings.enabled);
      await page.goto(a.origin + "/?lang=" + lang + "&project=" + a.project.id);
      await button("Project actions", "Azioni progetto").click();
      await page
        .getByRole("menuitem", {
          name: t("Configuration", "Configurazione"),
          exact: true,
        })
        .click();
      await button("MCP", "MCP").click();
      const remote = page
        .locator("details")
        .filter({
          has: page.locator("summary").filter({
            hasText: t(
              "Remote Personal operations",
              "Operazioni Personal remote",
            ),
          }),
        })
        .last();
      await remote.locator("summary").first().click();
      const discover = button(
        "Discover authorized operations",
        "Cerca operazioni autorizzate",
      );
      await discover.click();
      await remote.getByText(/2025-11-25/).waitFor();
      const operations = remote.getByLabel(
        t("Remote operation", "Operazione remota"),
        { exact: true },
      );
      const run = button("Send once", "Invia una volta");
      const approve = async () => {
        assert(await run.isDisabled());
        await remote
          .getByRole("checkbox", {
            name: t(
              "Approve this remote read",
              "Approva questa lettura remota",
            ),
          })
          .check();
        await run.click();
      };
      await operations.selectOption("projects.list");
      await approve();
      await remote.getByText(/Studio ·/).waitFor();
      await operations.selectOption("projects.read");
      const project = remote.getByLabel(
        t("Remote project", "Progetto remoto"),
        { exact: true },
      );
      assert.equal(
        await remote.locator("datalist option").first().getAttribute("value"),
        b.project.id,
      );
      await project.fill(b.project.id);
      await approve();
      await remote.locator("pre").filter({ hasText: b.project.id }).waitFor();
      if (lang === "en") {
        await operations.selectOption("assistants.execute");
        await project.fill(b.project.id);
        await remote
          .getByLabel("Remote assistant", { exact: true })
          .fill(b.a.id);
        assert.notEqual(
          await remote
            .getByLabel("Current revision", { exact: true })
            .inputValue(),
          "",
        );
        await remote
          .getByRole("combobox", { name: /Language/ })
          .selectOption("en");
        await remote.getByLabel("Question", { exact: true }).fill("7 * 6");
        assert(await run.isDisabled());
        await remote
          .getByRole("checkbox", {
            name: "Approve this remote change or execution",
          })
          .check();
        await run.click();
        await remote
          .locator("pre")
          .filter({ hasText: '"text": "42"' })
          .waitFor();
        assert.equal(b.prompts.length, 0);
        await operations.selectOption("projects.read");
        console.log(
          "PASS EN multi-scope consent and explicit remote arithmetic",
        );
      }
      await project.fill(b.outside.project_id);
      await approve();
      await remote.getByText(/Permission denied|Permesso negato/).waitFor();
      seed((db) => db.exec("UPDATE admission SET calls=100000 WHERE id=1"));
      await discover.click();
      await remote.getByText(/2025-11-25/).waitFor();
      await operations.selectOption("projects.list");
      await approve();
      await remote
        .getByText(/Request refused before execution|Richiesta rifiutata prima/)
        .waitFor();
      console.log(
        "PASS",
        lang,
        "refresh warning on grant and rotation, pre-dispatch rejection",
      );
      await admin(b, "stop");
      await discover.click();
      await remote.getByText(/Disconnected|Disconnesso/).waitFor();
      console.log(
        "PASS",
        lang,
        "project MCP, explicit read, remote selector, permission and disconnected states",
      );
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

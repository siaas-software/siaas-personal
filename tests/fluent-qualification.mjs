import { fixtureEnv } from "./rc71-profile.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
// Run from the checkout containing the managed production build. RSS uses Linux procfs.
const [mode, output] = process.argv.slice(2);
assert(
  ["measure", "capture", "review", "before"].includes(mode),
  "Use measure, capture, review or before OUTPUT_DIRECTORY",
);
if (mode !== "measure") assert(output, "Capture requires an output directory");
import { chromium } from "playwright";
const take = async () => {
  const tmp = await mkdtemp(join(tmpdir(), "siaas-fluent-"));
  const key = randomBytes(32).toString("hex");
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const origin = "http://127.0.0.1:" + port,
    headers = {
      "x-siaas-desktop-key": key,
      origin,
      "Content-Type": "application/json",
    };
  const start = performance.now();
  const server = spawn(
    process.execPath,
    [resolve(".next/standalone/server.js")],
    {
      env: {
        ...process.env,
        NODE_ENV: "production",
        VERCEL: "0",
        HOSTNAME: "127.0.0.1",
        PORT: String(port),
        SIAAS_RUNTIME: "desktop",
        SIAAS_DESKTOP_DEV: "1",
        SIAAS_DESKTOP_ORIGIN: origin,
        SIAAS_DESKTOP_KEY: key,
        ...fixtureEnv(tmp),
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: "ignore",
    },
  );
  let browser;
  try {
    for (let n = 0; ; n++) {
      try {
        if ((await fetch(origin, { headers })).ok) break;
      } catch {}
      if (n >= 160) throw Error("Local server failed to start");
      await sleep(25);
    }
    const serverMs = performance.now() - start;
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
      headless: true,
    });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { "x-siaas-desktop-key": key },
    });
    const failures = [];
    const outside = [];
    page.on("pageerror", (e) => failures.push(e.message));
    page.on("console", (m) => {
      if (
        mode === "review" &&
        m.location().url === origin + "/api/local/knowledge/web" &&
        m
          .text()
          .startsWith(
            "Failed to load resource: the server responded with a status of 400",
          )
      )
        return;
      if (m.type() === "error") failures.push(m.text());
    });
    page.on("request", (r) => {
      if (new URL(r.url()).origin !== origin)
        outside.push(new URL(r.url()).origin);
    });
    if (mode === "review" || mode === "before") {
      const { reviewSurfaces } = await import("./fluent-surfaces.mjs");
      await mkdir(output, { recursive: true });
      await reviewSurfaces({
        page,
        origin,
        headers,
        output,
        baseline: mode === "before",
      });
      assert.deepEqual(outside, []);
      assert.deepEqual(failures, []);
      return { mode, errors: failures, external: outside };
    }
    const t = performance.now();
    await page.goto(origin);
    await page
      .getByRole("button", { name: "New project", exact: true })
      .first()
      .click();
    await page.getByRole("dialog", { name: "New project" }).waitFor();
    const ttiMs = performance.now() - t;
    const js = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter((r) => r.name.split("?")[0].endsWith(".js"))
        .reduce((n, r) => n + r.encodedBodySize, 0),
    );
    const cdp = await browser.newBrowserCDPSession();
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    let rss = 0;
    for (const p of processInfo.filter((p) => p.type === "renderer"))
      rss += Number(
        (await readFile("/proc/" + p.id + "/status", "utf8")).match(
          /VmRSS:\s+(\d+)/,
        )[1],
      );
    if (mode === "measure") {
      assert.deepEqual(outside, []);
      assert.deepEqual(failures, []);
      return { serverMs, ttiMs, js, rssKiB: rss };
    }
    await page.keyboard.press("Escape");
    const api = async (path, body) => {
      const r = await fetch(origin + path, {
        headers,
        ...(body && { method: "POST", body: JSON.stringify(body) }),
      });
      assert(r.ok, r.status + " " + path);
      return r.json();
    };
    const project = await api("/api/projects", { name: "Service handbook" });
    const assistant = await api("/api/assistants", {
      project_id: project.id,
      name: "Service assistant",
      model_id: null,
    });
    await api("/api/documents", {
      assistant_id: assistant.id,
      kind: "text",
      title: "Inspection schedule",
      text: "Inspect the intake filter every 500 hours.",
    });
    await mkdir(output, { recursive: true });
    const shot = async (n) => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: join(output, n + ".png"),
        animations: "disabled",
      });
    };
    await page.goto(origin + "/?project=" + project.id);
    await page
      .getByRole("button", { name: "Project actions", exact: true })
      .click();
    await page
      .getByRole("menuitem", { name: "Configuration", exact: true })
      .click();
    const dialog = page.getByRole("region", { name: "Project settings" });
    await dialog.getByLabel("Name", { exact: true }).waitFor();
    await shot("project-settings");
    await dialog
      .getByRole("button", { name: "Permissions", exact: true })
      .click();
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await dialog
      .getByLabel("Capability", { exact: true })
      .last()
      .selectOption({ label: "Other capability…" });
    await dialog
      .getByLabel("Custom capability", { exact: true })
      .fill("read_document");
    await dialog.getByRole("radio", { name: "Deny" }).last().check();
    await shot("permission-draft");
    const saved = page.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url().includes("/permissions"),
    );
    await dialog.getByRole("button", { name: "Save rules" }).click();
    assert((await saved).ok());
    await page.keyboard.press("Escape");
    await page.getByRole("heading", { name: "Service handbook." }).waitFor();
    await page.goto(origin + "/?assistant=" + assistant.id);
    const title = page.getByRole("button", {
      name: "Inspection schedule",
      exact: true,
    });
    await title.waitFor();
    await shot("workbench");
    await title.click();
    await page.getByRole("heading", { name: "Resource Inspector" }).waitFor();
    await shot("inspector");
    await page.getByRole("tab", { name: "Configuration", exact: true }).click();
    await page
      .getByRole("button", { name: "Add website", exact: true })
      .click();
    await page.getByLabel("Website URL 1").fill("https://example.org/service");
    const scope = page.getByRole("combobox", { name: "Scope", exact: true });
    if ((await scope.evaluate((el) => el.tagName)) === "SELECT")
      await scope.selectOption("section");
    else {
      await scope.click();
      await page
        .getByRole("option", { name: "Section and direct links" })
        .click();
    }
    await scope.scrollIntoViewIfNeeded();
    await shot("assistant-settings");
    const save2 = page.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url().endsWith(assistant.id),
    );
    await page
      .getByRole("button", { name: "Save settings", exact: true })
      .click();
    assert((await save2).ok());
    const ws = await api("/api/workspace");
    assert.equal(
      ws.assistants.find((a) => a.id === assistant.id).research.websites[0]
        .scope,
      "section",
    );
    await page
      .getByRole("button", { name: "Settings", exact: true })
      .first()
      .click();
    await page.getByRole("heading", { name: "About", exact: true }).waitFor();
    await shot("global-settings");
    assert.deepEqual(outside, []);
    assert.deepEqual(failures, []);
    return {
      actualScreens: 6,
      scope: "section",
      permissionsSaved: true,
      external: outside,
      errors: failures,
    };
  } finally {
    await browser?.close();
    if (server.exitCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    await rm(tmp, { recursive: true, force: true });
  }
};
for (let i = 0; i < (mode === "measure" ? 5 : 1); i++)
  console.log(JSON.stringify(await take()));

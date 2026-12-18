import { fixtureEnv } from "./rc71-profile.mjs";
// Real standalone HTTP routes, bundled parser and SQLite; only Ollama is a local fixture.
// Optional --ui requires a runnable Playwright Chromium installation.
// SIAAS_TEST_SERVER_ROOT / SIAAS_TEST_NODE also exercise an unpacked distribution.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { chromium } from "playwright";

import { randomBytes } from "node:crypto";
const before = process.argv[2] === "before",
  out = process.argv[3];
assert(out && ["before", "after"].includes(process.argv[2]));
await mkdir(out, { recursive: true });
const installed = ["qwen2.5:1.5b", "qwen2.5-coder:3b"];
let closed = false,
  online = true,
  pulls = 0;
const ollama = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (!online) {
    res.writeHead(503);
    return res.end("{}");
  }
  if (req.url === "/api/ps")
    return res.end(JSON.stringify({models: [
      {name: installed[1],size:200,size_vram:0},
      {name: installed[0],size:100,size_vram:100},
    ]}));
  if (req.url === "/api/tags")
    return res.end(
      JSON.stringify({
        models: installed.map((name, i) => ({
          name,
          digest: (i ? "b" : "a").repeat(64),
        })),
      }),
    );
  let raw = "";
  for await (const part of req) raw += part;
  const body = JSON.parse(raw || "{}");
  if (req.url === "/api/show")
    return res.end(
      JSON.stringify({
        capabilities:
          body.model === installed[0]
            ? ["completion", "tools"]
            : ["completion"],
      }),
    );
  if (req.url === "/api/pull") {
    pulls++;
    if (pulls === 1)
      res.once("close", () => {
        closed = true;
      });
    if (pulls === 2)
      return res.end(JSON.stringify({ error: "Fixture unavailable" }));
    if (pulls === 3) {
      installed.push(body.model);
      return res.end(JSON.stringify({ status: "success" }));
    }
    res.write(
      JSON.stringify({ status: "pulling", total: 100, completed: 42 }) + "\n",
    );
    return;
  }
  res.writeHead(404);
  res.end("{}");
});
await new Promise((r) => ollama.listen(0, "127.0.0.1", r));
const probe = createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const origin = `http://127.0.0.1:${port}`,
  key = randomBytes(32).toString("hex");
const directory = await mkdtemp(join(tmpdir(), "siaas-structured-api-"));
const headers = {
  origin,
  "x-siaas-desktop-key": key,
  "Content-Type": "application/json",
};
let server,
  serverExit,
  browser,
  logs = "";
async function api(path, method = "GET", body, status = 200) {
  const response = await fetch(origin + path, {
    method,
    headers,
    signal: AbortSignal.timeout(60000),
    ...(body === undefined
      ? {}
      : { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  assert(
    response.status === status,
    `${method} ${path}: ${response.status} ${text}\n${logs}`,
  );
  return JSON.parse(text);
}
try {
  const serverRoot = resolve(
    process.env.SIAAS_TEST_SERVER_ROOT || ".next/standalone",
  );
  server = spawn(
    process.env.SIAAS_TEST_NODE
      ? resolve(process.env.SIAAS_TEST_NODE)
      : process.execPath,
    [join(serverRoot, "server.js")],
    {
      cwd: serverRoot,
      env: {
        ...process.env,
        NODE_ENV: "production",
        HOSTNAME: "127.0.0.1",
        PORT: String(port),
        SIAAS_RUNTIME: "desktop",
        SIAAS_DESKTOP_DEV: "0",
        SIAAS_DESKTOP_KEY: key,
        SIAAS_DESKTOP_ORIGIN: origin,
        ...fixtureEnv(directory),
        OLLAMA_BASE_URL: `http://127.0.0.1:${ollama.address().port}`,
        VERCEL: "0",
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.stdout.on("data", (d) => (logs += d));
  serverExit = new Promise((done) => {
    server.once("exit", done);
    server.once("error", (error) => {
      logs += error.message;
      done();
    });
  });
  server.stderr.on("data", (d) => (logs += d));
  let ready = false;
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(origin, { headers })).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  assert(ready, logs);
  const project = await api(
    "/api/projects",
    "POST",
    { name: "Operations" },
    201,
  );
  const a = await api(
    "/api/assistants",
    "POST",
    {
      project_id: project.id,
      name: "Service desk",
      description: "Maintenance",
      instructions: "Use service records.",
      model_id: "ollama/qwen2.5:1.5b",
      research: {
        version: 2,
        websites: [{ url: "https://example.org/support", scope: "section" }],
        websitesConfirmed: true,
      },
    },
    201,
  );
  const b = await api(
    "/api/assistants",
    "POST",
    {
      project_id: project.id,
      name: "Stock desk",
      model_id: "ollama/qwen2.5-coder:3b",
      instructions: "Check stock.",
    },
    201,
  );
  await api("/api/projects/" + project.id, "PATCH", {
    name: project.name,
    orchestration: {
      enabled: true,
      assistant_ids: [a.id, b.id],
      max_steps: 4,
      share_results: false,
      instructions: "",
    },
  });
  browser = await chromium.launch({
    chromiumSandbox: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: { "x-siaas-desktop-key": key },
  });
  if (!before) await page.addInitScript(() => {
    window.siaasDesktop = {
      updateState: async () => ({version:"1.1.0-rc.8",supported:false}),
      onUpdateState: () => () => {},
      getSetupError: async () => "",
      onSetupProgress: () => () => {},
      integratedGpu: async (enabled) => {
        if (typeof enabled === "boolean") localStorage.setItem("fixtureGPU", String(enabled));
        return { adapters:["Intel Iris Xe"], allow: localStorage.getItem("fixtureGPU")==="true", managed:false, configured:true };
      },
    };
  });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, name + ".png") });
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const open = async (query) => page.goto(origin + "/?lang=en&" + query);
  const toolbar = page.locator(".chat-toolbar");
  const checkLayout = async () =>
    assert(
      await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(".chat-toolbar,.modal,.model-catalog"),
        ].every((e) => e.scrollWidth <= e.clientWidth + 1),
      ),
    );
  await page.route(origin + "/api/local/hardware", (route) =>
    route.fulfill({
      json: {
        hardware: { ram: 32, gpu: "cpu", vram: 0, disk: 50 },
        freeRam: 22,
        cpu: "Fixture CPU",
        gpuName: "Integrated",
        note: "Simulated resources",
      },
    }),
  );
  await open("");
  await button("New project").first().click();
  await page.getByRole("dialog").waitFor();
  await shot("project");
  if (!before) {
    const gap = await page
      .locator(".modal-actions")
      .evaluate(
        (e) =>
          e.lastElementChild.getBoundingClientRect().left -
          e.firstElementChild.getBoundingClientRect().right,
      );
    assert(gap >= 8);
    await checkLayout();
  }
  await open("assistant=" + a.id);
  await page
    .getByText(/Agent active/)
    .first()
    .waitFor();
  await shot("chat");
  if (!before) {
    // Keep the compact navigation aligned and the panel titles non-interactive.
    await page.setViewportSize({ width: 1348, height: 856 });
    await button("Collapse navigation").click();
    await button("Expand navigation").waitFor();
    const [toggle, first, second] = await page
      .locator(".sidebar .nav-toggle svg, #primary-links > button > svg")
      .evaluateAll((icons) =>
        icons.map((icon) => {
          const { left, width, top } = icon.getBoundingClientRect();
          return { center: left + width / 2, top };
        }),
      );
    assert(Math.abs(toggle.center - first.center) <= 1);
    assert(Math.abs(first.top - toggle.top - (second.top - first.top)) <= 1);
    const toggleTools = button("Chat tools");
    const tools = page.locator("#assistant-tools");
    const knowledge = tools.getByRole("heading", { name: "Knowledge Base" });
    const shortcuts = tools.getByRole("heading", { name: "Shortcuts" });
    const context = page.locator("#assistant-context");
    assert.equal(await page.locator(".ds-rail-header button").count(), 1);
    assert.equal(await toggleTools.getAttribute("aria-controls"), "assistant-tools");
    await knowledge.click();
    await shortcuts.click();
    assert(await knowledge.isVisible() && await shortcuts.isVisible());
    assert(await context.isHidden());
    const draft = page.getByPlaceholder("Type a message…");
    await draft.fill("Keep this draft");
    await shot("sidebar-controls");
    await toggleTools.locator("svg.lucide-panel-left-close").click();
    assert.equal(await toggleTools.getAttribute("aria-expanded"), "false");
    assert(await tools.isHidden());
    assert(await knowledge.isHidden() && await shortcuts.isHidden());
    assert(await context.isHidden());
    await shot("sidebar-compact");
    await toggleTools.locator("svg.lucide-panel-left-open").click();
    assert(await knowledge.isVisible() && await shortcuts.isVisible());
    await toggleTools.press("Space");
    assert(await tools.isHidden());
    await toggleTools.press("Enter");
    assert.equal(await toggleTools.getAttribute("aria-expanded"), "true");
    assert(await toggleTools.evaluate((el) => el === document.activeElement));
    assert(await knowledge.isVisible() && await shortcuts.isVisible());
    assert.equal(await draft.inputValue(), "Keep this draft");
    await draft.fill("");
    await button("Expand navigation").click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await checkLayout();
    assert.equal(
      await page
        .locator(".chat-composer + .chat-toolbar + .chat-disclaimer")
        .count(),
      1,
    );
    assert.equal(
      await page.locator(".chat-note,.history-panel[open]").count(),
      0,
    );
    await page.locator(".agent-state").focus();
    await page.getByRole("tooltip").waitFor();
    await page.keyboard.press("Escape");
    const control = page.getByLabel("Hardware preference", { exact: true });
    await control.focus();
    await page.keyboard.press("End");
    await page.waitForFunction(
      () =>
        document.querySelector(".chat-toolbar select:enabled")?.value === "gpu",
    );
    await toolbar.getByRole("button",{name:"Check GPU"}).click();
    await toolbar.getByText("Model memory · GPU", {exact:true}).waitFor();
    await checkLayout();
    await shot("gpu-residency");
    await tab("Configuration").click();
    assert.equal(await control.inputValue(), "gpu");
    const advanced = page.locator(".fui-AccordionHeader button").first();
    await advanced.waitFor();
    assert.equal(await advanced.getAttribute("aria-expanded"), "true");
    await advanced.click();
    assert.equal(await advanced.getAttribute("aria-expanded"), "false");
    await tab("Chat").click();
    for (const width of [768, 390, 320]) {
      await page.setViewportSize({ width, height: 820 });
      await toolbar.waitFor();
      await toggleTools.click();
      assert(await tools.isHidden());
      await toggleTools.click();
      assert(await knowledge.isVisible() && await shortcuts.isVisible());
      await checkLayout();
      if (width === 390) {
        await toolbar.scrollIntoViewIfNeeded();
        await shot("narrow");
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await open("project=" + project.id);
    await toolbar.waitFor();
    await toolbar.getByLabel("Preferences by assistant").selectOption(b.id);
    await toolbar.getByText("Standard chat").waitFor();
    assert.equal(await control.inputValue(), "");
    await toolbar.scrollIntoViewIfNeeded();
    await shot("delegates");
    await button("Settings").click();
    await button("Ollama").click();
    const update = async (value) => {
      const response = page.waitForResponse(
        (r) =>
          r.request().method() === "PATCH" && r.url().endsWith("/workspace"),
      );
      await control.selectOption(value);
      assert((await response).ok());
    };
    const igpu = page.getByRole("switch", {name:"Allow integrated GPUs"});
    await igpu.waitFor();
    assert(!await igpu.isChecked());
    await igpu.focus();
    await page.keyboard.press("Space");
    await page.waitForFunction(() => localStorage.getItem("fixtureGPU")==="true");
    await page.getByText(/External Ollama is unchanged/).waitFor();
    await page.getByText(/Existing GPU environment settings/).waitFor();
    await checkLayout();
    await shot("integrated-gpu");
    await update("cpu");
    await page.reload();
    await button("Settings").click();
    await button("Ollama").click();
    await igpu.waitFor();
    assert(await igpu.isChecked());
    await igpu.focus();
    await page.keyboard.press("Space");
    await page.waitForFunction(() => localStorage.getItem("fixtureGPU")==="false");
    assert.equal(await control.inputValue(), "cpu");
    await open("assistant=" + a.id);
    assert.equal(await control.inputValue(), "gpu");
    await update("");
    await page.reload();
    assert.equal(await control.inputValue(), "");
    assert.match(
      await control.locator("option:checked").innerText(),
      /CPU only/,
    );
    await open("assistant=" + a.id);
  }
  await tab("Models").click();
  await button("Catalog").click();
  await page.locator(".model-catalog .hardware-card").first().waitFor();
  await shot("catalog");
  assert.equal(pulls, 0);
  if (!before) {
    const search = page.getByRole("searchbox");
    await search.fill("qwen2.5:3b");
    const install = button("Install");
    await install.click();
    await page.getByText(/42%/).first().waitFor();
    await button("Cancel").click();
    await page.getByRole("alert").first().waitFor();
    for (let n = 0; n < 40 && !closed; n++) await page.waitForTimeout(50);
    assert(closed, "upstream pull still open");
    await install.click();
    await page.getByText(/Fixture unavailable/).waitFor();
    await install.click();
    await page.getByText("qwen2.5:3b installed.", { exact: true }).waitFor();
    assert.equal(pulls, 3);
    const saved = (await api("/api/workspace")).assistants;
    assert.equal(
      saved.find((x) => x.id === a.id).model_id,
      "ollama/qwen2.5:1.5b",
    );
    await page.getByLabel("Model filter").selectOption("installed");
    await button("Use for assistant").waitFor();
    await page.getByLabel("Model filter").selectOption("catalog");
    await page.getByText("No models match your search.").waitFor();
    online = false;
    await open("assistant=" + a.id);
    await toolbar.getByText(/Disconnected/).waitFor();
    await tab("Models").click();
    await button("Catalog").click();
    await page.getByText("Ollama disconnected", { exact: true }).waitFor();
    assert.equal(await install.count(), 0);
    await shot("offline");
    assert.deepEqual(errors, []);
  }
  console.log(
    "PASS",
    before
      ? "RC7.1 comparison"
      : "RC8 toolbar, preferences, responsive layout and pull lifecycle",
  );
} catch (error) {
  if (browser)
    await browser
      .contexts()[0]
      ?.pages()[0]
      ?.screenshot({ path: join(out, "failure.png") });
  throw error;
} finally {
  await browser?.close();
  if (server) {
    server.kill();
    await serverExit;
  }
  ollama.closeAllConnections();
  ollama.close();
  await rm(directory, { force: true, recursive: true });
}

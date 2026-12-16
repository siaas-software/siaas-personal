import { fixtureEnv } from "./rc71-profile.mjs";
// Real standalone HTTP routes, bundled parser and SQLite; only Ollama is a local fixture.
// Optional --ui requires a runnable Playwright Chromium installation.
// SIAAS_TEST_SERVER_ROOT / SIAAS_TEST_NODE also exercise an unpacked distribution.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ExcelJS from "exceljs";
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
const before = process.argv[2] === "before",
  out = process.argv[3];
assert(out && ["before", "after"].includes(process.argv[2]));
await mkdir(out, { recursive: true });
let online = true,
  pulls = 0;
const ollama = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (!online) {
    res.writeHead(503);
    return res.end("{}");
  }
  if (req.url === "/api/tags")
    return res.end(
      JSON.stringify({
        models: ["qwen2.5:1.5b", "qwen2.5-coder:3b"].map((name, i) => ({
          name,
          digest: (i ? "b" : "a").repeat(64),
        })),
      }),
    );
  if (req.url === "/api/show")
    return res.end(JSON.stringify({ capabilities: ["completion"] }));
  if (req.url === "/api/pull") {
    pulls++;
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
async function upload(assistantId, name, kind, bytes) {
  const doc = await api(
    "/api/documents",
    "POST",
    { assistant_id: assistantId, title: name, kind, byte_size: bytes.length },
    201,
  );
  await api(`/api/local/files/${doc.id}`, "PUT", bytes);
  await api(`/api/documents/${doc.id}/process`, "POST");
  return doc;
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
      model_id: null,
      research: {
        version: 2,
        websites: [{ url: "https://example.org/support", scope: "section" }],
        websitesConfirmed: true,
      },
    },
    201,
  );
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Orders").addRows([
    ["Order", "Product", "Quantity", "Currency"],
    ["A01", "P1", 4, "EUR"],
    ["A02", "P2", 8, "EUR"],
    ["A03", "P1", 2, "USD"],
  ]);
  wb.addWorksheet("Products").addRows([
    ["Product", "Category", "Price"],
    ["P1", "Service", 90],
    ["P2", "Filter", 35],
  ]);
  wb.addWorksheet("Dates").addRows([
    ["Order", "Date", "Hours"],
    ["A01", "02/03/2026", 3],
    ["A02", "03/04/2026", 2],
  ]);
  wb.addWorksheet("Totals").addRows([
    ["Order", "Units", "Price", "Total"],
    ["A01", 4, 90, { formula: "B2*C2", result: 360 }],
    ["A02", 8, 35, { formula: "B3*C3", result: 280 }],
  ]);
  const excel = await upload(
    a.id,
    "Orders.xlsx",
    "xlsx",
    Buffer.from(await wb.xlsx.writeBuffer()),
  );
  const csv = await upload(
    a.id,
    "Stock.csv",
    "csv",
    Buffer.from(
      "Item,Region,Stock,Unit\nFilter,North,45,pcs\nValve,South,21,pcs\n",
    ),
  );
  const folder = join(directory, "Manuals");
  await mkdir(folder);
  await api("/api/local/knowledge", "POST", {
    action: "connect",
    assistant_id: a.id,
    path: folder,
    recursive: false,
  });
  for (const title of ["Safety checks", "Repair guide", "Service notes"])
    await api(
      "/api/documents",
      "POST",
      {
        assistant_id: a.id,
        title,
        kind: "text",
        text: "Service and maintenance instructions.",
      },
      201,
    );
  const structured = "/api/local/structured?assistant=" + a.id;
  const getData = () => api(structured);
  console.log(
    (await getData()).datasets.map((d) => [
      d.worksheet,
      d.mapping.confirmed,
      d.questions.map((q) => q.kind),
    ]),
  );
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: { "x-siaas-desktop-key": key },
  });
  page.setDefaultTimeout(16000);
  const errors = [],
    requests = [],
    outside = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    let u = new URL(r.url());
    if (u.origin !== origin) outside.push(u.origin);
    requests.push(u.pathname);
  });
  await page.route(origin + "/api/documents?**", async (route) => {
    const response = await route.fetch(),
      docs = await response.json();
    const byTitle = (t) => docs.find((d) => d.title === t);
    Object.assign(byTitle("Safety checks"), {
      status: "error",
      error: "Source unavailable",
    });
    Object.assign(byTitle("Repair guide"), {
      status: "processing",
      lease_until: "2099-01-01T00:00:00Z",
    });
    Object.assign(byTitle("Service notes"), {
      status: "ready",
      source_url: "https://example.org/notes",
      chunk_count: 3,
    });
    await route.fulfill({
      response,
      json: [
        ...docs.filter((d) => ["csv", "xlsx"].includes(d.kind)),
        ...docs.filter((d) => !["csv", "xlsx"].includes(d.kind)),
      ],
    });
  });
  await page.route(origin + "/api/local/hardware", (r) =>
    r.fulfill({
      json: {
        hardware: { ram: 16, disk: 100, gpu: "cpu", vram: 0 },
        freeRam: 9,
        cpu: "CPU · 8 cores",
        gpuName: "Integrated graphics",
        note: "Test fixture",
      },
    }),
  );
  const axe =
    process.env.AXE_PATH && !before
      ? await readFile(process.env.AXE_PATH, "utf8")
      : null;
  const role = (r, name, root = page) =>
    root.getByRole(r, { name, exact: true });
  const btn = (name, root) => role("button", name, root),
    click = async (name) => btn(name).click(),
    tab = async (name) => role("tab", name).click();
  const nav = async (lang = "en") => {
    await page.goto(origin + "/?assistant=" + a.id + "&lang=" + lang);
    await role("tab", "Chat").waitFor();
  };
  const size = (width, height) => page.setViewportSize({ width, height });
  const report = [];
  async function shot(name, audit = false) {
    await page.mouse.move(1, 1);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
          .map((a) => a.finished),
      );
    });
    if (
      !before &&
      [
        "columns",
        "reloaded",
        "columns-compact",
        "csv",
        "advanced",
        "formula",
        "ambiguity",
      ].includes(name)
    )
      await page
        .locator(
          (name === "advanced"
            ? ".structured-advanced"
            : ["formula", "ambiguity"].includes(name)
              ? ".clarify-choice"
              : ".column-options") + ":visible",
        )
        .first()
        .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.screenshot({
      path: join(out, name + ".png"),
      animations: "disabled",
    });
    const row = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      width: innerWidth,
      height: innerHeight,
      overflow: [
        ...document.querySelectorAll(
          "html,.ds-context,.ds-knowledge,.settings-panel,.structured-knowledge,.model-catalog,.assistant-models,.model-settings",
        ),
      ]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
    }));
    let violations = [];
    if (axe && audit) {
      if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axe);
      violations = await page.evaluate(async () =>
        (
          await window.axe.run({
            runOnly: {
              type: "tag",
              values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
            },
          })
        ).violations.map((v) => [
          v.id,
          v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
        ]),
      );
    }
    report.push({ name, ...row, audited: !!axe && audit, violations });
    console.log(JSON.stringify(report.at(-1)));
  }
  await nav();
  await btn("Orders.xlsx").waitFor();
  await page.getByText("Manuals", { exact: true }).waitFor();
  assert(!(await page.locator("#assistant-context").isVisible()));
  await shot("knowledge", true);
  if (!before) {
    const draft = page.getByPlaceholder("Type a message…");
    await draft.fill("Check availability");
    const width = () =>
      page.locator(".workbench-chat").evaluate((el) => el.clientWidth);
    const original = await width(),
      count = requests.length;
    await btn("Collapse navigation").focus();
    await page.keyboard.press("Enter");
    await btn("Expand navigation").waitFor();
    assert(
      await btn("Expand navigation").evaluate(
        (el) => document.activeElement === el,
      ),
    );
    const one = await width();
    assert(one > original);
    await shot("main-rail", true);
    await click("Expand navigation");
    await click("Chat tools");
    await shot("knowledge-rail", true);
    await click("Collapse navigation");
    assert((await width()) > one);
    await shot("maximum", true);
    assert(await page.locator(".shortcut-sidebar").isHidden());
    await click("Chat tools");
    await role("heading", "Shortcuts").waitFor();
    await shot("rail-shortcuts", true);
    assert.equal(await draft.inputValue(), "Check availability");
    assert(
      !requests
        .slice(count)
        .some((p) => p.includes("/documents") || p.includes("/structured")),
    );
    await click("Expand navigation");
    await draft.fill("");
  }
  await click("Orders.xlsx");
  await btn("Data configuration").waitFor();
  assert(
    !requests.some(
      (p) => p.endsWith("/structured") || p.includes("/documents/"),
    ),
  );
  await shot("inspector", true);
  if (!before) {
    await click("Collapse navigation");
    await click("Chat tools");
    await shot("rail-inspector", true);
    // A failed change must remain visible even when both chat tools are hidden.
    const inspector = page.locator("#assistant-context");
    const useInChat = role("switch", "Use in chat", inspector);
    const message = "Unable to save knowledge preference";
    const failed = page.getByRole("alert").filter({ hasText: message });
    const endpoint = origin + "/api/local/knowledge";
    const rejectChange = (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({ status: 500, json: { error: message } })
        : route.fallback();
    await page.route(endpoint, rejectChange);
    await useInChat.click();
    await inspector.getByText(message, { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await failed.count(), 1);
    assert(await useInChat.isChecked());
    assert(await page.locator("#assistant-tools").isHidden());
    await page.unroute(endpoint, rejectChange);
    await click("Close panel");
    await failed.waitFor();
    assert(await btn("Chat tools").evaluate((el) => el === document.activeElement));
    await click("Expand navigation");
    await click("Chat tools");
    await click("Orders.xlsx");
    await btn("Data configuration").waitFor();
    assert.equal(await failed.count(), 0);
  }
  const use = role("switch", "Use in chat", page.locator("#assistant-context"));
  await use.click();
  await page.waitForFunction(() =>
    document.querySelector(
      "#assistant-context input[role=switch]:not(:checked):enabled",
    ),
  );
  await shot("disabled", true);
  await use.click();
  await page.waitForFunction(() =>
    document.querySelector(
      "#assistant-context input[role=switch]:checked:enabled",
    ),
  );
  await click("Close panel");
  if (before) {
    await click("Knowledge Base");
    await click("Shortcuts");
  } else {
    await role("heading", "Shortcuts").waitFor();
    assert(await page.locator("#assistant-context").isHidden());
  }
  await shot("shortcuts");
  if (!before) {
    const stock = role("switch", "Use in chat · Stock.csv");
    await stock.click();
    await page.waitForFunction(() =>
      document.querySelector(
        ".document-row input[role=switch]:not(:checked):enabled",
      ),
    );
    const saved = await api("/api/documents?assistant=" + a.id);
    assert.equal(saved.find((d) => d.title === "Stock.csv").enabled, false);
    assert.notEqual(
      saved.find((d) => d.title === "Orders.xlsx").enabled,
      false,
    );
    await stock.click();
    await page.waitForFunction(() =>
      document.querySelector(
        '.document-row input[aria-label*="Stock.csv"]:checked:enabled',
      ),
    );
    await btn("Manuals").scrollIntoViewIfNeeded();
    await shot("folder", true);
    await role("switch", "Use in chat · Manuals").click();
    await page.waitForFunction(() =>
      document.querySelector(
        ".folder-source input[role=switch]:not(:checked):enabled",
      ),
    );
    assert.equal(
      (await api("/api/local/knowledge?assistant=" + a.id)).sources[0].enabled,
      false,
    );
    await click("Manuals");
    await shot("folder-disabled");
    await size(1280, 720);
    await nav("it");
    await btn("Orders.xlsx").waitFor();
    await shot("knowledge-it", true);
    await click("Comprimi navigazione");
    await click("Strumenti chat");
    await shot("massimo-it", true);
    await size(390, 844);
    await shot("compact-it", true);
    await size(1440, 900);
  }
  await nav();
  await click("Orders.xlsx");
  await click("Data configuration");
  if (before) {
    await page.locator(".structured-import-summary").first().waitFor();
    await shot("excel");
    await page.getByText("Advanced Settings", { exact: true }).click();
    await page.locator(".structured-dataset summary").first().click();
    await shot("columns");
  }
  if (!before) {
    const meta = await api(structured + "&view=configuration");
    assert(
      meta.datasets.every(
        (d) =>
          !("rows" in d) &&
          !("rawPreview" in d) &&
          d.columns.every((c) => !("max" in c) && !("min" in c)),
      ),
    );
    const sheets = page.getByRole("radiogroup", { name: "Worksheet" });
    const choose = async (name) =>
      sheets
        .getByRole("radio", { name: new RegExp("^" + name + " ·") })
        .check();
    const summary = async (name) =>
      page.locator("summary").filter({ hasText: name }).first().click();
    await sheets.waitFor();
    await choose("Orders");
    assert.equal(await page.locator(".structured-knowledge table").count(), 0);
    await shot("excel", true);
    await click("Collapse navigation");
    await click("Chat tools");
    await shot("rail-excel", true);
    await click("Chat tools");
    await click("Expand navigation");
    await page.getByRole("spinbutton").press("ArrowUp");
    await shot("header-position");
    await click("Cancel");
    await role("switch", "Header row").click();
    await shot("header");
    await click("Cancel");
    await summary("Column types and partitions");
    assert(await role("switch", "Partition Currency").isDisabled());
    await page.getByLabel("Type for Quantity").selectOption("text");
    await role("switch", "Partition Product").click();
    await shot("columns", true);
    await click("Cancel");
    await role("switch", "Partition Product").click();
    await click("Confirm mapping");
    await page.getByText("Configuration saved.", { exact: true }).waitFor();
    await page.reload();
    await click("Orders.xlsx");
    await click("Data configuration");
    await choose("Orders");
    await summary("Column types and partitions");
    assert(await role("switch", "Partition Product").isChecked());
    assert.equal(
      await page.getByLabel("Type for Quantity").inputValue(),
      "number",
    );
    await shot("reloaded");
    await summary("Column types and partitions");
    await summary("Relationships");
    await btn("Use suggestion").first().click();
    await page
      .locator(".relationships:visible")
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot("relationships", true);
    await click("Confirm relationship");
    await page.getByText(/Relationship saved/).waitFor();
    assert.equal((await getData()).relationships.length, 1);
    await btn("Remove relationship").scrollIntoViewIfNeeded();
    await shot("linked");
    await choose("Dates");
    await shot("ambiguity", true);
    await click("Day / month / year");
    await page.getByText("Configuration saved.", { exact: true }).waitFor();
    assert.equal(
      (await getData()).datasets.find((d) => d.worksheet === "Dates").mapping
        .dateFormats.c2,
      "DMY",
    );
    await choose("Totals");
    assert(await btn("Use saved formula results").isDisabled());
    await role("checkbox", "I accept the risk of stale results").check();
    await shot("formula", true);
    await click("Use saved formula results");
    await page.getByText("Configuration saved.", { exact: true }).waitFor();
    assert(
      (await getData()).datasets.find((d) => d.worksheet === "Totals").mapping
        .useCachedFormulas,
    );
    await summary("Advanced Settings");
    await shot("advanced");
    await summary("Query editor");
    await click("Load preview query");
    await click("Run read-only query");
    await btn("Download result and evidence").waitFor();
    await size(1280, 720);
    await nav("it");
    await click("Orders.xlsx");
    await click("Configurazione dati");
    await page.getByRole("radiogroup", { name: "Foglio di lavoro" }).waitFor();
    await shot("excel-it", true);
    await size(390, 844);
    await summary("Tipi e partizioni");
    await shot("columns-compact", true);
    await size(1440, 900);
  }
  await nav();
  await click("Stock.csv");
  await click("Data configuration");
  await page.locator(".structured-knowledge").waitFor();
  if (!before) {
    await page.locator(".column-options summary").click();
  }
  await shot("csv", true);
  await nav();
  await tab("Configuration");
  await role("switch", "Consult configured websites").waitFor();
  await shot("consultation");
  await tab("Models");
  await page
    .locator(".model-catalog .hardware-card")
    .first()
    .waitFor({ state: "attached" });
  await shot("models", true);
  if (before) {
    await page.locator(".model-catalog").scrollIntoViewIfNeeded();
    await shot("catalog");
  }
  if (!before) {
    const selected = async () =>
      (await api("/api/workspace")).assistants.find((x) => x.id === a.id)
        .model_id;
    assert.equal(await selected(), null);
    await page
      .getByLabel("Chat model", { exact: true })
      .selectOption("ollama/qwen2.5:1.5b");
    await shot("choice");
    await click("Assign model");
    await btn("Assigned").waitFor();
    assert.equal(await selected(), "ollama/qwen2.5:1.5b");
    await shot("assigned", true);
    await page.getByLabel("Chat model", { exact: true }).selectOption("");
    await click("Use software only");
    await page.getByText("Software-only mode.", { exact: true }).waitFor();
    assert.equal(await selected(), null);
    await nav();
    await tab("Models");
    await btn("Compatibility").waitFor();
    assert.equal(await selected(), null);
    await click("Compatibility");
    await shot("hardware", true);
    const adjust = page.getByText("Adjust estimates", { exact: true });
    assert(await page.getByLabel("Total RAM (GB)").isVisible());
    await adjust.click();
    assert(!(await page.getByLabel("Total RAM (GB)").isVisible()));
    await adjust.click();
    await shot("hardware-advanced", true);
    await click("Documents");
    await shot("documents", true);
    await click("Catalog");
    await shot("catalog", true);
    await page.getByLabel("Model filter").selectOption("installed");
    await shot("installed");
    await page.getByLabel("Model filter").selectOption("all");
    assert.equal(pulls, 0);
    const downloads=btn("Install");
    const searchModels = page.getByLabel("Search models");
    await searchModels.fill("llama3.1:405b");
    assert.equal(await downloads.count(),1);
    assert(await downloads.isDisabled());
    await searchModels.fill("qwen2.5:3b");
    await downloads.and(page.locator(":enabled")).first().click();
    await page.getByText(/42%/).first().waitFor();
    await shot("download");
    await click("Cancel");
    await page.getByRole("alert").first().waitFor();
    assert.equal(pulls, 1);
    assert.equal(await selected(), null);
    await size(390, 844);
    await nav("it");
    await tab("Modelli");
    await page.getByLabel("Modello di chat", { exact: true }).waitFor();
    await shot("models-it", true);
    await click("Catalogo");
    await page.locator(".model-catalog .hardware-card").first().waitFor();
    await shot("catalog-compact", true);
    await size(1440, 900);
  }
  online = false;
  await nav();
  await tab("Models");
  await page.locator(".local-setup").waitFor();
  if (!before)
    await page
      .getByText("Ollama unavailable", { exact: true })
      .first()
      .waitFor();
  await shot("offline", true);
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
  await writeFile(join(out, "matrix.json"), JSON.stringify(report, null, 2));
  if (!before)
    assert.deepEqual(
      report
        .filter((row) => row.overflow.length || row.violations.length)
        .map((r) => r.name),
      [],
    );
} catch (e) {
  if (browser)
    await browser
      .contexts()[0]
      ?.pages()[0]
      ?.screenshot({ path: join(out, "failure.png") });
  throw e;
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

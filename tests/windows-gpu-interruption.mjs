// One operator-approved SDXS request per invocation. The operator submits and approves it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const { _electron: electron } = createRequire(resolve("package.json"))("playwright");

const [mode, profile] = process.argv.slice(2);
assert(process.platform === "win32" && ["cancel", "revoke"].includes(mode));
assert(
  isAbsolute(profile) && !(await readdir(profile)).length,
  "Fresh trial profile required",
);
assert.equal(process.env.SIAAS_RC7_VULKAN_QUALIFICATION, "1");
const app = await electron.launch({
  executablePath: resolve("node_modules/electron/dist/electron.exe"),
  args: [resolve("desktop/main.cjs"), "--user-data-dir=" + profile],
});
const children = [];
let db;
try {
  assert.equal(
    await app.evaluate(({ app }) => app.getPath("userData")),
    profile,
  );
  const page = await app.firstWindow();
  console.log(
    "Configure the approved case and submit once. Wait for ARMED before approving.",
  );
  const response = await page.waitForResponse(
    async (r) => {
      if (
        !r.ok() ||
        r.request().method() !== "GET" ||
        !new URL(r.url()).pathname.endsWith("/approvals")
      )
        return false;
      const { pending } = await r.json();
      return (
        pending.length === 1 &&
        pending[0].operation === "media_generate" &&
        !pending[0].delegated &&
        JSON.parse(pending[0].parameters).profile ===
          "sdxs-vulkan0-qualification-v1"
      );
    },
    { timeout: 600000 },
  );
  const [request] = (await response.json()).pending;
  const { projectId, assistantId, traceId } = request;
  db = new DatabaseSync(join(profile, "siaas.sqlite"), { readOnly: true });
  const artifacts = () =>
    db
      .prepare(
        "SELECT id,project_id,assistant_id,digest FROM media_files ORDER BY id",
      )
      .all();
  const baseline = artifacts();
  await writeFile(join(profile, "..", "pre-action.json"), JSON.stringify({
    projectId, assistantId, traceId, baseline,
  }), {flag: "wx"});
  const trace = () =>
    db
      .prepare(
        "SELECT kind,details FROM execution_events WHERE project_id=? AND assistant_id=? AND trace_id=? ORDER BY sequence",
      )
      .all(projectId, assistantId, traceId)
      .map((row) => ({ ...row, details: JSON.parse(row.details) }))
      .filter((row) => row.details.tool_key === "media.image.generate");
  assert(!trace().some((row) => row.kind === "tool.started"));
  const cancel = page
    .locator("form.chat-composer")
    .getByRole("button", { name: /^(Cancel|Annulla)$/ });
  function watch(independent) {
    const script = fileURLToPath(new URL("./windows-gpu-observer.ps1", import.meta.url));
    const proc = spawn("pwsh.exe", ["-NoProfile", "-File", script, "-ProfileDir", profile,
      ...(independent ? ["-Independent"] : [])], {stdio: ["ignore", "pipe", "inherit"]});
    children.push(proc);
    const closed = new Promise(resolve => {
      proc.once("error", () => resolve(-1));
      proc.once("close", resolve);
    });
    const lines = createInterface({input: proc.stdout})[Symbol.asyncIterator]();
    async function next() {
      const row = await lines.next();
      assert(!row.done, "Incomplete native evidence");
      return JSON.parse(row.value);
    }
    return {closed, next};
  }
  async function bounded(promise, ms) {
    const controller = new AbortController();
    try {
      return await Promise.race([promise, delay(ms, null, {signal: controller.signal}).then(() => {
        throw Error("Native observation exceeded its deadline");
      })]);
    } finally {controller.abort()}
  }
  const sources = [watch(false), watch(true)];
  const ready = await bounded(Promise.all(sources.map(s => s.next())), 30000);
  assert(ready.every(e => e.event === "ready"));
  console.log("ARMED. Both counter queries are ready. Inspect and approve this case once.");
  const [live, corroboration] = await bounded(Promise.all(sources.map(s => s.next())), 100000);
  assert.equal(live.event, "live");
  assert.equal(corroboration.event, "live");
  assert.equal(new Set(live.pids).size, 2);
  assert.equal(live.instance, corroboration.instance);
  assert.deepEqual([...live.pids].sort(), [...corroboration.pids].sort());
  assert(trace().some((row) => row.kind === "tool.started"));
  const start = Date.now();
  if (mode === "cancel") await cancel.click({ timeout: 1500 });
  else
    await page.evaluate(async (id) => {
      const url = "/api/projects/" + encodeURIComponent(id) + "/permissions";
      const current = await fetch(url);
      if (!current.ok) throw Error("Permission read failed");
      const { overrides, revision } = await current.json();
      const rules = overrides.rules.filter(
        (r) => r.capability !== "media.image.generate",
      );
      rules.push({ capability: "media.image.generate", decision: "deny" });
      const saved = await fetch(url, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "If-Match": '"' + revision + '"',
        },
        body: JSON.stringify({ rules }),
      });
      if (!saved.ok) throw Error("Permission save failed");
    }, projectId);
  const confirmed = Date.now();
  const allExits = await bounded(Promise.all(sources.map(async s => {
    const events = [await s.next(), await s.next()];
    assert.equal(await s.closed, 0);
    assert.deepEqual(events.map(v => v.pid).sort(), [...live.pids].sort());
    for (const e of events) {
      assert.equal(e.event, "exit");
      assert(Date.parse(e.utc) >= start, "Process exited before intervention");
      if (mode === "revoke") assert(Date.parse(e.utc) <= confirmed + 2000);
    }
    return events;
  })), mode === "revoke" ? 2000 : 90000);
  const [exits, independentExits] = allExits;
  const expected = mode === "cancel" ? "tool.cancelled" : "tool.revoked";
  const stage = join(profile, "media-staging-windows");
  for (let i = 0; i < 50; i++) {
    if (
      trace().some((row) => row.kind === expected) &&
      !(await readdir(stage)).length
    )
      break;
    await delay(100);
  }
  const rows = trace();
  for (const kind of [
    "approval.requested",
    "approval.approved",
    "tool.started",
  ])
    assert(rows.some((row) => row.kind === kind));
  const terminal = rows.filter((row) =>
    [
      "tool.completed",
      "tool.cancelled",
      "tool.failed",
      "tool.revoked",
    ].includes(row.kind),
  );
  assert.deepEqual(
    terminal.map((row) => [row.kind, row.details.reason_code]),
    [[expected, mode === "cancel" ? "media-cancelled" : "media-revoked"]],
  );
  assert.deepEqual(artifacts(), baseline);
  assert.deepEqual(await readdir(stage), []);
  console.log(
    JSON.stringify({
      mode,
      traceId,
      live,
      start,
      confirmed,
      exits,
      corroboration,
      independentExits,
      terminal: expected,
      artifactDelta: 0,
      stagingEntries: 0,
    }),
  );
} finally {
  for (const proc of children) if (proc.exitCode === null) proc.kill();
  db?.close();
  await app.close();
}

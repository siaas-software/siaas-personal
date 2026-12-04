// One operator-approved SDXS request per invocation. The operator submits and approves it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { _electron as electron } from "playwright";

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
let observer, db;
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
  observer = spawn(
    "pwsh.exe",
    [
      "-NoProfile",
      "-File",
      resolve("tests/windows-gpu-observer.ps1"),
      "-ProfileDir",
      profile,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const closed = new Promise((resolve) => {
    observer.once("error", () => resolve(-1));
    observer.once("close", resolve);
  });
  const lines = createInterface({ input: observer.stdout })[
    Symbol.asyncIterator
  ]();
  console.log("ARMED. Inspect the Vulkan Ask card and approve this case once.");
  const next = async () => {
    const row = await lines.next();
    assert(!row.done, "Incomplete native evidence");
    return JSON.parse(row.value);
  };
  const live = await next();
  assert(live.event === "live" && new Set(live.pids).size === 2);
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
  const exits = await Promise.race([
    Promise.all([next(), next()]),
    delay(mode === "revoke" ? 2000 : 90000, null, { ref: false }).then(() => {
      throw Error("Scoped processes exceeded interruption deadline");
    }),
  ]);
  assert.equal(await closed, 0);
  assert.deepEqual(exits.map((v) => v.pid).sort(), [...live.pids].sort());
  for (const exit of exits) {
    assert.equal(exit.event, "exit");
    assert(Date.parse(exit.utc) >= start, "Process exited before intervention");
    if (mode === "revoke") assert(Date.parse(exit.utc) <= confirmed + 2000);
  }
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
      terminal: expected,
      artifactDelta: 0,
      stagingEntries: 0,
    }),
  );
} finally {
  observer?.kill();
  db?.close();
  await app.close();
}

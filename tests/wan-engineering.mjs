// Invoked only by the fixture builder with its newly linked model-free binary.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runFixture, approvedFixture } from "../scripts/wan-worker/engineering.mjs";
import { LocalDatabase } from "../src/lib/local/database.ts";
import { LOCAL_USER_ID } from "../src/lib/runtime.ts";
import { executeMedia, setSettings } from "../src/lib/local/media/service.ts";
import { pendingApprovals, decideApproval } from "../src/lib/local/operation-approval.ts";

const binary = process.argv[2];
const root = await mkdtemp(join(tmpdir(), "wan-fixture-"));
const db = new LocalDatabase(root);
const signal = new AbortController().signal;
try {
  const project = db.put("projects", {tenant_id: LOCAL_USER_ID, name: "Fixture",
    permissions: {rules: [{capability: "media.generate", decision: "ask"}]}});
  const a = db.put("assistants", {tenant_id: LOCAL_USER_ID, project_id: project.id, name: "Fixture"});
  setSettings(db, {enabled: true, generation: true, threads: 1});
  const trace = {projectId: project.id, traceId: randomUUID(), sessionId: randomUUID()};
  await assert.rejects(executeMedia(db, a.id, trace, {kind:"generate-video"}, signal), /Generative video is disabled on all hardware in RC7/);
  await assert.rejects(runFixture(db, binary, "--bounded-wan-job", signal), /Unqualified/);
  const approved = approvedFixture(db, a.id, trace, binary, signal);
  const [request] = pendingApprovals(db, project.id);
  assert(request);
  assert(decideApproval(db, project.id, request.id, "approved"));
  const receipt = await approved;
  assert.equal(receipt.frames, 5);
  assert.equal(receipt.fps, 4);
  const events = db.sql.prepare("SELECT kind FROM execution_events WHERE trace_id=? AND project_id=? AND assistant_id=? ORDER BY sequence")
    .all(trace.traceId, project.id, a.id);
  assert.deepEqual(events.map(e => e.kind), ["tool.permission_checked", "approval.requested",
    "approval.approved", "tool.started", "tool.completed"]);
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM media_files").get().n, 0);
  const cases = [["recycle",0], ["single",71], ["overflow",71], ["exact",0], ["concurrent",71],
    ["count",73], ["foreign-output",73], ["size",73], ["file-quota",78], ["fork",77], ["memory",75]];
  for (const entry of ["plan","graph"])
    for (const [device, status] of [["Vulkan0",0],["Vulkan1",72],["CPU",72]])
      cases.push([entry + "/" + device, status]);
  const staging = join(root, "media-staging");
  for (const [mode, code] of cases) {
    const run = runFixture(db, binary, mode, signal);
    if (code) await assert.rejects(run, e => e.code === code, mode);
    else await run;
    assert.deepEqual(await readdir(staging), []);
  }
  await assert.rejects(runFixture(db, binary, "log-limit", signal), /Worker output limit/);
  assert.deepEqual(await readdir(staging), []);
  const controller = new AbortController();
  const stopped = assert.rejects(runFixture(db, binary, "wait", controller.signal), {name:"AbortError"});
  let child;
  try {
    for (let i = 0; i < 200 && !child; ++i) {
      const [dir] = await readdir(staging);
      if (dir) child = Number(await readFile(join(staging, dir, "started"), "utf8").catch(() => ""));
      if (!child) await delay(10);
    }
    assert(child > 0, "fixture did not enter the running state");
  } finally { controller.abort(); await stopped; }
  assert.throws(() => process.kill(child, 0), {code:"ESRCH"});
  assert.deepEqual(await readdir(staging), []);
  console.log(JSON.stringify({processCases:cases.length, synthetic:receipt, askTrace:"PASS", cancellation:"PASS"}));
} finally { db.close(); await rm(root,{recursive:true,force:true}); }

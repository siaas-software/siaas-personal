// Run from each built checkout, using the same harness. Loopback only.
// Measure HTTP readiness and server resources independently of the test driver.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { desktop } from "./fixtures/rc8-desktop.mjs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const rc8 = version === "1.1.0-rc.8";
assert(rc8 || version === "1.1.0-rc.7.2.1");
const f = await desktop();
const { a, b, project, db, get } = f;
const session = f.chat(a),
  peer = f.chat(b),
  past = f.chat(a);
const path = "/api/projects/" + project.id;
const scope = { session, assistant: a.id };
const report = { version, schema: db.sql.prepare("PRAGMA user_version").get().user_version };
function size() {
  assert.equal(db.sql.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy, 0);
  return (
    db.sql.prepare("PRAGMA page_size").get().page_size * db.sql.prepare("PRAGMA page_count").get().page_count
  );
}
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
async function time(work) {
  const start = performance.now();
  await work();
  return Math.round((performance.now() - start) * 100) / 100;
}
async function send(id = session, question = "2+2") {
  const result = await get("/api/chat", { conversation_id: id, question });
  assert(result.includes('"type":"done"'), result.slice(-110));
  if (question === "2+2") assert.match(result, /"text":"4"/);
}
async function run() {
  const initial = await get(path + "/runs", { question: "2+2" }, 202);
  for (let i = 0; i < 100; i++) {
    const row = (await get(path + "/runs")).find((r) => r.id === initial.id);
    if (row.status !== "running") {
      assert.equal(row.status, "complete");
      assert.deepEqual(
        row.steps.map((s) => s.text),
        ["4", "4"],
      );
      return;
    }
    await wait(10);
  }
  assert.fail("project timeout");
}
try {
  report.emptyBytes = size();
  f.seed(
    session,
    128,
    "The review of the project and launch notes is on Tuesday.",
    "The next review is on Tuesday.",
  );
  f.seed(past, 4);
  const original = db.rows("messages").filter((m) => m.conversation_id === session);
  report.originalBytes = bytes(original.map(({ role, content }) => ({ role, content })));
  report.seedBytes = size();
  report.coldMs = Math.round(await f.start());
  const before = await f.sample();
  report.readyRss = before.rss;
  report.startCpuMs = Math.round((before.cpu.user + before.cpu.system) / 1000);
  report.modelMs = await time(() => send(session, "When is our next review?"));
  assert.equal(f.prompts.length, 1);
  report.historyBytes = bytes(f.prompts[0].slice(1, -1));
  report.promptBytes = bytes(f.prompts[0]);
  if (rc8) assert(report.historyBytes <= 3072);
  await f.disconnect();
  report.offlineMs = [];
  for (let i = 0; i < 3; i++) report.offlineMs.push(await time(() => send()));
  report.concurrentMs = await time(() => Promise.all([send(), send(peer), run()]));
  const after = await f.sample();
  report.workCpuMs = Math.round(
    (after.cpu.user + after.cpu.system - before.cpu.user - before.cpu.system) / 1000,
  );
  report.endRss = after.rss;
  report.maxRss = after.peak * 1024;
  await f.stop();
  report.endBytes = size();
  report.restartMs = Math.round(await f.start());
  if (rc8) {
    const events = () =>
      db.sql.prepare("SELECT COUNT(*) AS n FROM execution_events WHERE session_id=?").get(session).n;
    const count = events();
    report.compactionMs = await time(async () => {
      const state = await get(path + "/trace/session", scope);
      assert.equal(state.state, "complete");
      assert(state.context.truncated);
      report.projectionBytes = bytes(state.context.data);
      assert(report.projectionBytes <= 4096);
    });
    assert.equal(events(), count);
    assert.deepEqual(
      db
        .rows("messages")
        .filter((m) => m.conversation_id === session)
        .slice(0, 256),
      original,
    );
    report.recallMs = [];
    for (let i = 0; i < 6; i++)
      report.recallMs.push(
        await time(async () => {
          const result = await get(path + "/recall", { ...scope, query: "Cedar" });
          assert(result.matches.length > 0 && result.matches.every((m) => m.session === past));
          report.recallBytes = bytes(result);
        }),
      );
    const lost = f.chat(a);
    const binding = { tenant_id: f.tenant_id, assistant_id: a.id, conversation_id: lost };
    const turn = db.startChatTurn(
      lost,
      { ...binding, role: "user", content: "Interrupted" },
      { ...binding, role: "assistant", status: "pending" },
      randomUUID(),
    );
    assert.equal(turn.status, "accepted");
    db.put(
      "conversations",
      { ...db.get("conversations", lost), lease_until: new Date(0).toISOString() },
      true,
    );
    report.recoveryMs = await time(async () => {
      const view = await get(path + "/recovery", { assistant: a.id, session: lost });
      assert.equal(view.executions[0].state, "interrupted");
    });
  }
  assert.equal(db.sql.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  console.log(JSON.stringify(report));
} finally {
  await f.close();
}

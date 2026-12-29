import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalDatabase } from "../src/lib/local/database";
import { ExecutionEventStore } from "../src/lib/local/execution-events";
import { SessionSnapshots } from "../src/lib/local/session-snapshots";
import {
  abandonExecution,
  assertExecution,
  beginExecution,
  finishExecution,
  inspectRecovery,
  migrateExecutionCheckpoints,
  reconcileExecutions,
  replaySafety,
  reserveExecution,
} from "../src/lib/local/execution-recovery";
import { runNativeOperation } from "../src/lib/local/native-permissions";
import { LOCAL_USER_ID as tenant_id } from "../src/lib/runtime";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "siaas-recovery-"));
  let db = new LocalDatabase(dir);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const project = db.put("projects", {
    tenant_id,
    name: "One",
    permissions: { rules: [{ capability: "mcp.write", decision: "allow" }] },
  });
  const projectId = project.id as string;
  const a = db.put("assistants", { tenant_id, project_id: projectId });
  const assistantId = a.id as string;
  const sessionId = db.put("conversations", { tenant_id, assistant_id: assistantId }).id as string;
  const fields = { tenant_id, assistant_id: assistantId, conversation_id: sessionId };
  const request = randomUUID();
  const claim = (id: string = request) =>
    db.startChatTurn(
      sessionId,
      { ...fields, role: "user", content: "private" },
      { ...fields, role: "assistant", status: "pending" },
      id,
    );
  const start = () => {
    const turn = claim();
    assert.equal(turn.status, "accepted");
    const scope = { projectId, sessionId, lease: turn.lease, traceId: turn.traceId };
    beginExecution(db, scope, assistantId);
    return scope;
  };
  return {
    dir,
    get db() {
      return db;
    },
    project,
    projectId,
    assistantId,
    sessionId,
    a,
    request,
    claim,
    start,
    reopen() {
      db.close();
      db = new LocalDatabase(dir);
    },
    inspect() {
      return inspectRecovery(db, projectId, sessionId, assistantId)!;
    },
    reply() {
      return db.rows("messages").find((m) => m.role === "assistant")!;
    },
    expire() {
      db.put(
        "conversations",
        { ...db.get("conversations", sessionId), lease_until: new Date(0).toISOString() },
        true,
      );
    },
  };
}

for (const phase of ["reserved", "before", "dispatched", "write", "receipt", "transaction", "complete"]) {
  test("real SQLite restart after child exit at " + phase, (t) => {
    const f = fixture(t);
    const child = spawnSync(
      process.execPath,
      ["--import", "tsx", "tests/fixtures/execution-crash.ts", f.dir, phase, f.sessionId, f.request],
      { encoding: "utf8", timeout: 20000 },
    );
    assert.equal(child.status, 73, child.stderr);
    // Inspect from the surviving connection before any startup reconciliation.
    const writes = f.db.sql.prepare("SELECT total_changes() AS n").get();
    const seen = inspectRecovery(f.db, f.projectId, f.sessionId, f.assistantId, undefined, false)!;
    const pending = seen.executions[0];
    assert.equal(pending.state, phase === "complete" ? "completed" : "stale");
    assert.equal(pending.uncertain, phase === "dispatched" || phase === "write");
    assert.equal(pending.recoverable, false);
    assert.equal(seen.replayAllowed, false);
    if (pending.tools.length)
      assert.equal(pending.tools[0].status, pending.uncertain ? "uncertain" : "completed");
    assert.deepEqual(f.db.sql.prepare("SELECT total_changes() AS n").get(), writes);
    f.reopen();
    const before = phase === "before" || phase === "reserved";
    const uncertain = phase === "dispatched" || phase === "write";
    const view = f.inspect();
    const run = view.executions[0];
    assert.equal(run.state, phase === "complete" ? "completed" : "interrupted");
    assert.equal(run.verified, true);
    assert.equal(run.uncertain, uncertain);
    assert.equal(run.recoverable, before);
    assert.equal(view.replayAllowed, false);
    assert.equal(run.tools.length, before ? 0 : 1);
    if (!before) {
      assert.equal(run.tools[0].safety, phase === "write" ? "requires-inspection" : "non-replayable");
      assert.equal(run.tools[0].status, uncertain ? "uncertain" : "completed");
    }
    assert.equal(f.reply().content, phase === "complete" ? "final" : "partial");
    assert.equal(f.reply().status, phase === "complete" ? "complete" : "error");
    assert.equal(f.db.get("conversations", f.sessionId)!.lease_token, null);
    assert.equal(f.claim().status, "duplicate");
    const events = () => f.db.sql.prepare("SELECT id,kind FROM execution_events ORDER BY sequence").all();
    const prior = events();
    assert.equal(
      prior.filter((e) => String(e.kind).startsWith("execution.")).length,
      phase === "reserved" ? 0 : 1,
    );
    assert(
      !JSON.stringify(f.db.sql.prepare("SELECT * FROM execution_checkpoints").all()).match(
        /private|secret-marker/,
      ),
    );
    f.reopen();
    assert.deepEqual(f.inspect(), view);
    assert.deepEqual(events(), prior);
    assert.equal(f.db.sql.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    const file = join(f.dir, "effect");
    if (before) assert(!existsSync(file));
    else assert.equal(readFileSync(file, "utf8"), phase === "write" ? "first chunk" : "call");
  });
}

test("competing connection, stale token and duplicate dispatch are fenced", async (t) => {
  const f = fixture(t);
  const scope = f.start();
  const peer = new LocalDatabase(f.dir);
  try {
    assert.equal(
      inspectRecovery(peer, f.projectId, f.sessionId, f.assistantId)!.executions[0].state,
      "running",
    );
    assert.equal(f.claim(randomUUID()).status, "busy");
    assert.throws(() => beginExecution(f.db, scope, f.assistantId), /Duplicate/);
    let calls = 0;
    const dispatch = (params = { value: "private", n: 1 }) =>
      runNativeOperation(
        f.db,
        f.assistantId,
        scope,
        new AbortController().signal,
        "create_report",
        params,
        () => ++calls,
      );
    await dispatch();
    await assert.rejects(dispatch({ n: 1, value: "private" }), /Duplicate side effect/);
    assert.equal(calls, 1);
    f.expire();
    reconcileExecutions(peer);
    const next = f.claim(randomUUID());
    assert.equal(next.status, "accepted");
    await assert.rejects(dispatch(), /lease/);
    assert.throws(() => finishExecution(f.db, scope, f.assistantId, "completed", () => ++calls), /lease/);
    abandonExecution(f.db, scope.traceId, scope.lease, true);
    assert.equal(f.db.get("conversations", f.sessionId)!.lease_token, next.lease);
    assert.equal(calls, 1);
    assert.equal(f.inspect().executions[1].tools.length, 1);
  } finally {
    peer.close();
  }
});

test("cancelled reconciliation rolls back, then settles only the old writer", (t) => {
  const f = fixture(t);
  const scope = f.start();
  f.expire();
  const control = new AbortController();
  let checks = 0;
  const signal = {
    throwIfAborted() {
      if (++checks === 2) control.abort();
      control.signal.throwIfAborted();
    },
  } as AbortSignal;
  assert.throws(() => reconcileExecutions(f.db, {}, signal), /aborted/);
  assert.equal(f.reply().status, "pending");
  assert.throws(
    () => inspectRecovery(f.db, f.projectId, f.sessionId, f.assistantId, control.signal),
    /aborted/,
  );
  abandonExecution(f.db, scope.traceId, scope.lease, true);
  assert.equal(f.inspect().executions[0].state, "cancelled");
  assert.equal(f.reply().status, "error");
  assert.equal(
    f.db.sql.prepare("SELECT COUNT(*) AS n FROM execution_events WHERE kind='execution.cancelled'").get()?.n,
    1,
  );
});

test("revoked policy, removed source and membership round trip prevent recovery", async (t) => {
  for (const change of ["revoke", "remove", "move"]) {
    const f = fixture(t);
    const doc = f.db.put("documents", { tenant_id, assistant_id: f.assistantId });
    const scope = f.start();
    if (change === "revoke") {
      f.db.put(
        "projects",
        { ...f.project, permissions: { rules: [{ capability: "reports.create", decision: "deny" }] } },
        true,
      );
      await assert.rejects(
        runNativeOperation(
          f.db,
          f.assistantId,
          scope,
          new AbortController().signal,
          "create_report",
          {},
          () => assert.fail("revocation ignored"),
        ),
        /denied/,
      );
    } else if (change === "remove") {
      f.db.sql.prepare("DELETE FROM documents WHERE id=?").run(doc.id);
    } else {
      const other = f.db.put("projects", { tenant_id });
      f.db.put("assistants", { ...f.a, project_id: other.id }, true);
      assert.equal(inspectRecovery(f.db, f.projectId, f.sessionId, f.assistantId), null);
      assert.throws(() => assertExecution(f.db, scope, f.assistantId), /lease/);
      f.db.put("assistants", f.a, true);
    }
    f.expire();
    const view = f.inspect().executions[0];
    assert.equal(view.recoverable, false);
    if (change === "move") assert.equal(view.verified, false);
    else assert.equal(view.authorizationCurrent, false);
    assert.equal(inspectRecovery(f.db, f.projectId, f.sessionId, randomUUID()), null);
  }
});

test("invalid checkpoint and missing committed outcome fail closed without losing original events", async (t) => {
  for (const corrupt of ["event", "checkpoint"]) {
    const f = fixture(t);
    const scope = f.start();
    await runNativeOperation(
      f.db,
      f.assistantId,
      scope,
      new AbortController().signal,
      "list_sources",
      {},
      () => [],
    );
    assert.equal(f.inspect().executions[0].tools[0].safety, "read-only");
    if (corrupt === "event") f.db.sql.exec("DELETE FROM execution_events WHERE kind='tool.completed'");
    else f.db.sql.exec("UPDATE execution_checkpoints SET payload='{'");
    f.expire();
    f.reopen();
    const run = f.inspect().executions[0];
    assert.equal(run.verified, false);
    assert.equal(run.uncertain, true);
    assert.deepEqual(run.tools, []);
    if (corrupt === "checkpoint") assert.equal(f.claim(randomUUID()).status, "busy");
    assert.equal(
      f.db.sql.prepare("SELECT count(*) AS n FROM execution_events WHERE kind='session.started'").get()?.n,
      1,
    );
  }
});

test("damaged derived snapshot cannot make interrupted history recoverable", (t) => {
  const f = fixture(t);
  const scope = f.start();
  const owner = { projectId: f.projectId, assistantId: f.assistantId, sessionId: f.sessionId };
  const store = new ExecutionEventStore(f.db);
  for (let n = 0; n < 20; n++) store.append({ ...scope, ...owner, kind: "router.decision" });
  abandonExecution(f.db, scope.traceId, scope.lease, false);
  assert.equal(new SessionSnapshots(f.db).compact(owner).state, "complete");
  assert.equal(f.inspect().executions[0].recoverable, true);
  f.db.sql.prepare("UPDATE session_snapshots SET checksum=?").run("0".repeat(64));
  f.reopen();
  assert.equal(f.inspect().snapshot, "stale");
  assert.equal(f.inspect().executions[0].recoverable, false);
});

test("project restart preserves completed delegation, interrupts successor and never replays handoff", (t) => {
  const f = fixture(t);
  const peer = f.db.put("assistants", { tenant_id, project_id: f.projectId });
  f.db.put("projects", { ...f.project, orchestration: { enabled: true,
    assistant_ids: [f.assistantId, peer.id], max_steps: 2 } }, true);
  const run = f.db.put("project_runs", {
    tenant_id,
    project_id: f.projectId,
    lease_until: new Date(Date.now() + 30000).toISOString(),
    steps: [{ status: "complete" }, { status: "running" }],
  });
  const root = { projectId: f.projectId, sessionId: run.id, traceId: run.id, lease: randomUUID() };
  f.db.transaction(() => reserveExecution(f.db, root, root.lease, run.lease_until));
  beginExecution(f.db, root);
  const first = { ...root, parentTraceId: root.traceId, traceId: randomUUID() };
  const second = { ...first, traceId: randomUUID() };
  beginExecution(f.db, first, f.assistantId);
  finishExecution(f.db, first, f.assistantId, "completed", () => {});
  beginExecution(f.db, second, peer.id);
  f.db.put("project_runs", { ...run, lease_until: null }, true);
  const readonly = inspectRecovery(f.db, f.projectId, run.id, undefined, undefined, false)!;
  assert.equal(readonly.executions[0].state, "stale");
  assert.deepEqual(readonly.executions[0].children.map(s=>s.state), ["completed", "stale"]);
  assert.equal(f.db.get("project_runs", run.id)?.status, "running");
  f.reopen();
  const view = inspectRecovery(f.db, f.projectId, run.id)!;
  assert.equal(view.executions[0].state, "interrupted");
  assert.deepEqual(
    view.executions[0].children?.map((s) => [s.trace, s.parent, s.state]),
    [
      [first.traceId, run.id, "completed"],
      [second.traceId, run.id, "interrupted"],
    ],
  );
  assert.deepEqual(
    f.db.get("project_runs", run.id)!.steps.map((s: { status: string }) => s.status),
    ["complete", "error"],
  );
  assert.throws(() => assertExecution(f.db, second, peer.id), /lease/);
  f.reopen();
  assert.deepEqual(inspectRecovery(f.db, f.projectId, run.id), view);
});

test("14 to 15 DDL rollback, restart integrity and owned deletion", (t) => {
  const f = fixture(t);
  f.db.sql.exec(`DROP TABLE execution_checkpoints; DROP TABLE application_events; PRAGMA user_version=14;
    CREATE TABLE execution_lease(blocked TEXT)`);
  assert.throws(() => migrateExecutionCheckpoints(f.db), /execution_lease/);
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 14);
  assert(!f.db.sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='execution_checkpoints'").get());
  f.db.sql.exec("DROP TABLE execution_lease");
  f.reopen();
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 16);
  assert.equal(replaySafety.reconcile, "idempotent");
  f.start();
  f.db.sql.prepare("DELETE FROM conversations WHERE id=?").run(f.sessionId);
  assert.deepEqual(f.db.sql.prepare("SELECT * FROM execution_checkpoints").all(), []);
  assert.deepEqual(f.db.sql.prepare("PRAGMA foreign_key_check").all(), []);
});

test("an aborted external call remains uncertain even after cancellation and restart", async (t) => {
  const f = fixture(t);
  const scope = f.start();
  const control = new AbortController();
  let calls = 0;
  await assert.rejects(
    runNativeOperation(
      f.db,
      f.assistantId,
      scope,
      control.signal,
      "mcp_call",
      { command: "fixture" },
      () => {
        calls++;
        control.abort();
        control.signal.throwIfAborted();
      },
      { capability: "mcp.fixture", assigned: () => true },
    ),
    /aborted/,
  );
  finishExecution(f.db, scope, f.assistantId, "cancelled", () => {});
  f.reopen();
  const run = f.inspect().executions[0];
  assert.equal(run.state, "cancelled");
  assert.equal(run.tools[0].status, "uncertain");
  assert.equal(run.uncertain, true);
  assert.equal(run.recoverable, false);
  assert.equal(calls, 1);
});

test("orphaned tool event cannot authorize local recovery", (t) => {
  const f = fixture(t);
  const scope = f.start();
  new ExecutionEventStore(f.db).append({
    ...scope,
    assistantId: f.assistantId,
    kind: "tool.started",
    details: { tool_key: "mcp.write" },
  });
  f.expire();
  f.reopen();
  const run = f.inspect().executions[0];
  assert.equal(run.verified, false);
  assert.equal(run.uncertain, true);
  assert.equal(run.recoverable, false);
});

test("read-only inspection never claims, reconciles or replays an expired lease", (t) => {
  const f = fixture(t);
  f.start();
  f.expire();
  const before = f.db.sql.prepare("SELECT total_changes() n").get();
  const view = inspectRecovery(f.db, f.projectId, f.sessionId, f.assistantId, undefined, false);
  assert.equal(view?.executions[0].state, "stale");
  assert.equal(view?.executions[0].recoverable, false);
  assert.equal(view?.executions[0].uncertain, false);
  assert.deepEqual(f.db.sql.prepare("SELECT total_changes() n").get(), before);
  assert.equal(f.reply().status, "pending");
  assert.equal(f.inspect().executions[0].state, "interrupted");
});

test("inspection distinguishes an active writer from an unverified or replaced lease", (t) => {
  const f = fixture(t);
  const scope = f.start();
  const inspect = () => inspectRecovery(f.db, f.projectId, f.sessionId, f.assistantId, undefined, false)!;
  assert.equal(inspect().executions[0].state, "running");
  const row = f.db.get("conversations", f.sessionId)!;
  f.db.put("conversations", { ...row, lease_token: randomUUID() }, true);
  assert.equal(inspect().executions[0].state, "stale");
  assert.notEqual(f.db.get("conversations", f.sessionId)?.lease_token, scope.lease);
  f.db.sql.prepare("UPDATE execution_checkpoints SET checksum=?").run("0".repeat(64));
  const unknown = inspect().executions[0];
  assert.equal(unknown.state, "uncertain");
  assert.equal(unknown.verified, false);
  assert.equal(unknown.recoverable, false);
  assert.equal(f.reply().status, "pending");
});

test("matching but expired deadlines are stale even while the owning process exists", (t) => {
  const f = fixture(t);
  const until = new Date(0).toISOString();
  const run = f.db.put("project_runs", { tenant_id, project_id: f.projectId, lease_until: until });
  const scope = { projectId: f.projectId, sessionId: run.id, traceId: run.id, lease: randomUUID() };
  f.db.transaction(() => reserveExecution(f.db, scope, scope.lease, until));
  const reader = new LocalDatabase(f.dir, "inspect");
  try {
    const view = inspectRecovery(reader, f.projectId, run.id, undefined, undefined, false)!;
    assert.equal(view.executions[0].state, "stale");
    assert.equal(view.executions[0].verified, false);
    assert.equal(view.executions[0].recoverable, false);
    assert.equal(reader.sql.prepare("SELECT total_changes() n").get()?.n, 0);
    assert.throws(() => reader.sql.exec("DELETE FROM execution_checkpoints"), /readonly/i);
    assert.equal(f.db.get("project_runs", run.id)?.status, "running");
  } finally {
    reader.close();
  }
  assert.equal(inspectRecovery(f.db, f.projectId, run.id)?.executions[0].state, "interrupted");
});

for (const race of ["response lost", "cancel", "timeout", "revoke"]) {
  test("WP03 rejects late success and changed retry after " + race, async (t) => {
    const f = fixture(t);
    const scope = f.start();
    assert.equal(f.claim().status, "duplicate");
    const controller = new AbortController();
    const signal = race === "timeout" ? AbortSignal.timeout(10) : controller.signal;
    let calls = 0;
    const dispatch = (title: string, token: AbortSignal, work: () => Promise<void>) =>
      runNativeOperation(f.db, f.assistantId, scope, token, "create_report", { title }, async () => {
        calls++;
        await work();
      });
    await assert.rejects(dispatch("first", signal, async () => {
      assert.equal(f.claim().status, "duplicate");
      if (race === "response lost") throw new Error("response lost");
      if (race === "cancel") controller.abort();
      if (race === "timeout") await new Promise(resolve => setTimeout(resolve, 30));
      if (race === "revoke") f.db.put("projects", { ...f.project,
        permissions: { rules: [{ capability: "reports.create", decision: "deny" }] } }, true);
    }));
    assert.equal(f.inspect().executions[0].tools[0].status, "uncertain");
    await assert.rejects(dispatch("changed", new AbortController().signal, async () => {}));
    assert.equal(calls, 1);
    assert.throws(() => finishExecution(f.db, scope, f.assistantId, "completed", () => assert.fail()));
    finishExecution(f.db, scope, f.assistantId, "failed", () => {});
    f.reopen();
    assert.equal(f.claim().status, "duplicate");
    const view = f.inspect();
    assert.equal(view.executions[0].uncertain, true);
    assert.equal(view.executions[0].state, "failed");
    assert.equal(view.replayAllowed, false);
    assert.equal(f.db.sql.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  });
}

test("WP03 overlapping write is fenced, distinct request remains independent", async (t) => {
  const f = fixture(t);
  const scope = f.start();
  let calls = 0;
  const dispatch = (trace: typeof scope, n: number) => runNativeOperation(
    f.db, f.assistantId, trace, new AbortController().signal, "create_report", { n }, async () => ++calls);
  const first = dispatch(scope, 1);
  await assert.rejects(dispatch(scope, 2));
  await first;
  finishExecution(f.db, scope, f.assistantId, "completed", () => {});
  const turn = f.claim(randomUUID());
  assert.equal(turn.status, "accepted");
  const second = { ...scope, lease: turn.lease, traceId: turn.traceId };
  beginExecution(f.db, second, f.assistantId);
  await dispatch(second, 1);
  assert.equal(calls, 2);
});

test("WP03 request identity distinguishes assistants and projects", (t) => {
  const f = fixture(t);
  f.start();
  const other = f.db.put("projects", { tenant_id });
  for (const project_id of [f.projectId, other.id]) {
    const assistant_id = f.db.put("assistants", { tenant_id, project_id }).id;
    const conversation_id = f.db.put("conversations", { tenant_id, assistant_id }).id;
    const fields = { tenant_id, assistant_id, conversation_id };
    const claim = () => f.db.startChatTurn(conversation_id, { ...fields, role: "user", content: "same" },
      { ...fields, role: "assistant", status: "pending" }, f.request);
    assert.equal(claim().status, "accepted");
    assert.equal(claim().status, "duplicate");
  }
  assert.equal(f.claim().status, "duplicate");
});

test("WP03 project selection cannot regain authority after revoke and restore between checks", async (t) => {
  const f = fixture(t);
  const project = { ...f.project, orchestration: { enabled: true, assistant_ids: [f.assistantId], max_steps: 1 } };
  f.db.put("projects", project, true);
  const run = f.db.put("project_runs", { tenant_id, project_id: f.projectId,
    lease_until: new Date(Date.now() + 30000).toISOString(), steps: [] });
  const root = { projectId: f.projectId, sessionId: run.id, traceId: run.id, lease: randomUUID() };
  f.db.transaction(() => reserveExecution(f.db, root, root.lease, run.lease_until));
  beginExecution(f.db, root);
  const child = { ...root, parentTraceId: root.traceId, traceId: randomUUID() };
  beginExecution(f.db, child, f.assistantId);
  f.db.put("projects", { ...project, orchestration: { ...project.orchestration, enabled: false } }, true);
  f.db.put("projects", project, true);
  let dispatches = 0;
  await assert.rejects(runNativeOperation(f.db, f.assistantId, child, new AbortController().signal,
    "create_report", {}, () => ++dispatches));
  assert.equal(dispatches, 0);
});

test("WP03 parent binds ordered children, independent effects and all required completions", async (t) => {
  const f = fixture(t);
  const peer = f.db.put("assistants", { tenant_id, project_id: f.projectId });
  const unrelated = f.db.put("assistants", { tenant_id, project_id: f.projectId });
  f.db.put("projects", { ...f.project, orchestration: { enabled: true,
    assistant_ids: [f.assistantId, peer.id], max_steps: 2 } }, true);
  const run = f.db.put("project_runs", { tenant_id, project_id: f.projectId,
    lease_until: new Date(Date.now() + 30000).toISOString(), steps: [] });
  const root = { projectId: f.projectId, sessionId: run.id, traceId: run.id, lease: randomUUID() };
  f.db.transaction(() => reserveExecution(f.db, root, root.lease, run.lease_until));
  beginExecution(f.db, root);
  const child = () => ({ ...root, parentTraceId: root.traceId, traceId: randomUUID() });
  assert.throws(() => beginExecution(f.db, child(), unrelated.id));
  assert.throws(() => beginExecution(f.db, child(), peer.id));
  let calls = 0;
  for (const owner of [f.assistantId, peer.id]) {
    const trace = child();
    beginExecution(f.db, trace, owner);
    await runNativeOperation(f.db, owner, trace, new AbortController().signal,
      "create_report", { title: "same" }, () => ++calls);
    finishExecution(f.db, trace, owner, "completed", () => {});
    if (owner === f.assistantId) {
      assert.throws(() => beginExecution(f.db, child(), owner));
      assert.throws(() => finishExecution(f.db, root, undefined, "completed", () => {}));
    }
  }
  assert.equal(calls, 2);
  assert.throws(() => beginExecution(f.db, child(), peer.id));
  finishExecution(f.db, root, undefined, "completed", () => {
    f.db.put("project_runs", { ...run, status: "complete", lease_until: null }, true);
  });
  assert.equal(inspectRecovery(f.db, f.projectId, run.id)!.executions[0].state, "completed");
});

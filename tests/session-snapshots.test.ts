import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { LocalDatabase, migrateSessionSnapshots } from "../src/lib/local/database";
import { ExecutionEventStore } from "../src/lib/local/execution-events";
import { SessionSnapshots } from "../src/lib/local/session-snapshots";
import { LOCAL_USER_ID as tenant_id } from "../src/lib/runtime";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "siaas-snapshots-"));
  let db = new LocalDatabase(dir);
  const projectId = db.put("projects", { tenant_id, name: "One" }).id as string;
  const other = db.put("projects", { tenant_id, name: "Two" }).id as string;
  const assistant = (parent: string) =>
    db.put("assistants", { tenant_id, project_id: parent, name: "A" }).id as string;
  const owner = { projectId, assistantId: assistant(projectId), sessionId: randomUUID() };
  const sibling = { ...owner, assistantId: assistant(projectId) };
  const foreign = { ...owner, projectId: other, assistantId: assistant(other) };
  const root = randomUUID();
  new ExecutionEventStore(db).append({
    ...owner, assistantId: null, traceId: root, kind: "session.started",
  });
  return {
    owner, sibling, foreign, root,
    get db() { return db; },
    get view() { return new SessionSnapshots(db); },
    append(count: number, scope = owner) {
      const events = new ExecutionEventStore(db);
      const traceId = randomUUID();
      for (let i = 0; i < count; i++) events.append({
        ...scope, traceId, parentTraceId: root, kind: "router.decision",
        details: { execution_path: "deterministic", step_index: i },
      });
    },
    identities() {
      return db.sql.prepare("SELECT * FROM execution_events ORDER BY sequence").all();
    },
    reopen() { db.close(); db = new LocalDatabase(dir); },
    clean() { db.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

test("long interleaved sessions roll from raw events with exact provenance and bounded output", t => {
  const f = fixture();
  t.after(() => f.clean());
  f.append(1000);
  f.append(10, f.sibling);
  f.append(12);
  const before = f.identities();
  const first = f.view.compact(f.owner);
  assert.equal(first.state, "complete");
  assert(first.snapshot);
  assert.equal(first.snapshot.summary.count, 64);
  assert.equal(first.snapshot.model, null);
  assert.equal(first.snapshot.version, 1);
  assert.match(first.snapshot.input_hash, /^[a-f0-9]{64}$/);
  assert.equal(first.context.truncated, true);
  assert(first.context.bytes <= 4096);
  assert.equal(first.context.bytes, Buffer.byteLength(JSON.stringify(first.context.data)));
  const own = before.filter(row => row.assistant_id === f.owner.assistantId);
  assert.deepEqual(first.snapshot.provenance, own.slice(-70, -6).map(row => ({
    event: row.id, sequence: row.sequence, trace: row.trace_id, parent: f.root,
  })));
  assert.equal(first.snapshot.source_sequence_start, own.at(-70)?.sequence);
  assert.equal(first.snapshot.source_sequence_end, own.at(-7)?.sequence);
  assert.deepEqual(first.context.data.originals.map(row => row.id), own.slice(-6).map(row => row.id));
  assert.deepEqual(f.identities(), before);
  f.reopen();
  assert.deepEqual(f.view.inspect(f.owner), first);
  assert.deepEqual(f.view.compact(f.owner), first);
  assert(f.view.inspect(f.owner, 64).context.bytes <= 64);
  assert.throws(() => f.view.inspect(f.owner, Infinity), /budget/);
  f.append(10);
  assert.equal(f.view.inspect(f.owner).state, "stale");
  assert.equal(f.view.inspect(f.owner).snapshot, null);
  const rolled = f.view.compact(f.owner);
  assert(rolled.snapshot);
  assert.notEqual(rolled.snapshot.input_hash, first.snapshot.input_hash);
  assert.equal(rolled.snapshot.summary.count, 64);
  assert.equal(f.identities().length, before.length + 10);
  assert.equal(f.db.sql.prepare("SELECT count(*) AS n FROM session_snapshots").get()?.n, 1);
  f.db.sql.exec("DELETE FROM session_snapshots");
  const rebuilt = f.view.compact(f.owner);
  assert.equal(rebuilt.snapshot?.input_hash, rolled.snapshot.input_hash);
  assert.deepEqual(rebuilt.snapshot?.summary, rolled.snapshot.summary);
});

test("cancelled and incomplete snapshots survive reopen without supplying derived context", t => {
  const f = fixture();
  t.after(() => f.clean());
  f.append(5);
  assert.equal(f.view.compact(f.owner).state, "incomplete");
  f.append(20);
  const cancelled = f.view.compact(f.owner, AbortSignal.abort());
  assert.equal(cancelled.state, "incomplete");
  assert.equal(cancelled.snapshot, null);
  f.reopen();
  assert.equal(f.view.inspect(f.owner).state, "incomplete");
  assert.equal(f.view.compact(f.owner).state, "complete");
});

test("snapshot damage, model substitution and source removal invalidate the derived view", t => {
  const f = fixture();
  t.after(() => f.clean());
  f.append(21);
  const original = f.view.compact(f.owner).snapshot!;
  for (const change of [
    "model='unapproved'", "algorithm='unknown'", "version=2", "input_hash=lower(hex(randomblob(32)))",
    "created_at='invalid'", "provenance='[]'", "summary='untrusted'", "source_sequence_end=999",
    "checksum=lower(hex(randomblob(32)))",
  ]) {
    f.db.sql.exec("UPDATE session_snapshots SET " + change);
    const invalid = f.view.inspect(f.owner);
    assert.equal(invalid.state, "stale", change);
    assert.equal(invalid.snapshot, null);
    assert.equal(invalid.context.data.summary, null);
    assert.equal(f.view.compact(f.owner).snapshot?.input_hash, original.input_hash);
  }
  f.db.sql.prepare("DELETE FROM execution_events WHERE sequence=?").run(original.source_sequence_start);
  assert.equal(f.view.inspect(f.owner).state, "stale");
  assert.notEqual(f.view.compact(f.owner).snapshot?.input_hash, original.input_hash);
  f.db.sql.prepare(`INSERT INTO execution_events
    (id, project_id, assistant_id, session_id, trace_id, sequence, kind, created_at, details)
    VALUES (?,?,?,?,?,100,'router.decision',?,?)`).run(randomUUID(), f.owner.projectId,
      f.owner.assistantId, f.owner.sessionId, randomUUID(), new Date().toISOString(),
      JSON.stringify({ execution_path: "/private/path" }));
  const failed = f.view.compact(f.owner);
  assert.equal(failed.state, "failed");
  assert(!JSON.stringify(failed).includes("private"));
  assert.equal(failed.context.truncated, true);
  assert.equal(f.db.sql.prepare("SELECT state FROM session_snapshots").get()?.state, "failed");
});

test("session reads require both owners and never fall back to project history", t => {
  const f = fixture();
  t.after(() => f.clean());
  f.append(20);
  f.view.compact(f.owner);
  for (const owner of [f.sibling, f.foreign, { ...f.owner, sessionId: randomUUID() }]) {
    const read = f.view.compact(owner);
    assert.equal(read.state, "absent");
    assert.deepEqual(read.context.data.originals, []);
  }
  assert.throws(() => f.view.compact({ ...f.owner, assistantId: f.foreign.assistantId }));
  f.db.sql.prepare("DELETE FROM assistants WHERE id=?").run(f.owner.assistantId);
  assert.throws(() => f.view.inspect(f.owner));
  assert.equal(f.db.sql.prepare("SELECT count(*) AS n FROM session_snapshots").get()?.n, 0);
  assert.deepEqual(f.db.sql.prepare("PRAGMA foreign_key_check").all(), []);
});

test("interrupted snapshot write leaves the previous evidence and original events intact", t => {
  const f = fixture();
  t.after(() => f.clean());
  f.append(20);
  const previous = f.view.compact(f.owner).snapshot!;
  f.append(10);
  const before = f.identities();
  f.db.sql.exec(`CREATE TEMP TRIGGER fail_write BEFORE UPDATE ON session_snapshots
    BEGIN SELECT RAISE(ABORT, 'write interrupted'); END`);
  assert.throws(() => f.view.compact(f.owner), /write interrupted/);
  f.reopen();
  assert.deepEqual(f.identities(), before);
  assert.equal(f.db.sql.prepare("SELECT input_hash FROM session_snapshots").get()?.input_hash, previous.input_hash);
  assert.equal(f.view.inspect(f.owner).state, "stale");
  assert.equal(f.view.compact(f.owner).state, "complete");
});

test("schema 12 fixture rolls back DDL and data on a failed migration, then migrates through 13 and reopens at 16", t => {
  const f = fixture();
  t.after(() => f.clean());
  f.append(25);
  const original = f.identities();
  f.db.sql.exec(`
    DROP TRIGGER snapshot_source_removed;
    DROP TRIGGER snapshot_owner_changed;
    DROP TABLE session_snapshots;
    DROP INDEX execution_events_owner_session;
    DROP TABLE application_events; PRAGMA user_version=12;
    CREATE TABLE session_snapshots(placeholder INTEGER);
  `);
  assert.throws(() => migrateSessionSnapshots(f.db), /session_snapshots|column/i);
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 12);
  assert.equal(f.db.sql.prepare("SELECT name FROM sqlite_master WHERE name='execution_events_owner_session'").get(), undefined);
  assert.deepEqual(f.identities(), original);
  f.db.sql.exec("DROP TABLE session_snapshots");
  migrateSessionSnapshots(f.db);
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 13);
  f.reopen();
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 16);
  assert.equal(f.db.sql.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  assert.deepEqual(f.db.sql.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(f.identities(), original);
  assert.equal(f.view.compact(f.owner).state, "complete");
});

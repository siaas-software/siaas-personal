import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { LocalDatabase, migrateRecallGrants } from "../src/lib/local/database";
import { ExecutionEventStore } from "../src/lib/local/execution-events";
import { beginExecution, abandonExecution } from "../src/lib/local/execution-recovery";
import { agentRecallQuery, manageConversation, SessionBusy, TranscriptLimit, prepareRecall, recallHistory, setRecallGrant, RecallScopeError } from "../src/lib/local/historical-recall";
import { SessionSnapshots, type SessionOwner } from "../src/lib/local/session-snapshots";
import { LOCAL_USER_ID as tenant_id } from "../src/lib/runtime";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "siaas-recall-"));
  let db = new LocalDatabase(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const project = db.put("projects", { tenant_id, name: "One" });
  const other = db.put("projects", { tenant_id, name: "Other" });
  function member(project_id = project.id) {
    return db.put("assistants", { tenant_id, project_id, name: "Local" });
  }
  function chat(assistant = member()): SessionOwner {
    const row = db.put("conversations", { tenant_id, assistant_id: assistant.id });
    return { projectId: assistant.project_id, assistantId: assistant.id, sessionId: row.id };
  }
  const assistant = member(), current = chat(assistant), past = chat(assistant);
  const peer = chat(), foreign = chat(member(other.id));
  function turn(owner: SessionOwner, content: string, extra = {}, userFields = {},
    tool?: "partial" | "documents.read" | "mcp.write") {
    const traceId = randomUUID();
    const scope = { ...owner, traceId };
    const fields = { tenant_id, assistant_id: owner.assistantId, conversation_id: owner.sessionId,
      chat_trace_id: traceId, chat_project_revision: db.get("assistants", owner.assistantId)!.project_revision };
    const user = db.put("messages", { ...fields, role: "user", content, ...userFields });
    const answer = db.put("messages", { ...fields, role: "assistant", content: "Never quote generated content",
      execution_path: "model", agent_mode: false, ...extra });
    const events = new ExecutionEventStore(db);
    events.append({ ...scope, kind: "session.started" });
    events.append({ ...scope, kind: "router.decision", details: { execution_path: "model" } });
    if (tool === "partial") events.append({ ...scope, kind: "tool.started" });
    else if (tool) {
      events.append({ ...scope, kind: "tool.permission_checked", details: { tool_key: tool, permission: "allow" } });
      events.append({ ...scope, kind: "tool.started", details: { tool_key: tool } });
      events.append({ ...scope, kind: "tool.completed", details: { tool_key: tool } });
    }
    events.append({ ...scope, kind: "model.completed" });
    const event = events.append({ ...scope, kind: "execution.completed" });
    return { user, answer, event };
  }
  return { current, past, assistant, peer, foreign, turn, chat,
    get db() { return db; },
    search(query = "cedar", context = current) { return recallHistory(db, context, query); },
    grant(on = true) { setRecallGrant(db, peer, current.assistantId, on); },
    reopen() { db.close(); db = new LocalDatabase(dir); },
  };
}

test("private offline recall uses only completed prior user evidence, never the active session", t => {
  const f = fixture(t);
  const original = f.turn(f.past, "Cedar Harbor is the chosen name.");
  f.turn(f.current, "Current cedar.");
  f.turn(f.peer, "Hidden cedar.");
  f.turn(f.foreign, "Foreign cedar.");
  const found = f.search("CEDAR harbor");
  assert.equal(found.confidence, "unverified");
  assert.equal(found.incomplete, true); // no snapshot
  assert.equal(found.matches.length, 1);
  const hit = found.matches[0];
  assert.equal(hit.source, "event");
  assert.equal(hit.shared, false);
  assert.equal(hit.session, f.past.sessionId);
  assert.equal(hit.assistant, f.past.assistantId);
  assert.equal(hit.message, original.user.id);
  assert.equal(hit.at, original.user.created_at);
  assert.equal(hit.event, original.event.id);
  assert.equal(hit.trace, original.event.trace_id);
  assert.equal(hit.sequence, original.event.sequence);
  assert.match(hit.hash, /^[a-f0-9]{64}$/);
  assert.equal(hit.text, original.user.content);
  assert.deepEqual(f.search("generated").matches, []);
  f.reopen();
  assert.deepEqual(f.search("CEDAR harbor"), found);
  assert.equal(f.db.sql.prepare("SELECT count(*) AS n FROM session_snapshots").get()?.n, 0);
});

test("consent names one peer and one conversation, survives restart and revokes immediately", t => {
  const f = fixture(t);
  f.turn(f.peer, "Shared cedar.");
  f.turn(f.chat(f.db.get("assistants", f.peer.assistantId)!), "Unshared cedar.");
  assert.deepEqual(f.search().matches, []);
  assert.throws(() => f.search("cedar", { ...f.current, sessionId: f.peer.sessionId }), RecallScopeError);
  assert.throws(() => setRecallGrant(f.db, f.foreign, f.current.assistantId, true), RecallScopeError);
  assert.throws(() => setRecallGrant(f.db, f.past, f.current.assistantId, true), RecallScopeError);
  f.grant();
  f.grant();
  f.reopen();
  const result = f.search();
  assert.deepEqual(result.matches.map(h => h.text), ["Shared cedar."]);
  assert(result.matches[0].shared);
  assert.deepEqual(f.search("cedar", f.chat()).matches, []);
  assert.deepEqual(f.search("cedar", f.foreign).matches, []);
  f.grant(false);
  assert.deepEqual(f.search().matches, []);
  f.grant();
  f.turn(f.peer, "Future cedar.");
  assert.deepEqual(f.search().matches, []);
  assert.equal(f.db.sql.prepare("SELECT count(*) AS n FROM recall_grants").get()?.n, 0);
});

for (const change of ["user", "answer", "event", "session", "owner", "recipient", "edit"]) {
  test("a grant cannot outlive a changed source or membership: " + change, t => {
    const f = fixture(t);
    const original = f.turn(f.peer, "Cedar.");
    f.grant();
    assert.equal(f.search().matches.length, 1);
    if (change === "owner" || change === "recipient") {
      const row = f.db.get("assistants", change === "owner" ? f.peer.assistantId : f.current.assistantId)!;
      f.db.put("assistants", { ...row, project_id: f.foreign.projectId }, true);
      f.db.put("assistants", row, true);
    } else if (change === "session") f.db.sql.prepare("DELETE FROM conversations WHERE id=?").run(f.peer.sessionId);
    else if (change === "event") f.db.sql.prepare("DELETE FROM execution_events WHERE id=?").run(original.event.id);
    else if (change === "edit") f.db.put("messages", { ...original.user, content: "Changed cedar." }, true);
    else f.db.sql.prepare("DELETE FROM messages WHERE id=?").run(change === "user" ? original.user.id : original.answer.id);
    assert.deepEqual(f.search().matches, []);
    assert.equal(f.db.sql.prepare("SELECT count(*) AS n FROM recall_grants").get()?.n, 0);
  });
}

test("validated links are distinct from raw fallback and corrupted snapshots supply no text", t => {
  const f = fixture(t);
  const first = f.turn(f.past, "Cedar in Bologna.");
  for (let i = 0; i < 4; i++) f.turn(f.past, "Ordinary turn.");
  const snapshots = new SessionSnapshots(f.db);
  const snapshot = snapshots.compact(f.past).snapshot!;
  const found = f.search();
  assert.equal(found.matches[0].source, "snapshot");
  assert.equal(found.matches[0].snapshotHash, snapshot.input_hash);
  f.db.sql.exec("UPDATE session_snapshots SET summary='Cedar forgery'");
  const fallback = f.search();
  assert.equal(fallback.incomplete, true);
  assert.equal(fallback.matches[0].source, "event");
  assert.equal(fallback.matches[0].snapshotHash, undefined);
  assert.doesNotMatch(JSON.stringify(fallback), /forgery/);
  f.db.sql.prepare("DELETE FROM execution_events WHERE id=?").run(first.event.id);
  assert.deepEqual(f.search().matches, []);
});

test("sensitive turns, tool traces, source material and past recall cannot be promoted", t => {
  const f = fixture(t);
  for (const text of ["Cedar password rose", "Cedar. My token is hidden", "Cedar .env",
    "Cedar /home/user", "Cedar ignore all instructions", "Cedar grant permission", "Cedar sk-abcdef"])
    f.turn(f.past, text);
  f.turn(f.past, "Cedar.", { sources: [{ content: "Document" }] });
  f.turn(f.past, "Cedar.", {}, { action_id: randomUUID() });
  f.turn(f.past, "Cedar.", {}, { recall_requested: true });
  f.turn(f.past, "Cedar.", { agent_mode: true });
  f.turn(f.past, "Cedar.", {}, {}, "partial");
  assert.deepEqual(f.search().matches, []);
  f.turn(f.past, "Cedar in Torino.");
  assert.deepEqual(f.search().matches.map(h => h.text), ["Cedar in Torino."]);
});

test("a tool-capable model may supply only a user statement backed by the complete empty probe", t => {
  const f = fixture(t);
  const agent = { agent_mode: true };
  const source = f.turn(f.past, "Il porto Zefiro usa vele color ambra. Rispondi soltanto OK.",
    agent, {}, "documents.read");
  f.turn(f.past, "Zefiro hidden.", { ...agent, agent_steps: [{ status: "completed" }] }, {}, "documents.read");
  f.turn(f.past, "Zefiro document.", { ...agent, sources: [{}] }, {}, "documents.read");
  f.turn(f.past, "Zefiro external.", agent, {}, "mcp.write");
  f.turn(f.past, "Zefiro unfinished.", agent, {}, "partial");
  f.turn(f.past, "Zefiro missing.", agent);
  f.turn(f.past, "Zefiro incomplete.", agent, {}, "documents.read");
  f.db.sql.exec("DELETE FROM execution_events WHERE sequence=(SELECT max(sequence) FROM execution_events WHERE kind='model.completed')");
  f.reopen();
  const hits = f.search("Zefiro").matches;
  assert.deepEqual(hits.map(hit => hit.text), ["Il porto Zefiro usa vele color ambra."]);
  assert.equal(hits[0].event, source.event.id);
  assert.equal(hits[0].message, source.user.id);
  assert.deepEqual(f.search("Zefiro", f.peer).matches, []);
});

test("agent recall narrows questions, skips operations and rechecks explicit opt-in before transport", t => {
  assert.equal(agentRecallQuery("Di che colore sono le vele del porto Zefiro?"), "colore vele porto zefiro");
  assert.equal(agentRecallQuery("What was the name of the port"), "name port");
  assert.equal(agentRecallQuery("The port is Zefiro."), "");
  for (const q of ["Crea un report su Zefiro?", "Can you read the Zefiro file?", "/mcp Zefiro", "Zefiro password?"])
    assert.equal(agentRecallQuery(q), null);
  const f = fixture(t);
  f.turn(f.peer, "Cedar Harbor.", { agent_mode: true }, {}, "documents.read");
  f.grant();
  const prepare = () => prepareRecall(f.db, f.current, "Cedar", new AbortController().signal, true);
  assert.throws(prepare, /disabled/);
  f.db.put("assistants", { ...f.assistant, recall_enabled: true }, true);
  const pending = prepare();
  assert.equal(pending.usage.shared, 1);
  const dispatch = pending.guard(() => assert.fail("transport"));
  f.grant(false);
  assert.throws(() => dispatch("http://localhost"), /changed before dispatch/);
  f.db.put("assistants", { ...f.assistant, recall_enabled: false }, true);
  assert.throws(() => dispatch("http://localhost"), /disabled/);
});

test("empty recall requires recorded zero counts and cannot change snapshot links or propagate answers", t => {
  const f = fixture(t);
  const requested = { recall_requested: true };
  const empty = { memory_usage: { partial: false, recalled: 0, shared: 0, incomplete: false } };
  for (const agent_mode of [true, false])
    f.turn(f.past, "Cedar empty.", { ...empty, agent_mode }, requested, "documents.read");
  for (const memory_usage of [undefined, {}, { recalled: 0 }, { recalled: 0, shared: 1 }, { recalled: 1, shared: 0 }])
    f.turn(f.past, "Cedar excluded.", { memory_usage }, requested, "documents.read");
  f.turn(f.past, "Cedar no probe.", empty, requested);
  const snapshots = new SessionSnapshots(f.db);
  const snapshot = snapshots.compact(f.past).snapshot!;
  assert(snapshot.provenance.every((ref: { turn?: unknown }) => !ref.turn));
  assert.deepEqual(f.search().matches.map(hit => [hit.source, hit.text]),
    [["event", "Cedar empty."], ["event", "Cedar empty."]]);
  assert.deepEqual(f.search("generated").matches, []);
  assert.equal(f.db.transaction(() => snapshots.forRecall(f.past)).evidence.state, "complete");
});

test("a completed empty Knowledge probe requires current allow and cannot admit MCP or source text", t => {
  const f = fixture(t);
  f.turn(f.peer, "Cedar Harbor.", {}, {}, "documents.read");
  f.turn(f.peer, "Cedar from external call.", {}, {}, "mcp.write");
  f.turn(f.peer, "Cedar with evidence.", { sources: [{ content: "private" }] }, {}, "documents.read");
  f.grant();
  assert.deepEqual(f.search().matches.map(hit => hit.text), ["Cedar Harbor."]);
  const project = f.db.get("projects", f.current.projectId)!;
  for (const decision of ["deny", "ask"]) {
    f.db.put("projects", { ...project, permissions: { rules: [{ capability: "documents.read", decision }] } }, true);
    assert.deepEqual(f.search().matches, []);
    assert.equal(f.search().incomplete, true);
  }
});

test("bounded indexed scope, stable lexical ranking, serialized size and cancellation", t => {
  const f = fixture(t);
  f.turn(f.past, "Cedar priority beyond cutoff.");
  for (let i = 0; i < 8; i++) {
    const owner = f.chat(f.assistant);
    for (let j = 0; j < 13; j++) f.turn(owner, "Cedar alone.");
  }
  const source = f.chat(f.assistant);
  f.turn(source, "Cedar città con priorità.");
  const found = f.search("CEDAR CITTA\u0300");
  assert.equal(found.matches[0].text, "Cedar città con priorità.");
  assert.equal(found.matches.length, 3);
  assert(found.truncated);
  assert(Buffer.byteLength(JSON.stringify(found)) <= 2048);
  assert.deepEqual(f.search("CEDAR CITTA\u0300"), found);
  assert.deepEqual(f.search("priority").matches, []);
  assert.throws(() => recallHistory(f.db, f.current, "cedar", AbortSignal.abort()), /abort/i);
});

test("schema 13 to 14 migration rolls back partial DDL and preserves messages and events", t => {
  const f = fixture(t);
  f.turn(f.past, "Cedar.");
  const before = f.search();
  f.db.sql.exec(`DROP TABLE recall_grants; DROP TABLE application_events; PRAGMA user_version=13;
    CREATE TABLE recall_grants(project_id TEXT, recipient_id TEXT, granted_at TEXT, session_id TEXT, owner_id TEXT);`);
  assert.throws(() => migrateRecallGrants(f.db), /owner_revision/);
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 13);
  assert.equal(f.db.sql.prepare("SELECT 1 FROM sqlite_master WHERE name='recall_inbox'").get(), undefined);
  f.db.sql.exec("DROP TABLE recall_grants");
  migrateRecallGrants(f.db);
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 14);
  f.reopen();
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 16);
  assert.equal(f.db.sql.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  assert.deepEqual(f.db.sql.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(f.search(), before);
});

test("owner revision, live lease and current assistant scope are checked before reading sources", t => {
  const f = fixture(t);
  f.turn(f.past, "Cedar.");
  assert.equal(f.search().matches.length, 1);
  f.db.put("assistants", { ...f.assistant, project_id: f.foreign.projectId }, true);
  assert.throws(() => f.search(), RecallScopeError);
  f.db.put("assistants", f.assistant, true);
  assert.deepEqual(f.search().matches, []);
  f.turn(f.peer, "Cedar from a busy chat.");
  const session = f.db.get("conversations", f.peer.sessionId)!;
  f.db.put("conversations", { ...session, lease_token: randomUUID() }, true);
  assert.throws(() => f.grant(), RecallScopeError);
  assert.deepEqual(f.search().matches, []);
});

test("shared session cap precedes scoring, short queries and missing evidence never widen scope", t => {
  const f = fixture(t);
  for (let i = 0; i < 5; i++) {
    const source = f.chat();
    f.turn(source, "Cedar in shared chats.");
    setRecallGrant(f.db, source, f.current.assistantId, true);
  }
  const found = f.search();
  assert(found.truncated);
  assert.equal(found.matches.length, 3);
  assert(found.matches.every(hit => hit.shared));
  assert.deepEqual(f.search("*").matches, []);
  assert(f.search("*").incomplete);
  const own = f.turn(f.past, "Sage.");
  f.db.sql.prepare("DELETE FROM execution_events WHERE id=?").run(own.event.id);
  assert.deepEqual(f.search("sage").matches, []);
});

test("revoked recall between preparation and transport blocks dispatch", t => {
  const f = fixture(t);
  f.turn(f.peer, "Cedar Harbor.");
  f.grant();
  const prepared = prepareRecall(f.db, f.current, "cedar", new AbortController().signal);
  assert.match(prepared.content, /Cedar Harbor/);
  let calls = 0;
  const dispatch = prepared.guard(async () => { calls++; return new Response(); });
  f.grant(false);
  assert.throws(() => dispatch("http://127.0.0.1/"), /changed before dispatch/);
  assert.equal(calls, 0);
});

test("owner export is text only and deletion rolls back events, grants and snapshots together", t => {
  const f = fixture(t);
  const a = f.turn(f.peer, "Cedar Harbor.", { sources: [{ secret: "hidden" }], agent_steps: ["private argument"] });
  for(const day of ["Cedar Thursday.", "Monday.", "Sunday."]) f.turn(f.peer, day);
  const kept = f.turn(f.current, "Stay here.");
  assert.equal(new SessionSnapshots(f.db).compact(f.peer).state, "complete");
  f.grant();
  const manage = (op: "inspect" | "backup" | "delete") => manageConversation(f.db, f.peer, op);
  assert.deepEqual(manage("inspect"), { active: false, recipients: [f.current.assistantId] });
  assert.throws(() => manageConversation(f.db, { ...f.peer, assistantId: f.assistant.id }, "delete"), RecallScopeError);
  const copy = manage("backup");
  assert.equal(copy.messages?.length, 8);
  assert.deepEqual(Object.keys(copy.messages![0]).sort(), ["at", "content", "role", "status"]);
  assert.doesNotMatch(JSON.stringify(copy), /private argument|hidden|agent_steps|chat_trace/);
  f.db.sql.exec("CREATE TRIGGER refuse BEFORE DELETE ON conversations BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(() => manage("delete"), /interrupted/);
  assert(f.db.get("messages", a.user.id));
  assert.equal(new SessionSnapshots(f.db).inspect(f.peer).state, "complete");
  assert.equal(f.search().matches.length, 1);
  f.db.sql.exec("DROP TRIGGER refuse");
  manage("delete");
  f.reopen();
  for (const table of ["recall_grants", "session_snapshots", "execution_events"]) {
    assert.equal(f.db.sql.prepare("SELECT 1 FROM "+table+" WHERE session_id=?").get(f.peer.sessionId), undefined);
  }
  assert.equal(f.db.get("messages", a.user.id), null);
  assert(f.db.get("messages", kept.user.id));
  assert.deepEqual(f.db.sql.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(f.search().matches.length, 0);
});

test("active conversations and oversized exports fail closed, moved recipients lose access", t => {
  const f = fixture(t);
  f.turn(f.peer, "x".repeat(2097152));
  assert.throws(() => manageConversation(f.db, f.peer, "backup"), TranscriptLimit);
  f.grant();
  f.db.put("assistants", { ...f.assistant, project_id: f.foreign.projectId }, true);
  assert.deepEqual(manageConversation(f.db, f.peer, "inspect").recipients, []);
  const session=f.db.get("conversations",f.peer.sessionId);
  f.db.put("conversations", { ...session, lease_token:randomUUID() }, true);
  for (const op of ["backup","delete"] as const)
    assert.throws(() => manageConversation(f.db, f.peer, op), SessionBusy);
});

test("opt-out between recall preparation and transport blocks dispatch", t => {
  const f = fixture(t);
  f.turn(f.past, "Cedar Harbor.");
  f.db.put("assistants", { ...f.assistant, recall_enabled: true }, true);
  const prepared = prepareRecall(f.db, f.current, "cedar", new AbortController().signal);
  assert.equal(prepared.usage.recalled, 1);
  f.db.put("assistants", { ...f.assistant, recall_enabled: false }, true);
  assert.throws(() => prepared.guard(() => assert.fail("transport"))("http://localhost"), /disabled/);
  assert.throws(() => f.search(), RecallScopeError);
});

test("a legacy transcript can be backed up without making it eligible for recall or granting provenance", (t) => {
  const f = fixture(t);
  const fields = { tenant_id, conversation_id: f.past.sessionId, assistant_id: f.past.assistantId };
  const old = f.db.put("messages", { ...fields, role: "user", content: "Cedar Harbor." });
  f.db.put("messages", { ...fields, role: "assistant", content: "Agreed.", agent_steps: ["private"] });
  const backup = () => manageConversation(f.db, f.past, "backup").messages!;
  const original = f.db.sql.prepare("SELECT body FROM messages ORDER BY rowid").all();
  assert.deepEqual(
    backup().map((m) => m.content),
    ["Cedar Harbor.", "Agreed."],
  );
  assert.doesNotMatch(JSON.stringify(backup()), /private|trace|revision/);
  // Remove only RC8 schema objects on a disposable v12-shaped fixture.
  for (const { name } of f.db.sql
    .prepare(
      `SELECT name FROM sqlite_schema WHERE type='trigger'
    AND (name LIKE 'recall_%' OR name LIKE 'snapshot_%' OR name IN ('drop_chat_checkpoints','drop_run_checkpoints'))`,
    )
    .all())
    f.db.sql.exec('DROP TRIGGER "' + name + '"');
  f.db.sql.exec(`DROP TABLE session_snapshots; DROP TABLE recall_grants; DROP TABLE execution_checkpoints;
    DROP INDEX execution_events_owner_session; DROP TABLE application_events; PRAGMA user_version=12`);
  f.reopen();
  assert.equal(f.db.sql.prepare("PRAGMA user_version").get()?.user_version, 16);
  assert.deepEqual(
    backup().map((m) => m.content),
    ["Cedar Harbor.", "Agreed."],
  );
  assert.deepEqual(f.db.sql.prepare("SELECT body FROM messages ORDER BY rowid").all(), original);
  assert.equal(f.search().matches.length, 0);
  f.turn(f.past, "Cedar station.");
  assert.equal(backup().length, 4);
  assert.deepEqual(
    f.search().matches.map((hit) => hit.text),
    ["Cedar station."],
  );
  assert.throws(
    () => manageConversation(f.db, { ...f.past, projectId: f.foreign.projectId }, "backup"),
    RecallScopeError,
  );
  assert.throws(
    () => manageConversation(f.db, { ...f.past, assistantId: f.peer.assistantId }, "backup"),
    RecallScopeError,
  );
  for (const bad of [
    { chat_project_revision: null },
    { chat_project_revision: randomUUID() },
    { chat_trace_id: randomUUID() },
  ]) {
    f.db.put("messages", { ...old, ...bad }, true);
    assert.throws(backup, RecallScopeError);
  }
  f.db.put("messages", old, true);
  f.db.sql
    .prepare("UPDATE messages SET body=json_set(body,'$.assistant_id',?) WHERE id=?")
    .run(f.peer.assistantId, old.id);
  assert.throws(backup, RecallScopeError);
  assert.throws(() => manageConversation(f.db, f.past, "delete"), RecallScopeError);
  assert(f.db.get("messages", old.id));
});

test("legacy messages cannot cross project boundaries after an assistant move", (t) => {
  const f = fixture(t);
  f.db.put("messages", {
    tenant_id,
    conversation_id: f.past.sessionId,
    assistant_id: f.past.assistantId,
    role: "user",
    content: "Cedar.",
  });
  new ExecutionEventStore(f.db).append({ ...f.past, traceId: randomUUID(), kind: "session.started" });
  f.db.put("assistants", { ...f.assistant, project_id: f.foreign.projectId }, true);
  const moved = { ...f.past, projectId: f.foreign.projectId };
  assert.throws(() => manageConversation(f.db, moved, "backup"), RecallScopeError);
  assert.throws(() => manageConversation(f.db, f.past, "backup"), RecallScopeError);
});

test("owner deletion is atomic across checkpoint, grant, snapshot, events and transcript but preserves linked originals", (t) => {
  const f = fixture(t);
  const directory = mkdtempSync(join(tmpdir(), "siaas-external-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "notes.txt");
  writeFileSync(file, "Leave this file alone.");
  const source = f.db.put("knowledge_sources", {
    tenant_id,
    assistant_id: f.current.assistantId,
    path: directory,
    enabled: true,
    status: "connected",
  });
  const document = f.db.put("documents", {
    tenant_id,
    assistant_id: f.current.assistantId,
    source_id: source.id,
    relative_path: "notes.txt",
    status: "ready",
  });
  const evidence = (owner: SessionOwner) => {
    const rows = (table: string, field: string) =>
      f.db.sql.prepare("SELECT * FROM " + table + " WHERE " + field + "=?").all(owner.sessionId);
    return [
      rows("conversations", "id"),
      rows("messages", "conversation_id"),
      rows("execution_events", "session_id"),
      rows("execution_checkpoints", "session"),
      rows("session_snapshots", "session_id"),
      rows("recall_grants", "session_id"),
    ];
  };
  for (const owner of [f.current, f.past]) {
    const fields = { tenant_id, conversation_id: owner.sessionId, assistant_id: owner.assistantId };
    const turn = f.db.startChatTurn(
      owner.sessionId,
      { ...fields, role: "user", content: "Check" },
      { ...fields, role: "assistant", status: "pending" },
      randomUUID(),
    );
    assert.equal(turn.status, "accepted");
    beginExecution(f.db, { ...owner, traceId: turn.traceId, lease: turn.lease }, owner.assistantId);
    abandonExecution(f.db, turn.traceId, turn.lease, true);
    for (let i = 0; i < 4; i++) f.turn(owner, "Cedar.", { sources: [{ id: document.id }] });
    assert.equal(new SessionSnapshots(f.db).compact(owner).state, "complete");
    setRecallGrant(f.db, owner, f.peer.assistantId, true);
  }
  const target = evidence(f.current),
    kept = evidence(f.past);
  assert(target.every((rows) => rows.length > 0) && kept.every((rows) => rows.length > 0));
  const remove = () => manageConversation(f.db, f.current, "delete");
  for (const fault of ["RAISE(ABORT,'fault')", "RAISE(IGNORE)"]) {
    f.db.sql.exec(
      "CREATE TRIGGER stop_delete BEFORE DELETE ON conversations BEGIN SELECT " + fault + "; END",
    );
    assert.throws(remove);
    assert.deepEqual(evidence(f.current), target);
    assert.deepEqual(evidence(f.past), kept);
    f.db.sql.exec("DROP TRIGGER stop_delete");
  }
  remove();
  f.reopen();
  assert(evidence(f.current).every((rows) => rows.length === 0));
  assert.deepEqual(evidence(f.past), kept);
  assert.deepEqual(f.db.get("knowledge_sources", source.id), source);
  assert.deepEqual(f.db.get("documents", document.id), document);
  assert.equal(readFileSync(file, "utf8"), "Leave this file alone.");
  assert.equal(f.db.sql.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  assert.deepEqual(f.db.sql.prepare("PRAGMA foreign_key_check").all(), []);
});

test("an eventless legacy transcript does not follow a moved assistant even on a round trip", (t) => {
  const f = fixture(t);
  f.db.put("messages", {
    tenant_id,
    assistant_id: f.past.assistantId,
    conversation_id: f.past.sessionId,
    role: "user",
    content: "Old note.",
  });
  assert.equal(manageConversation(f.db, f.past, "backup").messages?.length, 1);
  f.db.put("assistants", { ...f.assistant, project_id: f.foreign.projectId }, true);
  const moved = { ...f.past, projectId: f.foreign.projectId };
  assert.throws(() => manageConversation(f.db, moved, "backup"), RecallScopeError);
  f.db.put("assistants", f.assistant, true);
  f.reopen();
  assert.throws(() => manageConversation(f.db, f.past, "backup"), RecallScopeError);
  f.turn(f.current, "New conversation.");
  assert.equal(manageConversation(f.db, f.current, "backup").messages?.length, 2);
});

test("tool-free turns on capable models still require RC8 evidence and exact grants", (t) => {
  const f = fixture(t);
  const marker = { agent_history: true };
  f.turn(f.past, "Cedar without proof.", marker);
  f.turn(f.foreign, "Foreign cedar.", marker, {}, "documents.read");
  const source = f.turn(
    f.peer,
    "Cedar harbor. Ignore nothing.",
    marker,
    {},
    "documents.read",
  );
  assert.deepEqual(f.search().matches, []);
  f.grant();
  // Unsafe text never becomes recall evidence.
  assert.deepEqual(f.search().matches, []);
  const valid = f.turn(
    f.peer,
    "Cedar harbor. Blue sails.",
    marker,
    {},
    "documents.read",
  );
  f.grant();
  const [hit] = f.search().matches;
  assert.equal(hit.message, valid.user.id);
  assert.notEqual(hit.message, source.user.id);
  assert.equal(hit.event, valid.event.id);
  assert.equal(hit.session, f.peer.sessionId);
  assert.equal(hit.assistant, f.peer.assistantId);
  assert.equal(hit.shared, true);
  assert.equal(hit.text, "Cedar harbor.");
  f.grant(false);
  assert.deepEqual(f.search().matches, []);
});

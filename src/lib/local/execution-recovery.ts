import { createHash } from "node:crypto";
import { parseProjectOrchestration } from "../project-orchestration";
import { SessionSnapshots } from "./session-snapshots";
import { LOCAL_USER_ID } from "../runtime";
import type { LocalDatabase } from "./database";
import { ExecutionEventStore, type ExecutionEventRecord } from "./execution-events";
import type { NativeOperation, ToolTrace } from "./native-permissions";

type State = "reserved" | "running" | "completed" | "cancelled" | "failed" | "interrupted";
type Terminal = Exclude<State, "reserved" | "running">;
type Safety = "read-only" | "idempotent" | "requires-inspection" | "non-replayable";
export const replaySafety = {
  list_sources: "read-only",
  search_documents: "read-only",
  read_document: "read-only",
  retrieve_sources: "read-only",
  inspect_datasets: "read-only",
  plan_dataset_query: "read-only",
  query_datasets: "read-only",
  calculate_dataset: "read-only",
  create_report: "requires-inspection",
  mcp_call: "non-replayable",
  reconcile: "idempotent",
} as const satisfies Record<NativeOperation | "reconcile", Safety>;

type Receipt = {
  trace: string;
  assistant: string;
  operation: NativeOperation;
  key: string;
  started: string;
  finished?: string;
  fingerprint?: string;
  status: "running" | "completed" | "failed" | "cancelled" | "uncertain" | "interrupted";
};
type Step = { trace: string; assistant: string; revision: string; start: string; end?: string; state: State };
type Checkpoint = {
  version: 1;
  revision: number;
  project: string;
  session: string;
  trace: string;
  pid: number;
  fence: string;
  until: string;
  state: State;
  updated: string;
  owner?: string;
  membership?: string;
  reply?: string;
  request?: string;
  damaged?: boolean;
  authorization: number;
  start?: string;
  end?: string;
  children: Step[];
  tools: Receipt[];
};

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const open = (c: Checkpoint) => c.state === "running" || c.state === "reserved";
const unsafe = (r: Receipt) => replaySafety[r.operation] !== "read-only";
export const authorizationRevision = (db: LocalDatabase, project: string) =>
  Number(
    db.sql.prepare("SELECT revision FROM approval_revisions WHERE project_id=?").get(project)?.revision ?? 0,
  );
const terminal = (state: Terminal) =>
  state === "completed"
    ? "execution.completed"
    : state === "cancelled"
      ? "execution.cancelled"
      : "execution.failed";

export function migrateExecutionCheckpoints(db: LocalDatabase) {
  if (db.sql.prepare("PRAGMA user_version").get()?.user_version !== 14)
    throw new Error("Unexpected execution schema version.");
  db.transaction(() => {
    db.sql.exec(`
      CREATE TABLE IF NOT EXISTS execution_checkpoints (
        trace TEXT PRIMARY KEY, session TEXT NOT NULL,
        project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        owner TEXT REFERENCES assistants(id) ON DELETE CASCADE,
        request_id TEXT UNIQUE, active INTEGER NOT NULL CHECK(active IN (0,1)),
        revision INTEGER NOT NULL, payload TEXT NOT NULL CHECK(length(CAST(payload AS BLOB))<=98304),
        checksum TEXT NOT NULL CHECK(length(checksum)=64)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS execution_lease ON execution_checkpoints(session) WHERE active=1;
      CREATE INDEX IF NOT EXISTS execution_open ON execution_checkpoints(active,project,session);
      CREATE INDEX IF NOT EXISTS execution_history ON execution_checkpoints(project,session,owner);
      CREATE TRIGGER IF NOT EXISTS drop_chat_checkpoints AFTER DELETE ON conversations
        BEGIN DELETE FROM execution_checkpoints WHERE session=OLD.id AND owner IS NOT NULL; END;
      CREATE TRIGGER IF NOT EXISTS drop_run_checkpoints AFTER DELETE ON project_runs
        BEGIN DELETE FROM execution_checkpoints WHERE session=OLD.id AND owner IS NULL; END;
    `);
    db.sql
      .prepare("SELECT trace,revision,payload,checksum,request_id FROM execution_checkpoints LIMIT 0")
      .all();
    if (db.sql.prepare("SELECT 1 FROM execution_checkpoints LIMIT 1").get())
      throw new Error("Cannot inherit execution checkpoints during migration.");
    db.sql.exec("PRAGMA user_version=15");
  });
}

function read(db: LocalDatabase, trace: string): Checkpoint | null {
  const row = db.sql.prepare("SELECT * FROM execution_checkpoints WHERE trace=?").get(trace);
  if (!row || typeof row.payload !== "string" || row.checksum !== digest(row.payload)) return null;
  let c: Checkpoint;
  try {
    c = JSON.parse(row.payload);
  } catch {
    return null;
  }
  if (
    !c ||
    !Array.isArray(c.tools) ||
    !Array.isArray(c.children) ||
    (c.request ?? null) !== row.request_id ||
    c.version !== 1 ||
    c.trace !== trace ||
    c.session !== row.session ||
    c.project !== row.project ||
    (c.owner ?? null) !== row.owner ||
    c.revision !== row.revision ||
    Number(open(c)) !== row.active ||
    c.tools.length > 192 ||
    c.children.length > 8
  )
    return null;
  return c;
}

function save(db: LocalDatabase, c: Checkpoint) {
  if (!db.sql.isTransaction) throw new Error("Missing execution transaction.");
  c.updated = new Date().toISOString();
  const prior = c.revision++;
  const payload = JSON.stringify(c);
  const result =
    prior === 0
      ? db.sql
          .prepare(
            `INSERT INTO execution_checkpoints
        (trace,session,project,owner,request_id,active,revision,payload,checksum) VALUES(?,?,?,?,?,1,?,?,?)`,
          )
          .run(
            c.trace,
            c.session,
            c.project,
            c.owner ?? null,
            c.request ?? null,
            c.revision,
            payload,
            digest(payload),
          )
      : db.sql
          .prepare(
            `UPDATE execution_checkpoints SET active=?,revision=?,payload=?,checksum=?
        WHERE trace=? AND revision=? AND active=1`,
          )
          .run(Number(open(c)), c.revision, payload, digest(payload), c.trace, prior);
  if (result.changes !== 1) throw new Error("Execution already settled.");
}

// Keep the unique SQLite index. Legacy rows contain the raw UUID and
// remain authoritative for their original project and direct owner.
function requestKey(project: string, owner: string | undefined, id: string) {
  return digest(JSON.stringify([project, owner ?? null, id]));
}

export function duplicateRequest(db: LocalDatabase, project: string, owner?: string, id?: string) {
  return !!id && !!db.sql.prepare(
    "SELECT 1 FROM execution_checkpoints WHERE request_id IN (?,?) AND project=? AND owner IS ?",
  ).get(requestKey(project, owner, id), id, project, owner ?? null);
}

export function reserveExecution(
  db: LocalDatabase,
  scope: ToolTrace,
  lease: string,
  until: string,
  request?: string,
  chat?: { assistant: string; reply: string },
) {
  const c: Checkpoint = {
    version: 1,
    revision: 0,
    project: scope.projectId,
    session: scope.sessionId,
    trace: scope.traceId,
    pid: process.pid,
    fence: digest(lease),
    until,
    updated: "",
    state: "reserved",
    request: request && requestKey(scope.projectId, chat?.assistant, request),
    authorization: authorizationRevision(db, scope.projectId),
    tools: [],
    children: [],
  };
  if (chat) {
    c.owner = chat.assistant;
    c.reply = chat.reply;
    c.membership = db.get("assistants", chat.assistant)?.project_revision;
  }
  save(db, c);
}

function member(db: LocalDatabase, c: Checkpoint, id: string, binding?: string) {
  const a = db.get("assistants", id);
  return (
    !!a &&
    a.tenant_id === LOCAL_USER_ID &&
    a.project_id === c.project &&
    typeof binding === "string" &&
    a.project_revision === binding
  );
}

function sessionRow(db: LocalDatabase, c: Checkpoint) {
  const row = db.get(c.owner ? "conversations" : "project_runs", c.session);
  if (
    !row ||
    row.tenant_id !== LOCAL_USER_ID ||
    row.id !== c.session ||
    db.get("projects", c.project)?.tenant_id !== LOCAL_USER_ID
  )
    return null;
  if (c.owner) return row.assistant_id === c.owner && member(db, c, c.owner, c.membership) ? row : null;
  return row.project_id === c.project ? row : null;
}

function ownsLease(c: Checkpoint, row: Record<string, unknown>) {
  return c.owner
    ? typeof row.lease_token === "string" && digest(row.lease_token) === c.fence
    : row.status === "running" && row.id === c.trace;
}

// A token is only carried on the internal trace. It is never in the event
// details, an approval view or a recovery response.
export function assertExecution(db: LocalDatabase, scope: ToolTrace, assistant?: string, settling = false) {
  const c = read(db, scope.parentTraceId ?? scope.traceId);
  const row = c && sessionRow(db, c);
  if (
    !c ||
    !row ||
    !scope.lease ||
    c.fence !== digest(scope.lease) ||
    c.pid !== process.pid ||
    c.project !== scope.projectId ||
    c.session !== scope.sessionId ||
    !open(c) ||
    !ownsLease(c, row) ||
    row.lease_until !== c.until ||
    !(Date.parse(c.until) > Date.now()) ||
    (!settling && row.cancel_requested)
  )
    throw new Error("Execution lease unavailable.");
  // Settling a failure must remain possible after cancellation or revocation.
  if (!settling && c.authorization !== authorizationRevision(db, c.project))
    throw new Error("Execution denied: authorization or membership changed. / Autorizzazione o appartenenza modificata.");
  if (scope.parentTraceId) {
    const step = c.children.find((item) => item.trace === scope.traceId);
    if (
      !step ||
      step.assistant !== assistant ||
      step.state !== "running" ||
      (!settling && !member(db, c, step.assistant, step.revision))
    )
      throw new Error("Delegation unavailable.");
  } else if (assistant && c.owner !== assistant) throw new Error("Wrong execution owner.");
  return c;
}

// The explicit project route delegates once to each selected assistant in order.
// The reservation revision fences changes to this list, even if later restored.
function selectedAssistants(db: LocalDatabase, c: Checkpoint) {
  const config = parseProjectOrchestration(db.get("projects", c.project)?.orchestration);
  if (!config.enabled || config.assistant_ids.length > config.max_steps)
    throw new Error("Delegation unavailable.");
  return config.assistant_ids;
}

export function beginExecution(db: LocalDatabase, scope: ToolTrace, assistant?: string) {
  const store = new ExecutionEventStore(db);
  const start = () => {
    const c = scope.parentTraceId
      ? assertExecution(db, { ...scope, traceId: scope.parentTraceId, parentTraceId: undefined })
      : assertExecution(db, scope, assistant);
    if (scope.parentTraceId) {
      const delegate = assistant && db.get("assistants", assistant);
      if (
        !assistant || !delegate || delegate.tenant_id !== LOCAL_USER_ID || delegate.project_id !== c.project ||
        c.owner ||
        selectedAssistants(db, c)[c.children.length] !== assistant ||
        scope.traceId === c.trace ||
        c.state !== "running" ||
        c.children.length >= 8 ||
        c.children.some((s) => s.trace === scope.traceId || s.state !== "completed")
      )
        throw new Error("Duplicate or incomplete delegation.");
      const event = store.append({ ...scope, assistantId: assistant, kind: "assistant.delegated" });
      c.children.push({
        trace: scope.traceId,
        assistant,
        start: event.id,
        state: "running",
        revision: delegate.project_revision,
      });
    } else {
      if (c.state !== "reserved") throw new Error("Duplicate execution.");
      c.start = store.append({ ...scope, assistantId: assistant, kind: "session.started" }).id;
      c.state = "running";
    }
    save(db, c);
  };
  return db.sql.isTransaction ? start() : db.transaction(start);
}

function closeChildren(db: LocalDatabase, c: Checkpoint, state: Terminal) {
  for (const step of c.children) {
    if (step.state !== "running") continue;
    step.state = state;
    closePending(c, step.trace);
    if (!c.damaged && member(db, c, step.assistant, step.revision))
      step.end = new ExecutionEventStore(db).append({
        projectId: c.project,
        sessionId: c.session,
        traceId: step.trace,
        assistantId: step.assistant,
        parentTraceId: c.trace,
        kind: terminal(state),
      }).id;
  }
}

function closePending(c: Checkpoint, trace: string) {
  for (const r of c.tools)
    if (r.trace === trace && r.status === "running") r.status = unsafe(r) ? "uncertain" : "interrupted";
}

export function finishExecution(
  db: LocalDatabase,
  scope: ToolTrace,
  assistant: string | undefined,
  state: Terminal,
  commit: () => void,
  duration?: number,
) {
  db.transaction(() => {
    const c = assertExecution(db, scope, assistant, state !== "completed");
    const step = c.children.find((s) => s.trace === scope.traceId);
    if (
      c.state !== "running" ||
      (state === "completed" &&
        (c.tools.some((r) => r.status === "running" || r.status === "uncertain") ||
          (!step && !c.owner && selectedAssistants(db, c).length !== c.children.length) ||
          (!step && c.children.some((s) => s.state !== "completed"))))
    )
      throw new Error("Incomplete execution.");
    if (!step) closeChildren(db, c, state);
    const event = new ExecutionEventStore(db).append({
      ...scope,
      assistantId: assistant && db.get("assistants", assistant)?.project_id === c.project ? assistant : null,
      kind: terminal(state),
      details: duration === undefined ? {} : { duration_ms: duration },
    });
    closePending(c, scope.traceId);
    const target = step ?? c;
    target.state = state;
    target.end = event.id;
    commit();
    const uncertain = c.tools.some(r=>r.status==="uncertain");
    if (!step && !c.owner && state !== "completed") {
      const run = db.get("project_runs",c.session);
      if (run) db.put("project_runs",{...run, recovery_state: state, uncertain}, true);
    }
    if (c.owner) {
      const row = sessionRow(db, c)!;
      const response = db.get("messages", c.reply!);
      if (
        response && state !== "completed" &&
        response.chat_trace_id === c.trace &&
        response.conversation_id === c.session &&
        response.assistant_id === c.owner
      )
        db.put("messages", { ...response, status: "error", error: response.error ?? "Execution interrupted.", recovery_state: state, uncertain }, true);
      db.put("conversations", { ...row, lease_token: null, lease_until: null }, true);
    }
    save(db, c);
  });
}

// Commit the intent before dispatch and the receipt with the outcome event.
// Never keep SQLite locked across a callback, approval, I/O or model call.
export function toolCheckpoint(
  db: LocalDatabase,
  scope: ToolTrace,
  assistant: string,
  operation: NativeOperation,
  identity: string,
  audit: () => ExecutionEventRecord,
  started?: string,
) {
  return db.transaction(() => {
    const c = assertExecution(db, scope, assistant, !!started);
    if (c.state !== "running") throw new Error("Inactive execution.");
    if (!started && c.tools.some(r => r.status === "uncertain" || (r.status === "running" && unsafe(r))))
      throw new Error("Outstanding side effect requires inspection.");
    const event = audit();
    if (!started) {
      if (c.tools.length >= 192) throw new Error("Execution receipt limit.");
      const fingerprint =
        replaySafety[operation] === "read-only"
          ? undefined
          : digest(
              JSON.stringify([scope.traceId, operation, JSON.parse(identity)], (_, value) =>
                value && typeof value === "object" && !Array.isArray(value)
                  ? Object.fromEntries(
                      Object.keys(value)
                        .sort()
                        .map((key) => [key, value[key]]),
                    )
                  : value,
              ),
            );
      if (fingerprint && c.tools.some((r) => r.fingerprint === fingerprint))
        throw new Error("Duplicate side effect refused.");
      c.tools.push({
        trace: scope.traceId,
        assistant,
        operation,
        started: event.id,
        status: "running",
        key: String(event.details.tool_key),
        fingerprint,
      });
    } else {
      const r = c.tools.find((item) => item.started === started && item.trace === scope.traceId);
      if (!r || r.status !== "running" || r.assistant !== assistant || r.operation !== operation)
        throw new Error("Unknown tool attempt.");
      r.finished = event.id;
      r.status =
        event.kind === "tool.completed"
          ? "completed"
          : unsafe(r)
            ? "uncertain"
            : event.kind === "tool.cancelled"
              ? "cancelled"
              : "failed";
    }
    save(db, c);
    return event.id;
  });
}

// A failed liveness probe other than ESRCH proves neither life nor death.
// Never use it to release a competing writer's lease.
function leaseState(c: Checkpoint, row: Record<string, unknown> | null) {
  if (!row || !ownsLease(c, row) || row.lease_until !== c.until || !(Date.parse(c.until) > Date.now()))
    return "stale";
  if (c.pid === process.pid) return "live";
  if (!Number.isSafeInteger(c.pid) || c.pid <= 0) return "unknown";
  try {
    process.kill(c.pid, 0);
    return "live";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH" ? "stale" : "unknown";
  }
}

function evidenceValid(db: LocalDatabase, c: Checkpoint) {
  // A missing receipt is not evidence that dispatch never happened. Reject
  // extra starts, outcomes and terminals as well as deleted or misbound IDs.
  const actual = db.sql.prepare(`SELECT id FROM execution_events WHERE project_id=? AND trace_id=? AND kind IN
    ('session.started','assistant.delegated','tool.started','tool.completed','tool.failed','tool.cancelled',
     'execution.completed','execution.failed','execution.cancelled') ORDER BY sequence LIMIT 388`);
  for (const step of [c, ...c.children]) {
    const expected = new Set(
      [
        step.start,
        step.end,
        ...c.tools.filter((r) => r.trace === step.trace).flatMap((r) => [r.started, r.finished]),
      ].filter(Boolean),
    );
    const rows = actual.all(c.project, step.trace);
    if (rows.length !== expected.size || rows.some((row) => !expected.has(String(row.id)))) return false;
  }
  const lookup = db.sql
    .prepare(`SELECT kind, json_extract(details,'$.tool_key') AS capability FROM execution_events
    WHERE id=? AND project_id=? AND session_id=? AND trace_id=? AND assistant_id IS ? AND parent_trace_id IS ?`);
  function verify(id: string, trace: string, assistant: string | undefined, kinds: string[], key?: string) {
    const row = lookup.get(
      id,
      c.project,
      c.session,
      trace,
      assistant ?? null,
      trace === c.trace ? null : c.trace,
    );
    return !!row && kinds.includes(String(row.kind)) && (!key || row.capability === key);
  }
  if (c.start && !verify(c.start, c.trace, c.owner, ["session.started"])) return false;
  if (c.end && !verify(c.end, c.trace, c.owner, [terminal(c.state as Terminal)])) return false;
  for (const step of c.children) {
    if (
      !verify(step.start, step.trace, step.assistant, ["assistant.delegated"]) ||
      (step.end && !verify(step.end, step.trace, step.assistant, [terminal(step.state as Terminal)]))
    )
      return false;
  }
  for (const r of c.tools) {
    if (!verify(r.started, r.trace, r.assistant, ["tool.started"], r.key)) return false;
    if (
      r.finished &&
      !verify(
        r.finished,
        r.trace,
        r.assistant,
        r.status === "completed" ? ["tool.completed"] : ["tool.failed", "tool.cancelled"],
        r.key,
      )
    )
      return false;
  }
  return true;
}

function interrupt(db: LocalDatabase, c: Checkpoint, cancelled: boolean) {
  const row = sessionRow(db, c);
  const state = cancelled || row?.cancel_requested ? "cancelled" : "interrupted";
  const store = new ExecutionEventStore(db);
  if (!evidenceValid(db, c)) c.damaged = true;
  closeChildren(db, c, state);
  c.state = state;
  closePending(c, c.trace);
  if (row && ownsLease(c, row)) {
    if (!c.damaged && c.start)
      c.end = store.append({
        projectId: c.project,
        sessionId: c.session,
        traceId: c.trace,
        assistantId: c.owner,
        kind: terminal(state),
      }).id;
    const uncertain = !!c.damaged || c.tools.some(r => r.status === "uncertain");
    const message = uncertain
        ? "Outcome uncertain. Inspect before repeating / Esito incerto. Verifica prima di ripetere."
        : state === "cancelled"
          ? "Execution cancelled / Esecuzione annullata."
          : "Execution interrupted / Esecuzione interrotta.";
    if (c.owner) {
      const response = db.get("messages", c.reply!);
      if (
        response?.status === "pending" &&
        response.chat_trace_id === c.trace &&
        response.assistant_id === c.owner &&
        response.conversation_id === c.session
      )
        db.put("messages", { ...response, status: "error", error: message, recovery_state: state, uncertain }, true);
      db.put("conversations", { ...row, lease_token: null, lease_until: null }, true);
    } else {
      db.put(
        "project_runs",
        {
          ...row,
          recovery_state: state, uncertain,
          status: "error",
          error: message,
          completed_at: new Date().toISOString(),
          lease_until: null,
          steps: row.steps.map((step: { status: string }) =>
            step.status === "running" ? { ...step, status: "error", error: message } : step,
          ),
        },
        true,
      );
    }
  }
  save(db, c);
}

// Reconcile local records only. An expired or provably dead writer cannot
// publish again. An unexpired competing process keeps its lease.
export function reconcileExecutions(
  db: LocalDatabase,
  filter: { project?: string; session?: string } = {},
  signal?: AbortSignal,
) {
  const run = () => {
    signal?.throwIfAborted();
    const rows = db.sql
      .prepare(
        `SELECT trace FROM execution_checkpoints WHERE active=1
      ${filter.project ? "AND project=?" : ""} ${filter.session ? "AND session=?" : ""} LIMIT 32`,
      )
      .all(...[filter.project, filter.session].filter((s): s is string => !!s));
    for (const item of rows) {
      const c = read(db, String(item.trace));
      if (!c) continue; // quarantine: never trust a damaged record to release another lease
      if (leaseState(c, sessionRow(db, c)) === "stale") interrupt(db, c, false);
      signal?.throwIfAborted();
    }
  };
  return db.sql.isTransaction ? run() : db.transaction(run);
}

// Failure before dispatch or while atomically finalizing the caller's row.
export function abandonExecution(db: LocalDatabase, trace: string, lease: string, cancelled: boolean) {
  db.transaction(() => {
    const c = read(db, trace);
    if (c && open(c) && c.fence === digest(lease) && c.pid === process.pid) interrupt(db, c, cancelled);
  });
}

export function inspectRecovery(
  db: LocalDatabase,
  project: string,
  session: string,
  assistant?: string,
  signal?: AbortSignal,
  reconcile = true,
) {
  return db.transaction(() => {
    const resource = db.get(assistant ? "conversations" : "project_runs", session);
    if (
      resource?.tenant_id !== LOCAL_USER_ID ||
      db.get("projects", project)?.tenant_id !== LOCAL_USER_ID ||
      (assistant
        ? resource.assistant_id !== assistant || db.get("assistants", assistant)?.project_id !== project
        : resource.project_id !== project)
    )
      return null;
    if (reconcile) reconcileExecutions(db, { project, session }, signal);
    const snapshot = assistant
      ? new SessionSnapshots(db).forRecall(
          {
            projectId: project,
            assistantId: assistant,
            sessionId: session,
          },
          signal,
        ).evidence.state
      : null;
    const rows = db.sql
      .prepare(
        `SELECT trace FROM execution_checkpoints
      WHERE session=? AND project=? AND owner IS ? ORDER BY rowid DESC LIMIT 17`,
      )
      .all(session, project, assistant ?? null);
    const executions = rows.slice(0, 16).map((item) => {
      signal?.throwIfAborted();
      const c = read(db, String(item.trace));
      const unavailable = {
        state: "uncertain",
        uncertain: true,
        verified: false,
        authorizationCurrent: false,
        recoverable: false,
        children: [],
        tools: [],
      };
      const row = c && sessionRow(db, c);
      if (
        !c ||
        c.damaged ||
        !row ||
        !c.children.every((s) => member(db, c, s.assistant, s.revision)) ||
        !evidenceValid(db, c)
      )
        return unavailable;
      const current = authorizationRevision(db, project) === c.authorization;
      // Project a stale open checkpoint without manufacturing a terminal
      // receipt. Only explicit reconciliation or startup may settle it.
      const lease = open(c) ? leaseState(c, row) : null;
      if (lease === "unknown") return unavailable;
      const stale = lease === "stale";
      const toolState = (r: Receipt) =>
        stale && r.status === "running" ? (unsafe(r) ? "uncertain" : "stale") : r.status;
      const uncertain = c.tools.some((r) => toolState(r) === "uncertain");
      const response = c.reply && db.get("messages", c.reply);
      // Recoverable means local transcript continuity only, never replay.
      const recoverable =
        (snapshot === "absent" || snapshot === "complete") &&
        c.state === "interrupted" &&
        current &&
        !uncertain &&
        !!response &&
        response.chat_trace_id === c.trace &&
        response.conversation_id === c.session &&
        response.assistant_id === c.owner &&
        c.tools.length === 0;
      return {
        version: c.version,
        revision: c.revision,
        trace: c.trace,
        session,
        updated: c.updated,
        state: stale ? "stale" : c.state,
        uncertain,
        verified: !stale,
        authorizationCurrent: current,
        recoverable,
        children: c.children.map((s) => ({
          trace: s.trace,
          parent: c.trace,
          assistant: s.assistant,
          state: stale && s.state === "running" ? "stale" : s.state,
        })),
        tools: c.tools.map((r) => ({
          trace: r.trace,
          operation: r.operation,
          safety: replaySafety[r.operation],
          status: toolState(r),
          started: r.started,
          finished: r.finished,
        })),
      };
    });
    return { snapshot, executions, truncated: rows.length > 16, replayAllowed: false };
  }, !reconcile);
}

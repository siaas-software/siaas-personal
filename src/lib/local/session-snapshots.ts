import { createHash } from "node:crypto";
import { buildSessionHistory, readSessionHistory, requireCompletedTurns, type ActiveChatTurn, type HistoryWindow } from "./session-history";
import type { LocalDatabase } from "./database";
import { ExecutionEventStore, type ExecutionEventRecord } from "./execution-events";

export type SessionOwner = { projectId: string; assistantId: string; sessionId: string };
type State = "complete" | "stale" | "failed" | "incomplete" | "absent";
const algorithm = "event-counts-v1";
const version = 1;
const recent = 6;
const windowSize = 64;
const minimum = 8;
const maxContextBytes = 4096;

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function counts(values: string[]) {
  const result: Record<string, number> = Object.create(null);
  for (const value of values) result[value] = (result[value] ?? 0) + 1;
  return result;
}

// The input is always the bounded, revalidated raw projection from SQLite.
// Chat links carry IDs and hashes only. Never persist excerpts or re-summarize derived text.
function derive(source: ExecutionEventRecord[], createdAt: string, window: HistoryWindow) {
  const first = source[0], last = source[source.length - 1];
  const summary = {
    count: source.length,
    from: first.created_at,
    to: last.created_at,
    events: counts(source.map(row => row.kind)),
    routes: counts(source.flatMap(row =>
      typeof row.details.execution_path === "string" ? [row.details.execution_path] : [])),
    tools: counts(source.flatMap(row =>
      typeof row.details.tool_key === "string" ? [row.details.tool_key] : [])),
  };
  const linked = new Set<string>();
  const provenance = source.map(row => {
    const pair = window.pairs.get(row.trace_id);
    const turn = row.kind === "execution.completed" && !row.parent_trace_id &&
      !linked.has(row.trace_id) && !pair?.recallOnly ? pair?.proof : undefined;
    if (turn) linked.add(row.trace_id);
    return {
      event: row.id, sequence: row.sequence, trace: row.trace_id, parent: row.parent_trace_id,
      ...(turn ? { turn } : {}),
    };
  });
  const record = {
    version: linked.size ? 2 : version,
    algorithm: linked.size ? "event-counts-chat-links-v2" : algorithm,
    model: null, created_at: createdAt,
    source_sequence_start: first.sequence,
    source_sequence_end: last.sequence,
    input_hash: digest(linked.size ? [source, provenance] : source),
    provenance: JSON.stringify(provenance),
    summary: JSON.stringify(summary),
  };
  return { ...record, checksum: digest(record) };
}

type Projection = ReturnType<typeof derive>;
type Stored = Projection & { state: Exclude<State, "absent"> };

function validated(stored: Stored, source: ExecutionEventRecord[], window: HistoryWindow) {
  if (stored.state !== "complete" || source.length < minimum ||
      !Number.isFinite(Date.parse(stored.created_at)) ||
      new Date(stored.created_at).toISOString() !== stored.created_at) return null;
  const expected = derive(source, stored.created_at, window);
  for (const key of Object.keys(expected) as (keyof Projection)[])
    if (expected[key] !== stored[key]) return null;
  return expected;
}

// Evidence stays outside the compact context. Treat one UTF-8 byte as a
// conservative token allowance for the serialized data, before prompt framing.
function context(rows: ExecutionEventRecord[], snapshot: Projection | null, budget: number) {
  const encoded = (data: unknown) => Buffer.byteLength(JSON.stringify(data), "utf8");
  const summary = snapshot ? JSON.parse(snapshot.summary) : null;
  const data = { summary, originals: [] as ExecutionEventRecord[] };
  if (encoded(data) > budget) data.summary = null;
  for (const row of rows.slice(0, snapshot ? recent : recent + minimum - 1)) {
    data.originals.unshift(row);
    if (encoded(data) > budget) {
      data.originals.shift();
      break;
    }
  }
  return {
    data,
    bytes: encoded(data),
    truncated: rows.length > data.originals.length + (data.summary?.count ?? 0),
  };
}

export class SessionSnapshots {
  constructor(private readonly db: LocalDatabase) {}

  private save(owner: SessionOwner, state: Stored["state"], value?: Projection) {
    this.db.sql.prepare(`INSERT INTO session_snapshots
      (project_id,assistant_id,session_id,version,algorithm,model,created_at,state,
       source_sequence_start,source_sequence_end,input_hash,provenance,summary,checksum)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(project_id,assistant_id,session_id) DO UPDATE SET
        version=excluded.version, algorithm=excluded.algorithm, model=excluded.model,
        created_at=excluded.created_at, state=excluded.state,
        source_sequence_start=excluded.source_sequence_start,
        source_sequence_end=excluded.source_sequence_end, input_hash=excluded.input_hash,
        provenance=excluded.provenance, summary=excluded.summary, checksum=excluded.checksum`)
      .run(owner.projectId, owner.assistantId, owner.sessionId, value?.version ?? version, value?.algorithm ?? algorithm, null,
        value?.created_at ?? new Date().toISOString(), state,
        value?.source_sequence_start ?? null, value?.source_sequence_end ?? null,
        value?.input_hash ?? null, value?.provenance ?? null,
        value?.summary ?? null, value?.checksum ?? null);
  }

  inspect(owner: SessionOwner, budget = maxContextBytes) {
    return this.resolve(owner, budget, false);
  }

  compact(owner: SessionOwner, signal?: AbortSignal, budget = maxContextBytes) {
    return this.resolve(owner, budget, true, signal);
  }

  // The caller has already selected this owner under the recall transaction.
  // Never refresh a stale snapshot on a history search.
  forRecall(owner: SessionOwner, signal?: AbortSignal) {
    if (!this.db.sql.isTransaction) throw new Error("Recall requires a transaction.");
    signal?.throwIfAborted();
    new ExecutionEventStore(this.db).authorizeSession(owner.projectId, owner.assistantId, owner.sessionId);
    const window = readSessionHistory(this.db, owner, undefined, "recall");
    const evidence = this.resolve(owner, maxContextBytes, false, signal, window);
    return { window, evidence };
  }

  // Only a live, server-reserved turn can materialize conversational text.
  // Read the message bindings and the event window under one SQLite lock.
  forChat(owner: SessionOwner, turn: ActiveChatTurn, agent: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    return this.db.transaction(() => {
      new ExecutionEventStore(this.db).authorizeSession(owner.projectId, owner.assistantId, owner.sessionId);
      const window = readSessionHistory(this.db, owner, turn);
      const evidence = this.resolve(owner, maxContextBytes, true, signal, window);
      signal.throwIfAborted();
      return buildSessionHistory(window, evidence.snapshot, agent,
        evidence.context.truncated || evidence.state === "failed");
    });
  }

  private resolve(owner: SessionOwner, budget: number, refresh: boolean, signal?: AbortSignal,
    activeWindow?: HistoryWindow) {
    if (!Number.isSafeInteger(budget) || budget < 64 || budget > maxContextBytes)
      throw new Error("Invalid session context budget.");
    const { projectId, assistantId, sessionId } = owner;
    const events = new ExecutionEventStore(this.db);
    const read = () => {
      events.authorizeSession(projectId, assistantId, sessionId);
      const stored = this.db.sql.prepare(`SELECT state, version,
          substr(algorithm,1,64) AS algorithm, substr(model,1,128) AS model,
          substr(created_at,1,32) AS created_at, source_sequence_start, source_sequence_end,
          substr(input_hash,1,65) AS input_hash, substr(checksum,1,65) AS checksum,
          substr(provenance,1,16385) AS provenance, substr(summary,1,2049) AS summary
        FROM session_snapshots WHERE project_id=? AND assistant_id=? AND session_id=?`)
        .get(projectId, assistantId, sessionId) as Stored | undefined;
      let rows: ExecutionEventRecord[];
      try {
        // One lookahead detects omission even with gaps from other owners.
        rows = events.sessionTail(projectId, assistantId, sessionId, recent + windowSize + 1);
      } catch (error) {
        if (error instanceof Error && "code" in error) throw error;
        if (activeWindow) requireCompletedTurns(activeWindow, []);
        if (refresh) this.save(owner, "failed");
        return { state: "failed" as const, snapshot: null,
          context: { ...context([], null, budget), truncated: true } };
      }
      const source = rows.slice(recent, recent + windowSize).reverse();
      const window = activeWindow ?? readSessionHistory(this.db, owner);
      requireCompletedTurns(window, rows);
      let snapshot = stored ? validated(stored, source, window) : null;
      let state: State = "absent";
      if (snapshot) state = "complete";
      else if (stored) state = stored.state === "incomplete" || stored.state === "failed"
        ? stored.state : "stale";
      if (refresh && rows.length && !snapshot) {
        if (signal?.aborted || source.length < minimum) {
          state = "incomplete";
        } else {
          snapshot = derive(source, new Date().toISOString(), window);
          if (signal?.aborted) snapshot = null;
          state = snapshot ? "complete" : "incomplete";
        }
        this.save(owner, state, snapshot ?? undefined);
        if (snapshot) {
          const saved = this.db.sql.prepare(`SELECT * FROM session_snapshots
            WHERE project_id=? AND assistant_id=? AND session_id=?`)
            .get(projectId, assistantId, sessionId) as Stored | undefined;
          if (!saved || !validated(saved, source, window))
            throw new Error("Session snapshot write did not verify.");
        }
      }
      const data = context(rows, snapshot, budget);
      return {
        state, snapshot: snapshot && {
          ...snapshot,
          provenance: JSON.parse(snapshot.provenance),
          summary: JSON.parse(snapshot.summary),
        },
        context: { ...data, truncated: data.truncated || window.omitted },
      };
    };
    return activeWindow ? read() : this.db.transaction(read);
  }
}

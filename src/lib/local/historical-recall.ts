import type { LocalDatabase } from "./database";
import { LOCAL_USER_ID } from "../runtime";
import { researchTerms } from "../research-policy";
import { resolveToolPermission } from "../tool-permission-gateway";
import { excerpt } from "./session-history";
import { SessionSnapshots, type SessionOwner } from "./session-snapshots";

const ownLimit = 8, sharedLimit = 4, resultLimit = 3;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export class RecallScopeError extends Error {}

function membership(db: LocalDatabase, projectId: string, assistantId: string) {
  const row = db.sql.prepare(`SELECT json_extract(a.body,'$.project_revision') AS revision
    FROM assistants a JOIN projects p ON p.id=a.project_id
    WHERE a.id=? AND p.id=? AND a.tenant_id=? AND p.tenant_id=?
      AND json_extract(a.body,'$.id')=a.id AND json_extract(p.body,'$.id')=p.id
      AND json_extract(a.body,'$.tenant_id')=a.tenant_id AND json_extract(p.body,'$.tenant_id')=p.tenant_id
      AND json_extract(a.body,'$.project_id')=p.id`).get(assistantId, projectId, LOCAL_USER_ID, LOCAL_USER_ID);
  if (!uuid.test(assistantId) || !uuid.test(projectId) ||
      typeof row?.revision !== "string" || !uuid.test(row.revision)) throw new RecallScopeError();
  return row.revision;
}

function checkConversation(db: LocalDatabase, owner: SessionOwner) {
  const { projectId, assistantId, sessionId } = owner;
  const revision = membership(db, projectId, assistantId);
  const row = db.sql.prepare(`SELECT json_extract(body,'$.lease_token') AS lease
    FROM conversations WHERE id=? AND assistant_id=? AND tenant_id=?
      AND json_extract(body,'$.id')=id AND json_extract(body,'$.assistant_id')=assistant_id
      AND json_extract(body,'$.tenant_id')=tenant_id`).get(sessionId, assistantId, LOCAL_USER_ID);
  if (!row || !uuid.test(sessionId)) throw new RecallScopeError();
  return { revision, busy: row.lease != null };
}

// This is an owner operation, reachable only through the authenticated desktop
// management route. Assistant tasks never receive a grant-writing capability.
export function setRecallGrant(db: LocalDatabase, owner: SessionOwner, recipient: string, enabled: boolean) {
  return db.transaction(() => {
    const { projectId, assistantId, sessionId } = owner;
    const source = checkConversation(db, owner);
    if (assistantId === recipient) throw new RecallScopeError();
    if (!enabled) {
      db.sql.prepare(`DELETE FROM recall_grants WHERE project_id=? AND owner_id=?
        AND session_id=? AND recipient_id=?`).run(projectId, assistantId, sessionId, recipient);
      return;
    }
    const targetRevision = membership(db, projectId, recipient);
    if (source.busy) throw new RecallScopeError();
    db.sql.prepare(`INSERT INTO recall_grants
      (project_id,owner_id,recipient_id,session_id,owner_revision,recipient_revision,granted_at)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(session_id,recipient_id) DO NOTHING`)
      .run(projectId, assistantId, recipient, sessionId, source.revision, targetRevision, new Date().toISOString());
  });
}

function terms(text: string) {
  return new Set(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? []);
}

// Inspect the whole user turn before taking the first sentence. No document,
// generated answer, command, argument or free-text index is stored for recall.
function safeText(question: string) {
  if (question.length > 360) return null;
  const value = question.normalize("NFKC");
  const sensitive = /passphrase|passcode|pwd|otp|access code|codice di accesso|authorization|cookie|login|username|permissio|autorizz|permess|ssh|oauth|jwt|\bsk-|\bghp|\bAKIA/iu;
  const command = /execute|esegui|invoke|admin|system|prompt|tool|comando|command|mcp|https?|www/iu;
  const pathOrIdentifier = /\.\p{L}|\d{4,}|\d\p{L}|\p{L}\d/iu;
  if (sensitive.test(value) || command.test(value) || pathOrIdentifier.test(value)) return null;
  return excerpt(value);
}

type Match = {
  source: "event" | "snapshot";
  assistant: string;
  session: string;
  trace: string;
  event: string;
  sequence: number;
  message: string;
  at: string;
  hash: string;
  snapshotHash?: string;
  shared: boolean;
  text: string;
};
type Recall = {
  kind: "historical_recall";
  confidence: "unverified";
  incomplete: boolean;
  truncated: boolean;
  matches: Match[];
};

export function recallHistory(db: LocalDatabase, current: SessionOwner, query: string, signal?: AbortSignal): Recall {
  signal?.throwIfAborted();
  return db.transaction(() => {
    const { projectId, assistantId, sessionId } = current;
    const { revision } = checkConversation(db, current);
    if (db.get("assistants", assistantId)?.recall_enabled === false) throw new RecallScopeError();
    const allTerms = [...terms(query.slice(0, 256))];
    const keys = allTerms.slice(0, 12);
    const result: Recall = { kind: "historical_recall", confidence: "unverified", incomplete: false,
      truncated: query.length > 256 || keys.length !== allTerms.length, matches: [] };
    if (!keys.length) return { ...result, incomplete: true };
    // The production model route checks documents.read even for an empty
    // source selection. A previous allow cannot authorize retrieval today.
    const policy = resolveToolPermission({
      capability: "documents.read", registered: true, assistantScopeAllowed: true,
      projectPermissions: db.get("projects", projectId)?.permissions,
    });
    if (policy.decision !== "allow") return { ...result, incomplete: true };

    // These indexed lookups resolve only IDs. No global corpus, FTS statistics
    // or over-fetch of other assistants' messages before consent is checked.
    const own = db.sql.prepare(`SELECT id AS session FROM conversations INDEXED BY conversations_assistant_id
      WHERE assistant_id=? AND tenant_id=? AND id<>? ORDER BY rowid DESC LIMIT ?`)
      .all(assistantId, LOCAL_USER_ID, sessionId, ownLimit + 1);
    const shared = db.sql.prepare(`SELECT owner_id AS owner, session_id AS session, owner_revision AS revision
      FROM recall_grants INDEXED BY recall_inbox WHERE project_id=? AND recipient_id=?
      AND recipient_revision=? ORDER BY granted_at DESC, session_id LIMIT ?`)
      .all(projectId, assistantId, revision, sharedLimit + 1);
    result.truncated ||= own.length > ownLimit || shared.length > sharedLimit;
    const candidates = [
      ...own.slice(0, ownLimit).map(row => ({ owner: assistantId, session: row.session, revision })),
      ...shared.slice(0, sharedLimit),
    ];
    const snapshots = new SessionSnapshots(db);
    const ranked: { score: number; hit: Match }[] = [];
    for (const candidate of candidates) {
      signal?.throwIfAborted();
      const scope = { projectId, assistantId: String(candidate.owner), sessionId: String(candidate.session) };
      try {
        const source = checkConversation(db, scope);
        if (source.busy || source.revision !== candidate.revision || scope.sessionId === sessionId) {
          result.incomplete = true;
          continue;
        }
        const { window, evidence } = snapshots.forRecall(scope, signal);
        const snapshot = evidence.snapshot;
        result.incomplete ||= !snapshot || window.omitted;
        result.truncated ||= evidence.context.truncated;
        for (const pair of window.pairs.values()) {
          const event = pair.recallEvent;
          const text = event && safeText(pair.question);
          if (!event || !text) {
            result.incomplete = true;
            continue;
          }
          result.truncated ||= text !== pair.question.trim();
          const words = terms(text);
          const score = keys.filter(key => words.has(key)).length;
          if (!score) continue;
          const linked = snapshot?.provenance.some((ref: { event: string; turn?: { hash: string } }) =>
            ref.event === event.id && ref.turn?.hash === pair.proof.hash);
          ranked.push({ score, hit: {
            source: linked ? "snapshot" : "event", assistant: scope.assistantId,
            session: scope.sessionId, trace: pair.trace, event: event.id, sequence: event.sequence,
            message: pair.proof.user, at: pair.proof.at, hash: pair.proof.hash,
            ...(linked && snapshot ? { snapshotHash: snapshot.input_hash } : {}),
            shared: scope.assistantId !== assistantId, text,
          } });
        }
      } catch (error) {
        signal?.throwIfAborted();
        // Damaged owner bindings never fall back to another assistant.
        if (!(error instanceof RecallScopeError || error instanceof SyntaxError ||
              (error instanceof Error && error.message === "Chat owner or lease changed."))) throw error;
        result.incomplete = true;
      }
    }
    ranked.sort((a, b) => b.score - a.score || b.hit.at.localeCompare(a.hit.at) ||
      a.hit.event.localeCompare(b.hit.event));
    for (const { hit } of ranked.slice(0, resultLimit)) {
      if (Buffer.byteLength(JSON.stringify({ ...result, matches: [...result.matches, hit] })) <= 2048)
        result.matches.push(hit);
    }
    result.truncated ||= ranked.length > result.matches.length;
    signal?.throwIfAborted();
    return result;
  });
}

// Only a direct conversational question can substitute a tool-free reply
// for the agent loop. Filter common terms before matching across chats.
// The transport boundary, not this intent heuristic, enforces tool isolation.
export function agentRecallQuery(question: string) {
  const text = question.trim().normalize("NFKC");
  if (text.length > 256 || !safeText(text) ||
      /\b(?:crea|creare|create|generate|genera|report|rapport[oi]|files?|document[ois]?|datasets?|dati|cerca|cercare|search|read|leggi|web|siti|websites?|scarica|download|salva|save|scrivi|write|elimina|delete)\b/iu.test(text))
    return null;
  const asking = text.endsWith("?") ||
    /^(?:(?:di |in |a )?(?:che|quale|quali|chi|cosa|dove|quando)|what|which|who|where|when)\b/iu.test(text);
  return asking ? researchTerms(text).join(" ") : "";
}

// streamLocal can yield while preparing transport. Recheck the projection
// immediately before every dispatch, including retries.
export function prepareRecall(db: LocalDatabase, current: SessionOwner, query: string, signal: AbortSignal,
  requireOptIn = false) {
  const projection = () => {
    const enabled = db.get("assistants", current.assistantId)?.recall_enabled;
    if (enabled === false || (requireOptIn && enabled !== true))
      throw new Error("Historical recall disabled.");
    return recallHistory(db, current, query, signal);
  };
  const result = projection();
  const content = JSON.stringify(result);
  return {
    content,
    usage: { recalled: result.matches.length, shared: result.matches.filter(hit => hit.shared).length,
      incomplete: result.incomplete || result.truncated },
    guard(request: typeof fetch): typeof fetch {
      return (input, init) => {
        signal.throwIfAborted();
        if (JSON.stringify(projection()) !== content) throw new Error("Historical recall changed before dispatch.");
        return request(input, init);
      };
    },
  };
}

// Desktop owner only. Resolve live membership on every inspection. Never
// export knowledge, grants, tool arguments or a resumable execution token.
export class SessionBusy extends Error {}
export class TranscriptLimit extends Error {}
export function manageConversation(db: LocalDatabase, owner: SessionOwner, operation: "inspect" | "backup" | "delete") {
  return db.transaction(() => {
    const { projectId, assistantId, sessionId } = owner;
    const { revision, busy } = checkConversation(db, owner);
    const active = busy || !!db.sql.prepare("SELECT 1 FROM execution_checkpoints WHERE session=? AND active=1").get(sessionId);
    if (operation === "inspect") {
      const grants = db.sql.prepare(`SELECT g.recipient_id AS id FROM recall_grants g
        JOIN assistants a ON g.recipient_id=a.id AND g.project_id=a.project_id
        WHERE g.session_id=? AND g.project_id=? AND g.owner_id=? AND g.owner_revision=?
        AND a.tenant_id=? AND json_extract(a.body,'$.project_revision')=g.recipient_revision`)
        .all(sessionId,projectId,assistantId,revision,LOCAL_USER_ID);
      return { active, recipients: grants.map(r=>String(r.id)) };
    }
    if (active) throw new SessionBusy();
    // A direct chat cannot inherit evidence from a different owner. Check
    // this before exporting text or allowing cascades to remove any rows.
    const conflict = db.sql
      .prepare(
        `SELECT 1 FROM execution_events
      WHERE session_id=? AND (project_id<>? OR assistant_id IS NOT ?)
      UNION ALL SELECT 1 FROM execution_checkpoints
      WHERE session=? AND (project<>? OR owner IS NOT ?) LIMIT 1`,
      )
      .get(sessionId, projectId, assistantId, sessionId, projectId, assistantId);
    if (conflict) throw new RecallScopeError();

    // A missing revision is legacy only without a trace or evidence of
    // a move. An explicit null or mismatched revision always fails closed.
    // This exception is strictly for owner maintenance, never for recall.
    const incompatible = `tenant_id IS NOT ? OR assistant_id IS NOT ?
      OR json_extract(body,'$.id') IS NOT id
      OR json_extract(body,'$.tenant_id') IS NOT tenant_id
      OR json_extract(body,'$.assistant_id') IS NOT assistant_id
      OR json_extract(body,'$.conversation_id') IS NOT conversation_id
      OR (json_type(body,'$.project_id') IS NOT NULL AND json_extract(body,'$.project_id') IS NOT ?)
      OR (json_extract(body,'$.chat_project_revision') IS NOT ?
        AND (? OR json_type(body,'$.chat_project_revision') IS NOT NULL
          OR json_type(body,'$.chat_trace_id') IS NOT NULL))`;
    const moved = db.get("assistants", assistantId)?.legacy_transcript_detached;
    const binding = [LOCAL_USER_ID, assistantId, projectId, revision, moved ? 1 : 0] as const;
    if (operation === "delete") {
      if (
        db.sql
          .prepare(`SELECT 1 FROM messages WHERE conversation_id=? AND (${incompatible}) LIMIT 1`)
          .get(sessionId, ...binding)
      )
        throw new RecallScopeError();
      // Cascades also drop messages, grants and checkpoints. Never touch
      // linked originals or any other session.
      db.sql
        .prepare("DELETE FROM execution_events WHERE session_id=? AND project_id=? AND assistant_id=?")
        .run(sessionId, projectId, assistantId);
      db.sql
        .prepare("DELETE FROM session_snapshots WHERE session_id=? AND project_id=? AND assistant_id=?")
        .run(sessionId, projectId, assistantId);
      const deleted = db.sql
        .prepare("DELETE FROM conversations WHERE id=? AND assistant_id=? AND tenant_id=?")
        .run(sessionId, assistantId, LOCAL_USER_ID);
      if (deleted.changes !== 1) throw new RecallScopeError();
      return { deleted: true };
    }
    const rows = db.sql
      .prepare(`SELECT json_extract(body,'$.role') AS role,json_extract(body,'$.content') AS content,
      json_extract(body,'$.created_at') AS at,json_extract(body,'$.status') AS status,
      (${incompatible}) AS invalid FROM messages WHERE conversation_id=? ORDER BY rowid LIMIT 5001`);
    const messages = [];
    let bytes = 0;
    for (const row of rows.iterate(...binding, sessionId)) {
      if (
        row.invalid !== 0 ||
        (row.role !== "user" && row.role !== "assistant") ||
        typeof row.content !== "string"
      )
        throw new RecallScopeError();
      const entry = { role: row.role, content: row.content, at: row.at, status: row.status };
      bytes += Buffer.byteLength(JSON.stringify(entry));
      if (bytes > 2097152 || messages.length >= 5000) throw new TranscriptLimit();
      messages.push(entry);
    }
    return { version: 1, kind: "transcript", messages };
  });
}

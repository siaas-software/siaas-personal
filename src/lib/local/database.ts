import { claimProfile } from "./profile-owner";
import { migrateApplicationAudit } from "./application-policy";
import { duplicateRequest, migrateExecutionCheckpoints, reconcileExecutions, reserveExecution } from "./execution-recovery";
import { installApprovalRevisionTriggers } from "./approval-revision";
import { LEXICAL_PROFILE } from "../catalog";
import { researchSettingsSchema } from "../research";
import { DatabaseSync } from "node:sqlite";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import policy from "../../../scripts/lib/rc71.cjs";
import { join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { removeEmptyLegacyDirectories } from "./legacy-cleanup";
import { EMBEDDING_DIMENSIONS } from "../catalog";
import { LOCAL_USER_ID } from "../runtime";

type Row = Record<string, any>;
type Result<T = any> = { data: T; error: Error | null; count?: number };
const tables = [
  "workspaces",
  "projects",
  "project_runs",
  "project_templates",
  "actions",
  "assistants",
  "knowledge_sources",
  "documents",
  "document_chunks",
  "conversations",
  "messages",
] as const;
type Table = (typeof tables)[number];
const profilePattern =
  /^ollama\/embeddinggemma:latest@[a-f0-9]{64}:retrieval-v1$/;
const relations: Record<Table, Record<string, Table>> = {
  workspaces: {},
  projects: { tenant_id: "workspaces" },
  project_runs: { tenant_id: "workspaces", project_id: "projects" },
  project_templates: { tenant_id: "workspaces" },
  actions: { tenant_id: "workspaces" },
  assistants: { tenant_id: "workspaces", project_id: "projects" },
  knowledge_sources: { tenant_id: "workspaces", assistant_id: "assistants" },
  documents: { tenant_id: "workspaces", assistant_id: "assistants" },
  document_chunks: {
    tenant_id: "workspaces",
    assistant_id: "assistants",
    document_id: "documents",
  },
  conversations: { tenant_id: "workspaces", assistant_id: "assistants" },
  messages: {
    tenant_id: "workspaces",
    assistant_id: "assistants",
    conversation_id: "conversations",
  },
};
export function dataDirectory() {
  const profile = policy.service();
  if (!profile) throw Error("Missing verified profile.");
  return profile;
}
export function migrateSessionSnapshots(db: LocalDatabase) {
  if (db.sql.prepare("PRAGMA user_version").get()?.user_version !== 12)
    throw new Error("Unexpected session schema version.");
  db.transaction(() => {
    db.sql.exec(`
    CREATE INDEX IF NOT EXISTS execution_events_owner_session
      ON execution_events(project_id, assistant_id, session_id, sequence DESC);
    CREATE TABLE IF NOT EXISTS session_snapshots (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      assistant_id TEXT NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      algorithm TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('complete','incomplete','failed','stale')),
      source_sequence_start INTEGER,
      source_sequence_end INTEGER,
      input_hash TEXT,
      provenance TEXT,
      summary TEXT,
      checksum TEXT,
      PRIMARY KEY(project_id, assistant_id, session_id),
      CHECK(state <> 'complete' OR (
        source_sequence_start IS NOT NULL AND source_sequence_start > 0 AND
        source_sequence_end IS NOT NULL AND source_sequence_end >= source_sequence_start AND
        input_hash IS NOT NULL AND length(input_hash) = 64 AND
        checksum IS NOT NULL AND length(checksum) = 64 AND
        provenance IS NOT NULL AND length(CAST(provenance AS BLOB)) <= 16384 AND
        summary IS NOT NULL AND length(CAST(summary AS BLOB)) <= 2048
      ))
    ) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS snapshot_source_removed AFTER DELETE ON execution_events
      BEGIN
        UPDATE session_snapshots SET state='stale', provenance=NULL, summary=NULL
        WHERE project_id=OLD.project_id AND assistant_id=OLD.assistant_id
          AND session_id=OLD.session_id
          AND OLD.sequence BETWEEN source_sequence_start AND source_sequence_end;
      END;
    CREATE TRIGGER IF NOT EXISTS snapshot_owner_changed AFTER UPDATE OF project_id ON assistants
      WHEN OLD.project_id <> NEW.project_id
      BEGIN
        DELETE FROM session_snapshots WHERE project_id=OLD.project_id AND assistant_id=OLD.id;
      END;
    `);
    // Refuse to advance past a partial or incompatible derived table.
    db.sql.prepare(`SELECT project_id, assistant_id, session_id, version, algorithm, model,
        created_at, state, source_sequence_start, source_sequence_end, input_hash,
        provenance, summary, checksum FROM session_snapshots LIMIT 0`).all();
    db.sql.exec("PRAGMA user_version=13");
  });
}

// Grants contain references only. Consent covers one session as it exists now,
// never future messages, replacement evidence or a move between projects.
export function migrateRecallGrants(db: LocalDatabase) {
  if (db.sql.prepare("PRAGMA user_version").get()?.user_version !== 13)
    throw new Error("Unexpected recall schema version.");
  db.transaction(() => {
    db.sql.exec(`
      CREATE TABLE IF NOT EXISTS recall_grants (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
        recipient_id TEXT NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        owner_revision TEXT NOT NULL,
        recipient_revision TEXT NOT NULL,
        granted_at TEXT NOT NULL,
        CHECK(owner_id <> recipient_id),
        PRIMARY KEY(session_id, recipient_id)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS recall_inbox
        ON recall_grants(project_id, recipient_id, granted_at DESC, session_id);
      CREATE INDEX IF NOT EXISTS recall_owner ON recall_grants(owner_id);
      CREATE TRIGGER IF NOT EXISTS recall_member_move AFTER UPDATE OF project_id ON assistants
        WHEN OLD.project_id <> NEW.project_id
        BEGIN
          DELETE FROM recall_grants WHERE owner_id=OLD.id OR recipient_id=OLD.id;
        END;
      CREATE TRIGGER IF NOT EXISTS recall_session_move AFTER UPDATE OF assistant_id ON conversations
        WHEN OLD.assistant_id <> NEW.assistant_id
        BEGIN DELETE FROM recall_grants WHERE session_id=OLD.id; END;
      CREATE TRIGGER IF NOT EXISTS recall_message_change AFTER UPDATE ON messages
        BEGIN DELETE FROM recall_grants WHERE session_id IN (OLD.conversation_id, NEW.conversation_id); END;
    `);
    for (const [table, column] of [["messages", "conversation_id"], ["execution_events", "session_id"]]) {
      for (const [operation, row] of [["INSERT", "NEW"], ["DELETE", "OLD"]]) {
        db.sql.exec(`CREATE TRIGGER IF NOT EXISTS recall_${table}_${operation} AFTER ${operation} ON ${table}
          BEGIN DELETE FROM recall_grants WHERE session_id=${row}.${column}; END;`);
      }
    }
    db.sql.prepare(`SELECT owner_revision, recipient_revision FROM recall_grants LIMIT 0`).all();
    if (db.sql.prepare("SELECT 1 FROM recall_grants LIMIT 1").get())
      throw new Error("Cannot inherit grants during recall migration.");
    db.sql.exec("PRAGMA user_version=14");
  });
}

export class LocalDatabase {
  readonly sql: DatabaseSync;
  constructor(readonly directory = dataDirectory(), mode: "normal" | "inspect" = "normal") {
    // The first HTTP request can itself be a recovery inspection. Never run
    // startup reconciliation, migrations or directory creation on that path.
    if (mode === "inspect") {
      this.sql = new DatabaseSync(join(directory, "siaas.sqlite"), { readOnly: true });
      try {
        this.sql.exec("PRAGMA busy_timeout=5000");
        if (![15, 16].includes(Number(this.sql.prepare("PRAGMA user_version").get()?.user_version)))
          throw new Error("Recovery inspection requires an initialized profile.");
      } catch (error) {
        this.sql.close();
        throw error;
      }
      return;
    }
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.sql = new DatabaseSync(join(directory, "siaas.sqlite"));
    this.sql.exec(
      "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
    );
    const version = this.sql.prepare("PRAGMA user_version").get() as {
      user_version: number;
    };
    if (version.user_version > 16)
      throw new Error(
        "Database creato da una versione più recente di SIAAS Personal.",
      );
    if (version.user_version < 2) {
      const existing = this.sql
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='assistants'",
        )
        .get();
      if (existing)
        this.sql.exec(
          "ALTER TABLE assistants ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE CASCADE",
        );
    }
    for (const table of tables) {
      const refs = Object.entries(relations[table]).map(
        ([column, parent]) =>
          `${column} TEXT NOT NULL REFERENCES ${parent}(id) ON DELETE CASCADE`,
      );
      this.sql.exec(
        `CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body))${refs.length ? "," + refs.join(",") : ""});`,
      );
      for (const column of Object.keys(relations[table]))
        this.sql.exec(
          `CREATE INDEX IF NOT EXISTS ${table}_${column} ON ${table}(${column});`,
        );
    }
    if (!this.get("workspaces", LOCAL_USER_ID))
      this.put("workspaces", { id: LOCAL_USER_ID, name: "My PC" });
    if (version.user_version < 2) {
      const legacy = this.rows("assistants");
      if (legacy.length) {
        const project = this.put("projects", {
          tenant_id: LOCAL_USER_ID,
          name: "My project",
          description: "",
          template_id: null,
        });
        for (const assistant of legacy)
          this.put(
            "assistants",
            { ...assistant, project_id: project.id },
            true,
          );
      }
    }
    for (const assistant of this.rows("assistants")) {
      if (assistant.research?.version === 2) continue;
      const research = researchSettingsSchema.safeParse(
        assistant.research ?? {},
      );
      if (research.success)
        this.put("assistants", { ...assistant, research: research.data }, true);
    }
    if (version.user_version < 5) {
      this.transaction(() => {
        this.sql.exec(`
      CREATE TABLE IF NOT EXISTS execution_events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        assistant_id TEXT REFERENCES assistants(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL,
        trace_id TEXT NOT NULL,
        parent_trace_id TEXT,
        sequence INTEGER NOT NULL,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL,
        details TEXT NOT NULL CHECK(json_valid(details)),
        UNIQUE(session_id, sequence)
      );
      CREATE INDEX IF NOT EXISTS execution_events_project
        ON execution_events(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS execution_events_assistant
        ON execution_events(project_id, assistant_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS execution_events_session
        ON execution_events(project_id, session_id, sequence);
      CREATE INDEX IF NOT EXISTS execution_events_trace
        ON execution_events(project_id, trace_id);
      CREATE TRIGGER IF NOT EXISTS execution_events_prevent_update
        BEFORE UPDATE ON execution_events
        BEGIN SELECT RAISE(ABORT, 'execution_events are immutable'); END;
          PRAGMA user_version=5;
        `);
      });
    }
    if (version.user_version < 6) {
      this.transaction(() => {
        this.sql.exec(`CREATE TABLE IF NOT EXISTS approval_revisions (
          project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL
        )`);
        for (const table of ["projects", "assistants", "documents", "knowledge_sources"] as const)
          installApprovalRevisionTriggers(this.sql, table);
        this.sql.exec("PRAGMA user_version=6");
      });
    }
    if (version.user_version < 7) {
      this.transaction(() => this.sql.exec(`
        CREATE TABLE IF NOT EXISTS project_skills(
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          name TEXT NOT NULL, package TEXT NOT NULL, previous TEXT,
          UNIQUE(project_id,name)
        );
        CREATE TABLE IF NOT EXISTS assistant_skills(
          assistant_id TEXT NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
          skill_id TEXT NOT NULL REFERENCES project_skills(id) ON DELETE CASCADE,
          PRIMARY KEY(assistant_id,skill_id)
        );
        CREATE TRIGGER IF NOT EXISTS clear_moved_assistant_skills AFTER UPDATE OF project_id ON assistants
          WHEN OLD.project_id <> NEW.project_id BEGIN DELETE FROM assistant_skills WHERE assistant_id=NEW.id; END;
        PRAGMA user_version=7;
      `));
    }
    if (version.user_version < 8) {
      this.transaction(() => this.sql.exec(`
        CREATE TABLE IF NOT EXISTS mcp_connections(
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          name TEXT NOT NULL, config TEXT NOT NULL, UNIQUE(project_id,name)
        );
        PRAGMA user_version=8;
      `));
    }
    // Retire old hooks without touching stored files, settings or trace history.
    if (version.user_version < 12) this.transaction(() => this.sql.exec(`
      DROP TRIGGER IF EXISTS clear_moved_media;
      DROP TRIGGER IF EXISTS media_assistant_update;
      DROP TRIGGER IF EXISTS media_assistant_delete;
      DROP TRIGGER IF EXISTS media_project_media_process_update;
      DROP TRIGGER IF EXISTS media_project_media_process_delete;
      DROP TRIGGER IF EXISTS media_workspace_media_process_update;
      DROP TRIGGER IF EXISTS media_project_media_image_generate_update;
      DROP TRIGGER IF EXISTS media_project_media_image_generate_delete;
      DROP TRIGGER IF EXISTS media_workspace_media_image_generate_update;
      PRAGMA user_version=12;
    `));
    // RC8 runs only inside its own verified installation or isolated fixtures.
    // The index and derived records share the event log's transaction boundary.
    if (version.user_version < 13) migrateSessionSnapshots(this);
    if (version.user_version < 14) migrateRecallGrants(this);
    if (version.user_version < 15) migrateExecutionCheckpoints(this);
    if (version.user_version < 16) migrateApplicationAudit(this);
    reconcileExecutions(this);
    this.migrateFiles();
    removeEmptyLegacyDirectories(
      directory,
      this.rows("assistants").map((a) => ({
        id: a.id,
        project_id: a.project_id,
      })),
      this.rows("knowledge_sources").map((source) => source.path),
    );
  }
  close() {
    this.sql.close();
  }
  transaction<T>(fn: () => T, readOnly = false): T {
    this.sql.exec(readOnly ? "BEGIN" : "BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.sql.exec("COMMIT");
      return result;
    } catch (e) {
      this.sql.exec("ROLLBACK");
      throw e;
    }
  }
  // RC7 can add a child without an enabled flag while a folder is off.
  // Compute effective access on read. Do not migrate the stored profile or
  // erase individual preferences when the folder is later turned back on.
  readonly folderAllowsUse = `(
    json_extract(d.body, '$.source_id') IS NULL OR EXISTS (
      SELECT 1 FROM knowledge_sources f
      WHERE f.id = json_extract(d.body, '$.source_id')
        AND f.assistant_id = d.assistant_id
        AND json_extract(f.body, '$.status') = 'connected'
        AND coalesce(json_extract(f.body, '$.enabled'), 1) != 0
    )
  )`;
  private selectRows(table: Table) {
    if (table !== "documents") return `SELECT body FROM ${table}`;
    return `SELECT CASE
      WHEN coalesce(json_extract(d.body, '$.enabled'), 1) = 0 OR ${this.folderAllowsUse}
        THEN d.body
      ELSE json_set(json_insert(d.body, '$.chat_preference', json('true')),
                    '$.enabled', json('false'))
      END AS body FROM documents d`;
  }
  get(table: Table, id: string): Row | null {
    const row = this.sql
      .prepare(`${this.selectRows(table)} WHERE id=?`)
      .get(id) as { body: string } | undefined;
    return row ? JSON.parse(row.body) : null;
  }
  rows(table: Table): Row[] {
    return this.sql
      .prepare(this.selectRows(table))
      .all()
      .map((r) => JSON.parse(r.body as string));
  }
  // Snapshot only the identities relevant to work on this document.
  documentRevision(doc: Row) {
    const source = doc.source_id && this.get("knowledge_sources", doc.source_id);
    const assistant = this.get("assistants", doc.assistant_id);
    return createHash("sha256").update(JSON.stringify([
      doc.id, doc.import_revision, doc.assistant_id, assistant?.project_id, assistant?.project_revision,
      doc.source_id, source?.link_revision, doc.relative_path, doc.storage_path,
      doc.kind, doc.content_hash, doc.input_revision, doc.binding_revision,
    ])).digest("hex");
  }
  // Capture the row and its parent generations under the same SQLite snapshot.
  documentSnapshot(id: string) {
    const read = () => {
      const doc = this.get("documents", id);
      return { doc, revision: doc && this.documentRevision(doc) };
    };
    return this.sql.isTransaction ? read() : this.transaction(read);
  }
  put(table: Table, input: Row, replace = false): Row {
    if (replace && !this.sql.isTransaction)
      return this.transaction(() => this.put(table, input, true));
    const defaults: Partial<Record<Table, Row>> = {
      projects: { description: "", template_id: null, color: "#FFFFFF" },
      project_runs: { status: "running", steps: [], result: null },
      assistants: {
        research: researchSettingsSchema.parse({}),
        description: "",
        instructions: "",
        model_id: null,
      },
      documents: {
        status: "queued",
        error: null,
        chunk_count: 0,
        attempts: 0,
        lease_token: null,
        lease_until: null,
        embedding_model: "pending-local",
        storage_path: null,
      },
      conversations: {
        title: "New conversation",
        lease_token: null,
        lease_until: null,
      },
      messages: {
        content: "",
        status: "complete",
        sources: [],
        input_tokens: 0,
        output_tokens: 0,
      },
    };
    const row: Row = {
      id: randomUUID(),
      created_at: new Date().toISOString(),
      ...defaults[table],
      ...input,
    };
    if (table !== "workspaces" && row.tenant_id !== LOCAL_USER_ID)
      throw new Error("Spazio locale non valido.");
    if (table === "workspaces" && row.id !== LOCAL_USER_ID)
      throw new Error("Spazio locale non valido.");
    for (const [column, parent] of Object.entries(relations[table])) {
      const p = this.get(parent, row[column]);
      if (
        !p ||
        (p.tenant_id && p.tenant_id !== LOCAL_USER_ID) ||
        (p.assistant_id && p.assistant_id !== row.assistant_id)
      )
        throw new Error("Risorsa collegata non valida.");
    }
    // A round trip through another owner, exclusion or refresh must
    // invalidate in-flight work even when the final bytes are identical.
    if (table === "knowledge_sources" || table === "documents" || table === "assistants") {
      const prior = replace ? this.get(table, row.id) : null;
      const rotate = (key: string, fields: string[]) => {
        if (!prior || fields.some((field) => row[field] !== prior[field]))
          row[key] = randomUUID();
        else row[key] = prior[key];
      };
      if (table === "knowledge_sources")
        rotate("link_revision", ["path", "assistant_id", "enabled", "status", "recursive"]);
      if (table === "assistants") {
        rotate("project_revision", ["project_id"]);
        // Legacy messages have no project revision. A move irreversibly
        // breaks their original ownership chain, even if the assistant
        // returns or a stale settings object is saved. Never rewrite text.
        if (prior && (prior.project_id !== row.project_id || prior.legacy_transcript_detached))
          row.legacy_transcript_detached = true;
      }
      if (table === "documents") {
        rotate("input_revision", [
          "enabled", "source_id", "assistant_id", "relative_path",
          "storage_path", "content_hash", "kind", "raw_text", "source_url",
          "resolved_url", "fetched_at", "binding_revision",
          // A concurrent parser that finishes second must not reset mappings.
          ...(["csv", "xlsx"].includes(row.kind) ? ["status"] : []),
        ]);
        if (!row.lease_token) {
          delete row.lease_revision;
          delete row.lease_profile;
        }
      }
    }
    const keys = ["id", "body", ...Object.keys(relations[table])];
    const params = [
      row.id,
      JSON.stringify(row),
      ...Object.keys(relations[table]).map((k) => row[k]),
    ];
    // Update via conflict clause preserves dependent records (REPLACE would cascade-delete them).
    this.sql
      .prepare(
        `INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})${
          replace
            ? " ON CONFLICT(id) DO UPDATE SET " +
              keys
                .slice(1)
                .map((k) => `${k}=excluded.${k}`)
                .join(",")
            : ""
        }`,
      )
      .run(...params);
    return row;
  }
  from(table: string): LocalQuery<Row[]> {
    if (!tables.includes(table as Table))
      throw new Error("Tabella locale non disponibile.");
    return new LocalQuery<Row[]>(this, table as Table);
  }
  async rpc(name: string, args: Row): Promise<Result> {
    try {
      const data = this.transaction(() => this.call(name, args));
      if (name === "complete_document_local" || name === "fail_document_local") {
        const doc = this.get("documents", args.target_document);
        if (doc) this.syncKnowledgeFiles(doc.assistant_id);
      }
      return { data, error: null };
    } catch (e) {
      return { data: null, error: e as Error };
    }
  }
  startChatTurn(conversationId: string, user: Row, assistant: Row, requestId?: string) {
    return this.transaction(() => {
      const now = Date.now();
      const owner = this.get("assistants", user.assistant_id);
      if (owner && duplicateRequest(this, owner.project_id, owner.id, requestId)) return { status: "duplicate" as const };
      const windowMs = 60_000;
      const threshold = this.sql.prepare(`
        SELECT json_extract(body, '$.created_at') AS created
        FROM messages
        WHERE json_extract(body, '$.role') = 'user'
          AND json_extract(body, '$.created_at') >= ?
        ORDER BY created DESC LIMIT 1 OFFSET 11
      `).get(new Date(now - windowMs).toISOString());
      if (threshold) {
        const remainingMs = Date.parse(String(threshold.created)) + windowMs - now;
        return { status: "limited" as const, retryAfter: Math.max(1, Math.ceil(remainingMs / 1000)) };
      }
      const lease = this.call("claim_conversation", { target_conversation: conversationId });
      if (!lease) return { status: "busy" as const };
      const existing = this.sql.prepare(
        "SELECT 1 FROM messages WHERE conversation_id=? LIMIT 1",
      ).get(conversationId);
      if (!owner || owner.tenant_id !== LOCAL_USER_ID || user.assistant_id !== assistant.assistant_id ||
          user.conversation_id !== conversationId || assistant.conversation_id !== conversationId)
        throw new Error("Invalid chat turn owner.");
      const binding = { chat_trace_id: randomUUID(), chat_project_revision: owner.project_revision };
      this.put("messages", { ...user, ...binding, created_at: new Date(now).toISOString() });
      const reply = this.put("messages", { ...assistant, ...binding, created_at: new Date(now + 1).toISOString() });
      if (!existing) {
        const conversation = this.get("conversations", conversationId)!;
        this.put("conversations", { ...conversation, title: user.content.slice(0, 80) }, true);
      }
      reserveExecution(this, { projectId: owner.project_id, sessionId: conversationId, traceId: binding.chat_trace_id },
        lease, this.get("conversations", conversationId)!.lease_until, requestId,
        { assistant: owner.id, reply: reply.id });
      return { status: "accepted" as const, lease, traceId: binding.chat_trace_id };
    });
  }
  private call(name: string, a: Row): any {
    if (name === "claim_conversation") {
      reconcileExecutions(this, { session: a.target_conversation });
      if (this.sql.prepare("SELECT 1 FROM execution_checkpoints WHERE session=? AND active=1")
          .get(a.target_conversation)) return null;
      const c = this.get("conversations", a.target_conversation);
      if (!c || (c.lease_until && c.lease_until > new Date().toISOString()))
        return null;
      for (const m of this.rows("messages").filter(
        (m) => m.conversation_id === c.id && m.status === "pending",
      ))
        this.put(
          "messages",
          {
            ...m,
            status: "error",
            content:
              m.content ||
              "The previous response was interrupted. Please retry.",
          },
          true,
        );
      const token = randomUUID();
      this.put(
        "conversations",
        {
          ...c,
          lease_token: token,
          lease_until: new Date(Date.now() + 300_000).toISOString(),
        },
        true,
      );
      return token;
    }
    const lexical =
      a.target_profile === LEXICAL_PROFILE && name !== "match_documents_local";
    if (!lexical && !profilePattern.test(a.target_profile))
      throw new Error("Profilo embedding non valido.");
    if (name === "claim_document_local") {
      const d = this.get("documents", a.target_document);
      if (
        !d ||
        d.enabled === false ||
        ["csv","xlsx"].includes(d.kind) ||
        (a.expected_revision !== undefined && this.documentRevision(d) !== a.expected_revision) ||
        (d.status === "ready" && d.embedding_model === a.target_profile) ||
        (d.status === "processing" && d.lease_until > new Date().toISOString())
      )
        return null;
      const token = randomUUID();
      this.put(
        "documents",
        {
          ...d,
          status: "processing",
          error: null,
          attempts: d.attempts + 1,
          lease_revision: this.documentRevision(d),
          lease_profile: a.target_profile,
          lease_token: token,
          lease_until: new Date(Date.now() + 300_000).toISOString(),
        },
        true,
      );
      return token;
    }
    if (name === "complete_document_local" || name === "fail_document_local") {
      const d = this.get("documents", a.target_document);
      if (!d || d.enabled === false || d.status !== "processing" || !a.token ||
          d.lease_token !== a.token || d.lease_profile !== a.target_profile || !(Date.parse(d.lease_until) > Date.now()) ||
          d.lease_revision !== this.documentRevision(d))
        throw new Error("Elaborazione scaduta.");
      if (name === "fail_document_local") {
        this.put("documents", { ...d, status: "error", error: a.error,
          lease_token: null, lease_until: null }, true);
        return null;
      }
      if (!Array.isArray(a.chunks) || !a.chunks.length || a.chunks.length > 150)
        throw new Error("Frammenti non validi.");
      for (const c of a.chunks) {
        if (!lexical) validateVector(c.embedding);
        else if (c.embedding != null)
          throw new Error("Unexpected embedding for lexical index.");
        if (
          typeof c.content !== "string" ||
          !c.content ||
          c.content.length > 4000
        )
          throw new Error("Contenuto non valido.");
      }
      this.sql
        .prepare("DELETE FROM document_chunks WHERE document_id=?")
        .run(d.id);
      a.chunks.forEach((c: Row, position: number) =>
        this.put("document_chunks", {
          tenant_id: LOCAL_USER_ID,
          assistant_id: d.assistant_id,
          document_id: d.id,
          position,
          content: c.content,
          embedding_local: c.embedding,
        }),
      );
      this.put(
        "documents",
        {
          ...d,
          status: "ready",
          error: null,
          embedding_model: a.target_profile,
          chunk_count: a.chunks.length,
          lease_token: null,
          lease_until: null,
        },
        true,
      );
      if (!(Date.parse(d.lease_until) > Date.now())) throw new Error("Elaborazione scaduta.");
      return null;
    }
    if (name === "match_documents_local") {
      validateVector(a.query_embedding);
      const docs = new Map(
        this.rows("documents")
          .filter(
            (d) =>
              d.assistant_id === a.target_assistant &&
              d.status === "ready" &&
              d.enabled !== false &&
              d.embedding_model === a.target_profile,
          )
          .map((d) => [d.id, d]),
      );
      return this.rows("document_chunks")
        .filter(
          (c) =>
            c.assistant_id === a.target_assistant && docs.has(c.document_id),
        )
        .map((c) => ({
          id: c.id,
          document_id: c.document_id,
          title: docs.get(c.document_id)!.title,
          url: docs.get(c.document_id)!.source_url,
          fetched_at: docs.get(c.document_id)!.fetched_at,
          kind: docs.get(c.document_id)!.source_url ? "website" : "document",
          content: c.content,
          position: c.position,
          similarity: cosine(c.embedding_local, a.query_embedding),
        }))
        .filter((c) => c.similarity > (a.match_threshold ?? 0.25))
        .sort((x, y) => y.similarity - x.similarity)
        .slice(0, Math.max(1, Math.min(a.match_count ?? 3, 10)));
    }
    throw new Error("Operazione locale sconosciuta.");
  }
  assistantDirectory(assistantId: string) {
    const assistant = this.get("assistants", assistantId);
    if (
      !assistant ||
      !/^[a-f0-9-]{36}$/.test(assistantId) ||
      !/^[a-f0-9-]{36}$/.test(assistant.project_id)
    )
      throw new Error("Assistente non valido.");
    return join(
      this.directory,
      "projects",
      assistant.project_id,
      "assistants",
      assistantId,
    );
  }
  managedPath(
    assistantId: string,
    documentId: string,
    title: string,
    kind: string,
  ) {
    const assistant = this.get("assistants", assistantId);
    this.assistantDirectory(assistantId);
    if (
      !/^[a-f0-9-]{36}$/.test(documentId) ||
      !/^(pdf|docx|txt|md|xlsx|csv)$/.test(kind)
    )
      throw new Error("Documento non valido.");
    // A dedicated document directory prevents collisions while retaining a readable filename.
    const name =
      title
        .replace(/[^a-zA-Z0-9._ -]/g, "_")
        .replace(/^[. ]+|[. ]+$/g, "")
        .slice(0, 100) || "document";
    const filename =
      "file-" +
      (name.toLowerCase().endsWith("." + kind) ? name : name + "." + kind);
    return `projects/${assistant!.project_id}/assistants/${assistantId}/documents/${documentId}/${filename}`;
  }
  filePath(path: string) {
    const parts = path.split("/");
    const id = /^[a-f0-9-]{36}$/;
    if (
      parts.length === 7 &&
      parts[0] === "projects" &&
      id.test(parts[1]) &&
      parts[2] === "assistants" &&
      id.test(parts[3]) &&
      parts[4] === "documents" &&
      id.test(parts[5]) &&
      /^[a-zA-Z0-9_][a-zA-Z0-9._ -]*\.(pdf|docx|txt|md|xlsx|csv)$/.test(
        parts[6],
      )
    )
      return join(this.directory, ...parts);
    // Legacy paths remain readable if migration was interrupted or a file is missing.
    if (
      parts.length !== 3 ||
      parts[0] !== LOCAL_USER_ID ||
      !id.test(parts[1]) ||
      !/^[a-f0-9-]{36}\.(pdf|docx|txt|md|xlsx|csv)$/.test(parts[2])
    )
      throw new Error("Percorso file non valido.");
    return join(this.directory, "files", ...parts);
  }
  private migrateFiles() {
    for (const doc of this.rows("documents")) {
      if (!doc.storage_path || doc.storage_path.startsWith("projects/"))
        continue;
      try {
        const previous = this.filePath(doc.storage_path);
        if (!existsSync(previous)) continue;
        const path = this.managedPath(
          doc.assistant_id,
          doc.id,
          doc.title,
          doc.kind,
        );
        const next = this.filePath(path);
        mkdirSync(resolve(next, ".."), { recursive: true, mode: 0o700 });
        // Replace only this document's own migration destination after an interrupted run.
        copyFileSync(previous, next);
        this.put("documents", { ...doc, storage_path: path }, true);
        rmSync(previous, { force: true });
      } catch {
        // Keep the legacy record and original file usable; retry on next startup.
      }
    }
    for (const a of this.rows("assistants")) this.syncKnowledgeFiles(a.id);
  }
  syncKnowledgeFiles(assistantId: string) {
    // SQLite is authoritative. These human-readable files can always be rebuilt.
    try {
      const dir = this.assistantDirectory(assistantId);
      const knowledge = join(dir, "knowledge");
      mkdirSync(knowledge, { recursive: true, mode: 0o700 });
      mkdirSync(join(dir, "documents"), { recursive: true, mode: 0o700 });
      const docs = this.rows("documents").filter(
        (d) => d.assistant_id === assistantId,
      );
      const chunks = this.rows("document_chunks").filter(
        (c) => c.assistant_id === assistantId,
      );
      const write = (path: string, data: unknown) => {
        const tmp = path + ".tmp";
        writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
        renameSync(tmp, path);
      };
      write(join(dir, "sources.json"), {
        version: 1,
        assistant: {
          id: assistantId,
          name: this.get("assistants", assistantId)!.name,
        },
        project: {
          id: this.get("assistants", assistantId)!.project_id,
          name: this.get(
            "projects",
            this.get("assistants", assistantId)!.project_id,
          )!.name,
        },
        folders: this.rows("knowledge_sources").filter(
          (s) => s.assistant_id === assistantId,
        ),
        documents: docs.map(({ raw_text, ...doc }) => doc),
      });
      write(join(knowledge, "index.json"), {
        version: 1,
        documents: docs
          .filter((d) => d.status === "ready" && d.enabled !== false)
          .map((d) => ({
            id: d.id,
            title: d.title,
            embedding_model: d.embedding_model,
            chunks: chunks
              .filter((c) => c.document_id === d.id)
              .map((c) => ({ position: c.position, content: c.content })),
          })),
      });
    } catch {
      console.warn("Local knowledge manifest could not be refreshed.");
    }
  }
  saveFile(path: string, bytes: Uint8Array) {
    const target = this.filePath(path);
    mkdirSync(resolve(target, ".."), { recursive: true, mode: 0o700 });
    writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
  }
  storage = {
    from: (bucket: string) => {
      if (bucket !== "documents") throw new Error("Archivio non valido.");
      return {
        download: async (path: string) => {
          try {
            return {
              data: new Blob([readFileSync(this.filePath(path))]),
              error: null,
            };
          } catch (error) {
            return { data: null, error };
          }
        },
        remove: async (paths: string[]) => {
          try {
            paths.forEach((p) => {
              rmSync(this.filePath(p), { force: true });
              if (p.startsWith("projects/"))
                rmSync(resolve(this.filePath(p), ".."), {
                  recursive: true,
                  force: true,
                });
            });
            return { error: null };
          } catch (error) {
            return { error };
          }
        },
        fileUrl: async (path: string) => {
          this.filePath(path);
          const doc = this.rows("documents").find(
            (d) => d.storage_path === path,
          );
          if (!doc) throw new Error("Documento non trovato.");
          return {
            data: {
              url: `/api/local/files/${doc.id}`,
            },
            error: null,
          };
        },
      };
    },
  };
}
function validateVector(v: unknown): asserts v is number[] {
  if (
    !Array.isArray(v) ||
    v.length !== EMBEDDING_DIMENSIONS ||
    v.some((x) => typeof x !== "number" || !Number.isFinite(x)) ||
    !v.some((x) => x !== 0)
  )
    throw new Error("Vettore embedding non valido.");
}
function cosine(a: number[], b: number[]) {
  let dot = 0,
    x = 0,
    y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    x += a[i] ** 2;
    y += b[i] ** 2;
  }
  return dot / Math.sqrt(x * y);
}
class LocalQuery<T = Row[]> implements PromiseLike<Result<T>> {
  private filters: ((r: Row) => boolean)[] = [];
  private orders: { key: string; ascending: boolean }[] = [];
  private fields = "*";
  private offset = 0;
  private max = Infinity;
  private head = false;
  private count = false;
  private cardinality = "many";
  private operation = "select";
  private values: Row[] = [];
  private cached?: Promise<Result<T>>;
  constructor(
    private db: LocalDatabase,
    private table: Table,
  ) {}
  select(fields = "*", options?: { count?: string; head?: boolean }) {
    this.fields = fields;
    this.head = !!options?.head;
    this.count = !!options?.count;
    return this;
  }
  eq(k: string, v: unknown) {
    this.filters.push((r) => r[k] === v);
    return this;
  }
  gte(k: string, v: string) {
    this.filters.push((r) => r[k] >= v);
    return this;
  }
  order(key: string, options?: { ascending?: boolean }) {
    this.orders.push({ key, ascending: options?.ascending !== false });
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  range(start: number, end: number) {
    this.offset = start;
    this.max = end - start + 1;
    return this;
  }
  single() {
    this.cardinality = "one";
    return this as unknown as LocalQuery<Row>;
  }
  maybeSingle() {
    this.cardinality = "maybe";
    return this as unknown as LocalQuery<Row | null>;
  }
  insert(input: Row | Row[]) {
    this.operation = "insert";
    this.values = Array.isArray(input) ? input : [input];
    return this;
  }
  upsert(input: Row) {
    this.operation = "upsert";
    this.values = [input];
    return this;
  }
  update(input: Row) {
    this.operation = "update";
    this.values = [input];
    return this;
  }
  delete() {
    this.operation = "delete";
    return this;
  }
  then<R = Result<T>, U = never>(
    resolve?: ((value: Result<T>) => R | PromiseLike<R>) | null,
    reject?: ((reason: unknown) => U | PromiseLike<U>) | null,
  ): PromiseLike<R | U> {
    this.cached ??= Promise.resolve().then(() => {
      try {
        return this.db.transaction(() => {
          let rows = this.db
            .rows(this.table)
            .filter((r) => this.filters.every((f) => f(r)));
          if (this.operation === "insert" || this.operation === "upsert")
            rows = this.values.map((r) =>
              this.db.put(this.table, r, this.operation === "upsert"),
            );
          if (this.operation === "update")
            rows = rows.map((r) =>
              this.db.put(this.table, { ...r, ...this.values[0] }, true),
            );
          if (this.operation === "delete")
            rows.forEach((r) =>
              this.db.sql
                .prepare(`DELETE FROM ${this.table} WHERE id=?`)
                .run(r.id),
            );
          const count = rows.length;
          rows.sort((a, b) => {
            for (const o of this.orders) {
              const v = a[o.key] < b[o.key] ? -1 : a[o.key] > b[o.key] ? 1 : 0;
              if (v) return o.ascending ? v : -v;
            }
            return 0;
          });
          rows = rows
            .slice(this.offset, this.offset + this.max)
            .map((r) =>
              this.fields === "*"
                ? r
                : Object.fromEntries(
                    this.fields.split(",").map((k) => [k, r[k]]),
                  ),
            );
          if (
            (this.cardinality === "one" && rows.length !== 1) ||
            (this.cardinality === "maybe" && rows.length > 1)
          )
            throw new Error("Risorsa locale non trovata.");
          return {
            data: (this.head
              ? null
              : this.cardinality === "many"
                ? rows
                : (rows[0] ?? null)) as T,
            error: null,
            ...(this.count ? { count } : {}),
          };
        });
      } catch (e) {
        return { data: null as T, error: e as Error };
      }
    });
    return this.cached.then(resolve, reject);
  }
}
const globalLocal = globalThis as typeof globalThis & {
  siaasLocal?: LocalDatabase;
  releaseProfile?: () => void;
};
export function localDatabase() {
  if (globalLocal.siaasLocal) return globalLocal.siaasLocal;
  const directory = dataDirectory();
  const release = claimProfile(directory);
  try {
    globalLocal.releaseProfile = release;
    return (globalLocal.siaasLocal = new LocalDatabase(directory));
  } catch (error) {
    release();
    throw error;
  }
}
// Implements the small query/storage surface consumed by our existing routes.
// The query and storage surface operates entirely on local SQLite and files.
export function localClient() {
  return localDatabase();
}

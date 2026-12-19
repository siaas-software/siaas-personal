import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ActionError } from "../actions";
import { LOCAL_USER_ID } from "../runtime";
import {
  parseProjectToolPermissions,
  resolveToolPermission,
  type ToolDecision,
} from "../tool-permission-gateway";
import type { LocalDatabase } from "./database";

export const operations = [
  "projects.create",
  "projects.read",
  "projects.update",
  "projects.import",
  "assistants.create",
  "assistants.read",
  "assistants.update",
  "assistants.execute",
  "actions.read",
  "actions.select",
  "actions.assign",
  "actions.execute",
  "mcp.assign",
  "skills.read",
  "skills.assign",
  "knowledge.read",
  "knowledge.url",
  "knowledge.link",
  "knowledge.use",
] as const;
export type Operation = (typeof operations)[number];
export type Target = {
  project?: string;
  assistant?: string;
  resource?: string;
};
export type Right = Target & {
  operation: Operation;
  decision: ToolDecision;
  digest?: string;
};
export type ApplicationGrant = {
  profile: LocalDatabase;
  subject: string;
  expires: number;
  generation: number;
  rights: readonly Right[];
} & (
  | { kind: "internal" }
  | { kind: "mcp"; enabled: boolean; scopes: readonly Operation[] }
);
export type Picked = Readonly<{
  kind: "folder" | "file";
  path: string;
  root: string;
  dev: bigint;
  ino: bigint;
  rootDev?: bigint;
  rootIno?: bigint;
  digest?: string;
}>;
export type Proposal = Readonly<
  Target & {
    subject: string;
    operation: Operation;
    correlation: string;
    expires: number;
    preview: unknown;
    digest: string;
  }
>;
// Composition-root dependencies only. No wire format or ambient local privileges.
export type Authority = {
  current: () => ApplicationGrant | undefined;
  approve?: (
    proposal: Proposal,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  resource?: (
    id: string,
    project?: string,
    assistant?: string,
  ) => Picked | undefined;
};
export type Control = {
  requestId: string;
  expectedRevision?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
};
export class ApplicationError extends ActionError {
  constructor(
    public readonly code:
      | "denied"
      | "approval_required"
      | "invalid_input"
      | "stale"
      | "duplicate"
      | "cancelled"
      | "timeout"
      | "unsupported"
      | "failed",
    status = 403,
  ) {
    super(status, code);
  }
}
export function deny(): never {
  throw new ApplicationError("denied");
}
const hash = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const appId = z.string().uuid();
const controls = z.strictObject({
  requestId: appId,
  expectedRevision: z.number().int().nonnegative().optional(),
  timeoutMs: z.number().int().min(1).max(240000).optional(),
  signal: z.instanceof(AbortSignal).optional(),
});
export function revision(db: LocalDatabase, project?: string) {
  return project
    ? Number(
        db.sql
          .prepare("SELECT revision FROM approval_revisions WHERE project_id=?")
          .get(project)?.revision ?? 0,
      )
    : 0;
}
export function migrateApplicationAudit(db: LocalDatabase) {
  db.transaction(() => {
    if (db.sql.prepare("PRAGMA user_version").get()?.user_version !== 15)
      throw Error("Unexpected application schema.");
    db.sql.exec(`CREATE TABLE application_events(
 sequence INTEGER PRIMARY KEY, correlation TEXT NOT NULL, actor TEXT NOT NULL,
 operation TEXT NOT NULL, scope_key TEXT NOT NULL, state TEXT NOT NULL,
 request_key TEXT UNIQUE, created INTEGER NOT NULL
 ) STRICT;
 CREATE INDEX application_correlation ON application_events(correlation);
 CREATE TRIGGER application_events_immutable BEFORE UPDATE ON application_events
 BEGIN SELECT RAISE(ABORT,'Immutable application event'); END;
 CREATE TRIGGER application_events_keep BEFORE DELETE ON application_events
 BEGIN SELECT RAISE(ABORT,'Immutable application event'); END;
 PRAGMA user_version=16;`);
  });
}
type State =
  | "denied"
  | "pending"
  | "started"
  | "completed"
  | "failed"
  | "cancelled"
  | "timeout"
  | "duplicate"
  | "stale";
function audit(
  db: LocalDatabase,
  operation: Operation,
  target: Target,
  correlation: string,
) {
  const scope = hash([target.project, target.assistant, target.resource]);
  return (actor: string, state: State, key: string | null = null) => {
    const row = db.sql
      .prepare(
        `INSERT INTO application_events(correlation,actor,operation,scope_key,state,request_key,created)
 VALUES(?,?,?,?,?,?,?) ON CONFLICT(request_key) DO NOTHING`,
      )
      .run(correlation, actor, operation, scope, state, key, Date.now());
    if (!row.changes) throw new ApplicationError("duplicate", 409);
  };
}
export function owned(db: LocalDatabase, project: string, assistant?: string) {
  const p = db.get("projects", project);
  if (!p || p.tenant_id !== LOCAL_USER_ID)
    throw new ActionError(404, "Project not found.");
  if (assistant) {
    const a = db.get("assistants", assistant);
    if (!a || a.project_id !== project || a.tenant_id !== LOCAL_USER_ID)
      throw new ActionError(404, "Assistant not found.");
  }
  return p;
}
export function evaluate(
  db: LocalDatabase,
  g: ApplicationGrant | undefined,
  op: Operation,
  t: Target,
): {
  kind: ApplicationGrant["kind"];
  subject: string;
  expires: number;
  generation: number;
  ask: boolean;
} {
  if (
    !g ||
    g.profile !== db ||
    !appId.safeParse(g.subject).success ||
    !Number.isSafeInteger(g.generation) ||
    g.generation < 0 ||
    !Number.isSafeInteger(g.expires) ||
    g.expires <= Date.now() ||
    !["internal", "mcp"].includes(g.kind) ||
    !Array.isArray(g.rights) ||
    g.rights.length > 1024
  )
    deny();
  let ask = false;
  if (op === "actions.execute") {
    ask = evaluate(db, g, "assistants.execute", {
      project: t.project,
      assistant: t.assistant,
    }).ask;
  }
  const required: Operation[] =
    op === "projects.import" ? [op, "assistants.create"] : [op];
  for (const operation of required) {
    if (
      g.kind === "mcp" &&
      (g.enabled !== true ||
        !Array.isArray(g.scopes) ||
        !g.scopes.includes(operation))
    )
      deny();
    let exact = false;
    for (const r of g.rights) {
      if (
        r.operation !== operation ||
        (r.project !== undefined && r.project !== t.project) ||
        (r.assistant !== undefined && r.assistant !== t.assistant) ||
        (r.resource !== undefined && r.resource !== t.resource)
      )
        continue;
      if (r.decision !== "allow" && r.decision !== "ask") deny();
      if (r.decision === "ask") ask = true;
      if (
        r.project === t.project &&
        r.assistant === t.assistant &&
        r.resource === t.resource
      )
        exact = true;
    }
    if (!exact) deny();
  }
  if (t.project) {
    const projectPermissions = parseProjectToolPermissions(
      owned(db, t.project, t.assistant).permissions,
    );
    const checks: string[] = [...required];
    if (op === "mcp.assign") checks.push("mcp.write", t.resource!);
    if (
      [
        "knowledge.read",
        "knowledge.link",
        "knowledge.use",
        "actions.execute",
      ].includes(op)
    )
      checks.push("documents.read");
    for (const capability of checks) {
      // An explicit application grant is required even if a project rule allows it.
      if (
        capability !== "documents.read" &&
        capability !== "mcp.write" &&
        !projectPermissions.rules.some((r) => r.capability === capability)
      )
        continue;
      const policy = resolveToolPermission({
        capability,
        projectPermissions,
        registered: true,
        assistantScopeAllowed: true,
      });
      if (policy.decision === "deny") deny();
      if (policy.decision === "ask") ask = true;
    }
  } else if (op !== "projects.create") deny();
  return {
    kind: g.kind,
    subject: g.subject,
    expires: g.expires,
    generation: g.generation,
    ask,
  };
}
export type Effect = {
  guard: () => void;
  signal: AbortSignal;
  correlation: string;
  pick?: Picked;
};
export async function desktopEffect<T>(
  db: LocalDatabase,
  op: Operation,
  t: Target,
  signal: AbortSignal,
  effect: (ctx: Effect) => Promise<T>,
) {
  const correlation = randomUUID(),
    record = audit(db, op, t, correlation),
    actor = hash(["desktop", LOCAL_USER_ID]);
  const guard = () => signal.throwIfAborted();
  record(actor, "started", hash([actor, correlation]));
  try {
    guard();
    const result = await effect({ guard, signal, correlation });
    record(actor, "completed");
    return result;
  } catch (e) {
    record(
      actor,
      signal.aborted
        ? "cancelled"
        : e instanceof ActionError && [403, 404].includes(e.status)
          ? "denied"
          : "failed",
    );
    throw e;
  }
}
async function approval(
  approve: NonNullable<Authority["approve"]>,
  proposal: Proposal,
  signal: AbortSignal,
  user?: AbortSignal,
) {
  let abort = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    abort = () =>
      reject(
        new ApplicationError(user?.aborted ? "cancelled" : "timeout", 408),
      );
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    if (
      (await Promise.race([cancelled, approve(proposal, signal)])) !==
      proposal.digest
    )
      deny();
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
export async function invocation<T>(
  db: LocalDatabase,
  authority: Authority,
  op: Operation,
  t: Target,
  input: unknown,
  control: Control,
  effect: (ctx: Effect) => Promise<T>,
) {
  const parsed = controls.safeParse(control);
  if (!parsed.success || !operations.includes(op))
    throw new ApplicationError("invalid_input", 400);
  const {
    requestId,
    expectedRevision,
    signal: user,
    timeoutMs: ms = 30000,
  } = parsed.data;
  const deadline = Date.now() + ms,
    timer = AbortSignal.timeout(ms);
  const signal = user ? AbortSignal.any([user, timer]) : timer;
  const correlation = randomUUID(),
    record = audit(db, op, t, correlation);
  let actor = "unknown";
  function checkTime() {
    if (user?.aborted) throw new ApplicationError("cancelled", 409);
    if (timer.aborted || Date.now() >= deadline)
      throw new ApplicationError("timeout", 408);
  }
  function current() {
    checkTime();
    const g = authority.current();
    if (
      actor === "unknown" &&
      g?.profile === db &&
      appId.safeParse(g.subject).success
    )
      actor = hash([g.kind, g.subject]);
    const policy = evaluate(db, g, op, t);
    if (op === "mcp.assign" || op === "skills.assign") {
      const digest = (input as { digest: string }).digest;
      for (const right of g!.rights) {
        if (
          right.operation === op &&
          right.project === t.project &&
          right.assistant === t.assistant &&
          right.resource === t.resource &&
          (op === "mcp.assign" ||
            g!.kind === "mcp" ||
            right.digest !== undefined) &&
          right.digest !== digest
        )
          deny();
      }
    }
    const rev = revision(db, t.project);
    if (t.project && !op.endsWith(".read") && expectedRevision !== rev)
      throw new ApplicationError("stale", 409);
    let pick: Picked | undefined;
    if (op === "knowledge.link") {
      const item =
        t.resource && authority.resource?.(t.resource, t.project, t.assistant);
      if (!item) deny();
      pick = Object.freeze({ ...item });
    }
    const binding =
      pick &&
      hash([
        pick.kind,
        pick.path,
        pick.root,
        String(pick.dev),
        String(pick.ino),
        String(pick.rootDev),
        String(pick.rootIno),
        pick.digest,
      ]);
    return { policy, pick, identity: hash([policy, rev, binding]) };
  }
  try {
    const { policy, pick, identity } = current();
    const until = Math.min(deadline, policy.expires, Date.now() + 60000);
    const guard = () => {
      if (current().identity !== identity)
        throw new ApplicationError("stale", 409);
      if (policy.ask && Date.now() >= until) deny();
    };
    if (policy.ask) {
      record(actor, "pending");
      if (!authority.approve) throw new ApplicationError("approval_required");
      const proposal = Object.freeze({
        ...t,
        subject: policy.subject,
        operation: op,
        correlation,
        expires: until,
        preview: structuredClone(input),
        digest: hash([identity, op, t, input, correlation, requestId, until]),
      });
      await approval(
        authority.approve,
        proposal,
        AbortSignal.any([
          signal,
          AbortSignal.timeout(Math.max(0, until - Date.now())),
        ]),
        user,
      );
    }
    // Commit before dispatch. An ambiguous crash never automatically repeats a write.
    db.transaction(() => {
      guard();
      record(actor, "started", hash([actor, requestId.toLowerCase()]));
    });
    guard();
    const result = await effect({ guard, signal, correlation, pick });
    if (op.endsWith(".read")) guard();
    checkTime();
    record(actor, "completed");
    return { correlation, revision: revision(db, t.project), result };
  } catch (e) {
    const err =
      e instanceof ApplicationError
        ? e
        : e instanceof ActionError && [403, 404].includes(e.status)
          ? new ApplicationError("denied")
          : new ApplicationError("failed", 409);
    const c = err.code;
    record(
      actor,
      c === "cancelled" ||
        c === "timeout" ||
        c === "duplicate" ||
        c === "stale" ||
        c === "failed"
        ? c
        : "denied",
    );
    throw err;
  }
}

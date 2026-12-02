import { mediaAuthorizationEpoch } from "./media-authorization";
import { MediaFailure } from "../media-diagnostics";
import { randomUUID } from "node:crypto";
import { ActionError } from "../actions";
import { LOCAL_USER_ID } from "../runtime";
import { resolveToolPermission } from "../tool-permission-gateway";
import type { LocalDatabase } from "./database";
import {
  ExecutionEventStore,
  type ExecutionEventKind,
} from "./execution-events";
import { waitForApproval } from "./operation-approval";

const operations = {
  list_sources: "documents.read",
  search_documents: "documents.read",
  read_document: "documents.read",
  retrieve_sources: "documents.read",
  inspect_datasets: "datasets.query",
  plan_dataset_query: "datasets.query",
  query_datasets: "datasets.query",
  calculate_dataset: "datasets.query",
  create_report: "reports.create",
  media_generate:"media.image.generate",
  media_process: "media.process",
  mcp_call: "mcp.write",
} as const;
export type NativeOperation = keyof typeof operations;
export type ToolTrace = {
  projectId: string;
  sessionId: string;
  traceId: string;
  parentTraceId?: string;
};

export async function runNativeOperation<T>(
  db: LocalDatabase,
  assistantId: string,
  trace: ToolTrace | undefined,
  signal: AbortSignal,
  operation: NativeOperation,
  parameters: object,
  execute: (revalidate: () => void, operationSignal: AbortSignal) => T | Promise<T>,
  external?: { capability: string; assigned: () => boolean },
  resourceAllowed?: () => boolean,
): Promise<T> {
  signal.throwIfAborted();
  const scope = {
    ...(trace ?? {
      projectId: db.get("assistants", assistantId)?.project_id,
      traceId: randomUUID(),
      sessionId: randomUUID(),
    }),
    assistantId,
  };
  const capability = operations[operation];
  if ((operation === "mcp_call") !== Boolean(external)) throw new ActionError(403,"Invalid tool registration.");
  if ((operation === "media_process" || operation === "media_generate") !== Boolean(resourceAllowed)) throw new ActionError(403,"Missing media scope.");
  function policy() {
    const project = db.get("projects", scope.projectId);
    const assistant = db.get("assistants", assistantId);
    const member =
      project?.tenant_id === LOCAL_USER_ID &&
      assistant?.tenant_id === LOCAL_USER_ID &&
      assistant.project_id === scope.projectId;
    if (!member)
      throw new ActionError(403, "Assistant or project unavailable.");
    const permissions=project.permissions;
    const categoryDenied = permissions?.rules?.some((r: { capability:string; decision:string }) => r.capability === capability && r.decision === "deny");
    const exact=external && !categoryDenied && permissions?.rules?.some((r:{capability:string})=>r.capability===external.capability);
    return resolveToolPermission({
      capability: exact ? external!.capability : capability,
      registered: Object.hasOwn(operations, operation),
      assistantScopeAllowed: member && (!resourceAllowed || resourceAllowed()) && (!external || external.assigned()),
      projectPermissions: project.permissions,
    });
  }
  const isMedia = operation === "media_process" || operation === "media_generate";
  const revision = () => isMedia ? mediaAuthorizationEpoch(db, capability, scope.projectId, assistantId, LOCAL_USER_ID) :
    db.sql
      .prepare("SELECT revision FROM approval_revisions WHERE project_id=?")
      .get(scope.projectId)?.revision ?? 0;
  const { decision, originalRevision } = db.transaction(() => ({
    decision: policy(),
    originalRevision: revision(),
  }));
  const store = new ExecutionEventStore(db);
  const audit = (kind: ExecutionEventKind, failure?: MediaFailure) =>
    store.append({
      ...scope,
      kind,
      assistantId:
        db.get("assistants", assistantId)?.project_id === scope.projectId
          ? assistantId
          : null,
      details: { tool_key: capability, ...(failure && { reason_code: failure.reason }), ...(failure?.backendExit != null && { backend_exit: failure.backendExit }), ...(failure?.workerExit != null && { worker_exit: failure.workerExit }) },
    });
  store.append({
    ...scope,
    kind: "tool.permission_checked",
    details: {
      permission: decision.decision,
      reason_code: decision.reason,
      tool_key: capability,
    },
  });
  if (decision.decision === "deny")
    throw new ActionError(403, "Tool operation denied.");
  const snapshot = JSON.stringify(parameters);
  const revoked = new AbortController();
  const operationSignal = isMedia ? AbortSignal.any([signal, revoked.signal]) : signal;
  function revalidate() {
    operationSignal.throwIfAborted();
    try {
      if (policy().decision !== decision.decision || originalRevision !== revision() || JSON.stringify(parameters) !== snapshot)
        throw new ActionError(403, "Operation authorization changed.");
    } catch (error) {
      if (!isMedia) throw error;
      revoked.abort(new MediaFailure("media-revoked"));
      throw revoked.signal.reason;
    }
  }
  if (decision.decision === "ask") {
    if (!trace) throw new ActionError(403, "User approval required.");
    audit("approval.requested");
    const deadline = Date.now() + 60_000;
    let outcome = await waitForApproval(
      db,
      scope,
      assistantId,
      operation,
      snapshot,
      signal,
      () => {
        try {
          revalidate();
          return true;
        } catch {
          return false;
        }
      },
    ).catch((error: unknown) => {
      audit(signal.aborted ? "approval.cancelled" : "approval.invalidated");
      throw error;
    });
    if (outcome === "approved") {
      if (Date.now() >= deadline) outcome = "expired";
      else
        try {
          revalidate();
        } catch {
          outcome = signal.aborted ? "cancelled" : "invalidated";
        }
    }
    // If the assistant moved while waiting, log the outcome only in the original project view.
    const stillMember =
      db.get("assistants", assistantId)?.project_id === scope.projectId;
    store.append({
      ...scope,
      assistantId: stillMember ? assistantId : null,
      kind: `approval.${outcome}`,
      details: { tool_key: capability },
    });
    if (outcome !== "approved")
      throw new ActionError(403, "Approval " + outcome + ".");
  }
  revalidate();
  audit("tool.started");
  // Observe only while this operation is active; no shared scheduler/executor.
  // Scoped monotonic epochs detect transient revocations in other DB connections.
  const observer = isMedia ? setInterval(() => {
    if (operationSignal.aborted) return;
    try { revalidate(); } catch { revoked.abort(new MediaFailure("media-revoked")); }
  }, 25) : undefined;
  try {
    const result = await execute(revalidate, operationSignal);
    // Artifact-producing callbacks already perform this check inside the commit
    // transaction; never emit success for an uncommitted stale operation.
    audit("tool.completed");
    return result;
  } catch (error) {
    const revocation = revoked.signal.aborted || (error instanceof MediaFailure && error.reason === "media-revoked");
    const failure = revocation
      ? new MediaFailure("media-revoked", error instanceof MediaFailure ? error.workerExit : undefined, error instanceof MediaFailure ? error.backendExit : undefined)
      : error;
    audit(revocation ? "tool.revoked" : signal.aborted ? "tool.cancelled" : "tool.failed", failure instanceof MediaFailure ? failure : undefined);
    throw failure;
  } finally {
    if (observer) clearInterval(observer);
  }
}

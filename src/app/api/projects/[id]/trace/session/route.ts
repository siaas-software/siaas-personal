import { z } from "zod";
import { fail, HttpError, jsonBody, localWorkspace, uuid } from "@/lib/http";
import { SessionSnapshots } from "@/lib/local/session-snapshots";

type Route = { params: Promise<{ id: string }> };
const scope = z.object({ assistant: uuid, session: uuid }).strict();

async function session(req: Request, route: Route, compact: boolean) {
  try {
    const { db, tenantId } = await localWorkspace(req);
    const projectId = uuid.parse((await route.params).id);
    const { assistant: assistantId, session: sessionId } = scope.parse(
      compact ? await jsonBody(req, 1024) : Object.fromEntries(new URL(req.url).searchParams),
    );
    const project = db.get("projects", projectId);
    const assistant = db.get("assistants", assistantId);
    if (project?.tenant_id !== tenantId || assistant?.tenant_id !== tenantId ||
        assistant.project_id !== projectId)
      throw new HttpError(404, "Session not found.");
    const owner = { projectId, assistantId, sessionId };
    const snapshots = new SessionSnapshots(db);
    const result = compact ? snapshots.compact(owner, req.signal) : snapshots.inspect(owner);
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return fail(error);
  }
}

export function GET(req: Request, route: Route) {
  return session(req, route, false);
}

export function POST(req: Request, route: Route) {
  return session(req, route, true);
}

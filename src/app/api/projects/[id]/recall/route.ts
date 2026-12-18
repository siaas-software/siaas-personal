import { z } from "zod";
import { fail, HttpError, jsonBody, localWorkspace, uuid } from "@/lib/http";
import { recallHistory, RecallScopeError, setRecallGrant } from "@/lib/local/historical-recall";

type Route = { params: Promise<{ id: string }> };
const scope = z.object({ assistant: uuid, session: uuid });
const search = scope.extend({ query: z.string().trim().min(1).max(256) }).strict();
const grant = scope.extend({ recipient: uuid, confirmed: z.literal(true) }).strict();
const headers = { "Cache-Control": "private, no-store" };

// Only the authenticated local desktop owner can administer grants. Search
// always derives eligible sources from the current conversation and live grants.
async function handle(req: Request, route: Route) {
  try {
    const { db } = await localWorkspace(req);
    const projectId = uuid.parse((await route.params).id);
    const input = await jsonBody(req, 2048);
    const body = req.method === "POST" ? search.parse(input) : grant.parse(input);
    const owner = { projectId, assistantId: body.assistant, sessionId: body.session };
    req.signal.throwIfAborted();
    if ("query" in body)
      return Response.json(recallHistory(db, owner, body.query, req.signal), { headers });
    setRecallGrant(db, owner, body.recipient, req.method === "PUT");
    return new Response(null, { status: 204, headers });
  } catch (error) {
    return fail(error instanceof RecallScopeError ? new HttpError(404, "Conversation unavailable.") : error);
  }
}

export { handle as POST, handle as PUT, handle as DELETE };

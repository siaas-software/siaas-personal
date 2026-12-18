import { z } from "zod";
import { fail, HttpError, jsonBody, localWorkspace, uuid } from "@/lib/http";
import {
  manageConversation,
  RecallScopeError,
  SessionBusy,
  TranscriptLimit,
} from "@/lib/local/historical-recall";

const scope = z.object({ assistant: uuid, project: uuid });
async function handle(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { db } = await localWorkspace(req);
    const { assistant, project } =
      req.method === "GET"
        ? scope.strict().parse(Object.fromEntries(new URL(req.url).searchParams))
        : scope
            .extend({ confirmed: z.literal(true) })
            .strict()
            .parse(await jsonBody(req, 1024));
    const sessionId = uuid.parse((await params).id);
    req.signal.throwIfAborted();
    const data = manageConversation(
      db,
      { sessionId, assistantId: assistant, projectId: project },
      req.method === "GET" ? "inspect" : req.method === "POST" ? "backup" : "delete",
    );
    return Response.json(data, {
      headers: {
        "Cache-Control": "private, no-store",
        ...(req.method === "POST" ? { "Content-Disposition": "attachment; filename=conversation.json" } : {}),
      },
    });
  } catch (error) {
    if (error instanceof RecallScopeError) return fail(new HttpError(404, "Conversation unavailable."));
    if (error instanceof SessionBusy) return fail(new HttpError(409, "Conversation in use."));
    if (error instanceof TranscriptLimit) return fail(new HttpError(413, "Transcript too large."));
    return fail(error);
  }
}
export { handle as GET, handle as POST, handle as DELETE };

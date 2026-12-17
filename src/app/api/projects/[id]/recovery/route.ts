import { z } from "zod";
import { localWorkspace, fail, HttpError, jsonBody, uuid } from "@/lib/http";
import { inspectRecovery } from "@/lib/local/execution-recovery";

export const runtime = "nodejs";

// Local inspection and stale-writer reconciliation only. No replay verb.
async function inspect(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db } = await localWorkspace(req);
    const project = uuid.parse((await params).id);
    const { session, assistant } = z
      .object({ session: uuid, assistant: uuid.optional() })
      .strict()
      .parse(req.method === "GET" ? Object.fromEntries(new URL(req.url).searchParams) : await jsonBody(req, 1000));
    const view = inspectRecovery(db, project, session, assistant, req.signal, req.method === "POST");
    if (!view)
      throw new HttpError(
        404,
        "Session unavailable / Sessione non disponibile.",
      );
    return Response.json(view, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return fail(error);
  }
}

export { inspect as GET, inspect as POST };

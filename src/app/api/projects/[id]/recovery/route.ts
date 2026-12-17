import { z } from "zod";
import { inspectWorkspace, localWorkspace, fail, HttpError, jsonBody, uuid } from "@/lib/http";
import { inspectRecovery } from "@/lib/local/execution-recovery";

export const runtime = "nodejs";

// Local inspection and stale-writer reconciliation only. No replay verb.
async function inspect(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const writer = req.method === "POST" ? await localWorkspace(req) : null;
    const project = uuid.parse((await params).id);
    const { session, assistant } = z
      .object({ session: uuid, assistant: uuid.optional() })
      .strict()
      .parse(
        req.method !== "POST" ? Object.fromEntries(new URL(req.url).searchParams) : await jsonBody(req, 1000),
      );
    const view = writer
      ? inspectRecovery(writer.db, project, session, assistant, req.signal)
      : await inspectWorkspace(req, (db) =>
          inspectRecovery(db, project, session, assistant, req.signal, false),
        );
    if (!view) throw new HttpError(404, "Session unavailable / Sessione non disponibile.");
    return Response.json(view, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return fail(error);
  }
}

export { inspect as GET, inspect as POST };

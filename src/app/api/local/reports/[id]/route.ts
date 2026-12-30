import { messageResult } from "@/lib/local/execution-recovery";
import { localWorkspace, fail, HttpError, uuid } from "@/lib/http";
import { isDesktop } from "@/lib/runtime";
import type { AgentArtifact } from "@/lib/catalog";
export const runtime = "nodejs";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    if (!isDesktop()) throw new HttpError(404, "Solo desktop.");
    const { db, tenantId } = await localWorkspace(req);
    const id = uuid.parse((await params).id);
    const conversation = uuid.parse(
      new URL(req.url).searchParams.get("conversation"),
    );
    const artifact = db.transaction(() => {
      const session = db.get("conversations", conversation);
      const assistant = session && db.get("assistants", session.assistant_id);
      if (
        !session ||
        session.tenant_id !== tenantId ||
        !assistant ||
        assistant.tenant_id !== tenantId
      )
        return;
      const candidates = db.sql
        .prepare(
          `
        SELECT body FROM messages WHERE conversation_id=? AND assistant_id=? AND tenant_id=?
        AND json_extract(body,'$.role')='assistant'
        AND EXISTS(SELECT 1 FROM json_each(body,'$.artifacts') a WHERE json_extract(a.value,'$.id')=?)
        LIMIT 2`,
        )
        .all(conversation, assistant.id, tenantId, id);
      if (candidates.length !== 1) return;
      return messageResult(
        db,
        JSON.parse(String(candidates[0].body)),
        assistant,
      ).artifacts?.find((item: AgentArtifact) => item.id === id);
    }, true);
    if (!artifact) throw new HttpError(404, "Report non trovato.");
    const filename =
      artifact.title
        .replace(/[^\p{L}\p{N} _-]/gu, "")
        .trim()
        .slice(0, 80) || "report";
    return new Response(artifact.content, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename + ".md")}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return fail(error);
  }
}

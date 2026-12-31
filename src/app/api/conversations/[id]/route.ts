import { messageResult } from "@/lib/local/execution-recovery";
import { localWorkspace, fail, uuid, HttpError } from "@/lib/http";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, tenantId } = await localWorkspace(req);
    const id = uuid.parse((await params).id);
    const c = db.get("conversations", id);
    const assistant = c && db.get("assistants", c.assistant_id);
    if (
      !c ||
      c.tenant_id !== tenantId ||
      !assistant ||
      assistant.tenant_id !== tenantId
    )
      throw new HttpError(404, "Conversazione non trovata.");
    // Read the latest turn even for long chats. Cursors are message identities
    // scoped to this conversation. No cross-chat cursor or unbounded offset.
    const query = new URL(req.url).searchParams;
    const before = uuid.optional().parse(query.get("before") ?? undefined);
    const binding = [id, c.assistant_id, tenantId] as const;
    const owner = "conversation_id=? AND assistant_id=? AND tenant_id=?";
    const cursor =
      before &&
      db.sql
        .prepare(`SELECT rowid FROM messages WHERE id=? AND ${owner}`)
        .get(before, ...binding);
    if (before && !cursor) throw new HttpError(404, "Messaggio non trovato.");
    const limit = query.get("page") === "recent" ? 100 : 500;
    return db.transaction(() => {
      const page = db.sql
        .prepare(
          `SELECT body FROM messages WHERE ${owner}
      AND rowid < ? ORDER BY rowid DESC LIMIT ?`,
        )
        .all(
          ...binding,
          cursor ? cursor.rowid : Number.MAX_SAFE_INTEGER,
          limit + 1,
        );
      const messages = page
        .slice(0, limit)
        .reverse()
        .map(({ body }) => {
          const row = JSON.parse(String(body));
          if (
            row.tenant_id !== tenantId ||
            row.assistant_id !== c.assistant_id ||
            row.conversation_id !== id
          )
            throw new HttpError(404, "Messaggio non trovato.");
          return messageResult(db, row, assistant);
        });
      return Response.json(
        {
          conversation: { id, assistant_id: c.assistant_id },
          messages,
          before: page.length > limit ? messages[0].id : null,
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }, true);
  } catch (error) {
    return fail(error);
  }
}

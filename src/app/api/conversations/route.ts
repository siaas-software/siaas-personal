import { localWorkspace, fail, jsonBody, uuid } from "@/lib/http";
import { z } from "zod";
export async function GET(req: Request) {
  try {
    const { db, tenantId } = await localWorkspace(req);
    const id = uuid.parse(new URL(req.url).searchParams.get("assistant"));
    const { data, error } = await db
      .from("conversations")
      .select("id,title,created_at")
      .eq("assistant_id", id)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    const assistant = db.get("assistants", id);
    if (!assistant || assistant.tenant_id !== tenantId) return Response.json([]);
    // A title contains the first prompt. Do not return old project titles after a move.
    const first = db.sql.prepare(
      "SELECT json_extract(body,'$.chat_project_revision') AS revision FROM messages WHERE conversation_id=? AND assistant_id=? AND tenant_id=? ORDER BY rowid LIMIT 1",
    );
    const visible = assistant.legacy_transcript_detached
      ? data.filter((item) => first.get(item.id,id,tenantId)?.revision === assistant.project_revision)
      : data;
    return Response.json(visible, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return fail(error);
  }
}
export async function POST(req: Request) {
  try {
    const { db, tenantId } = await localWorkspace(req);
    const { assistant_id } = z
      .object({ assistant_id: uuid })
      .parse(await jsonBody(req));
    const { data, error } = await db
      .from("conversations")
      .insert({ assistant_id, tenant_id: tenantId })
      .select("id")
      .single();
    if (error) throw error;
    return Response.json(data, { status: 201 });
  } catch (error) {
    return fail(error);
  }
}

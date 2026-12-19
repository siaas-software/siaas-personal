import { desktopApplication } from "@/lib/local/application";
import { removeAssistantFiles } from "@/lib/delete-resource";
import { localWorkspace, fail, HttpError, jsonBody, uuid } from "@/lib/http";
import { desktopAssistantSchema } from "@/lib/validation";
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db } = await localWorkspace(req);
    const id = uuid.parse((await params).id);

    const fields = desktopAssistantSchema.parse(await jsonBody(req));
    const project = db.get("assistants", id)?.project_id;
    if (!project) throw new HttpError(404, "Assistente non trovato.");
    return Response.json(
      await desktopApplication(db, req).updateAssistant({
        project,
        assistant: id,
        fields,
      }),
    );
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, tenantId } = await localWorkspace(req);
    const id = uuid.parse((await params).id);
    const { data: assistant, error } = await db
      .from("assistants")
      .select("id")
      .eq("id", id)
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) throw error;
    if (!assistant) throw new HttpError(404, "Assistente non trovato.");
    await removeAssistantFiles(db, tenantId, id);
    const { error: deleteError } = await db
      .from("assistants")
      .delete()
      .eq("id", id)
      .eq("tenant_id", tenantId);
    if (deleteError) throw deleteError;
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error);
  }
}

import { desktopApplication } from "@/lib/local/application";
import { removeProjectFiles } from "@/lib/delete-resource";
import { localWorkspace, fail, HttpError, jsonBody, uuid } from "@/lib/http";
import { ProjectOrchestrationError } from "@/lib/project-orchestration";
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db } = await localWorkspace(req);
    const { name, description, color, orchestration } =
      (await jsonBody(req)) ?? {};
    const project = uuid.parse((await params).id);
    return Response.json(
      await desktopApplication(db, req).updateProject({
        project,
        name,
        ...(description !== undefined ? { description } : {}),
        ...(color !== undefined ? { color } : {}),
        ...(orchestration !== undefined ? { orchestration } : {}),
      }),
    );
  } catch (error) {
    if (error instanceof ProjectOrchestrationError)
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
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
    const { data: project, error } = await db
      .from("projects")
      .select("id")
      .eq("id", id)
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) throw error;
    if (!project) throw new HttpError(404, "Progetto non trovato.");
    const { listServers, disconnectServer } =
      await import("@/lib/local/mcp/registry");
    await Promise.all(
      listServers(db, id).map((server) => disconnectServer(db, id, server.id)),
    );
    await removeProjectFiles(db, tenantId, id);
    const { error: deleteError } = await db
      .from("projects")
      .delete()
      .eq("id", id)
      .eq("tenant_id", tenantId);
    if (deleteError) throw deleteError;
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error);
  }
}

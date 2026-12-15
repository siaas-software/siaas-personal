import { executionPreferences } from "@/lib/catalog";
import { version } from "../../../../package.json";
import { isDesktop } from "@/lib/runtime";
import { localWorkspace, fail, HttpError, jsonBody } from "@/lib/http";
import { ollamaStatus } from "@/lib/ollama";
import { z } from "zod";
// Keep legacy fields on disk and omit them from workspace responses.
function publicWorkspace(row: Record<string, unknown> | null) {
  if (!row) return row;
  const { media_settings, media_revision, ...visible } = row;
  return visible;
}

export async function GET() {
  try {
    const { db, tenantId } = await localWorkspace();
    const { data: workspace, error } = await db
      .from("workspaces")
      .select("*")
      .eq("id", tenantId)
      .maybeSingle();
    if (error) throw error;
    const { data: projects, error: pError } = await db
      .from("projects")
      .select("*")
      .order("created_at", { ascending: false });
    if (pError) throw pError;
    const { data: assistants, error: aError } = await db
      .from("assistants")
      .select("*")
      .order("created_at", { ascending: false });
    if (aError) throw aError;
    const { data: usage, error: uError } = await db
      .from("messages")
      .select("input_tokens,output_tokens")
      .eq("role", "assistant")
      .eq("status", "complete")
      .gte(
        "created_at",
        new Date(
          new Date().getFullYear(),
          new Date().getMonth(),
          1,
        ).toISOString(),
      )
      .limit(10000);
    if (uError) throw uError;
    const runtime = await ollamaStatus();
    return Response.json(
      {
        desktop: isDesktop(),
        version,
        workspace: publicWorkspace(workspace),
        projects,
        assistants,
        models: runtime.models,
        runtime,
        tokens:
          usage?.reduce((n, m) => n + m.input_tokens + m.output_tokens, 0) ?? 0,
        aiReady: runtime.embeddingReady,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return fail(error);
  }
}
export async function POST(req: Request) {
  try {
    const { db, tenantId } = await localWorkspace(req);
    const { name } = z
      .object({ name: z.string().trim().min(1).max(100) })
      .strict()
      .parse(await jsonBody(req));
    const { data, error } = await db
      .from("workspaces")
      .update({ name })
      .eq("id", tenantId)
      .select()
      .single();
    if (error)
      throw new HttpError(400, "Impossibile salvare lo spazio di lavoro.");
    return Response.json(publicWorkspace(data));
  } catch (error) {
    return fail(error);
  }
}

// A narrow patch keeps model assignment, unrelated settings and legacy data intact.
export async function PATCH(req: Request) {
  try {
    const { db, tenantId } = await localWorkspace(req);
    const input = z
      .union([
        z.object({ execution: z.enum(executionPreferences) }).strict(),
        z
          .object({
            assistantId: z.string().uuid(),
            execution: z.enum(executionPreferences).nullable(),
          })
          .strict(),
      ])
      .parse(await jsonBody(req, 1024));
    const scoped = "assistantId" in input;
    const table = scoped ? "assistants" : "workspaces";
    const id = scoped ? input.assistantId : tenantId;
    db.transaction(() => {
      const row = db.get(table, id);
      if (!row || (scoped && row.tenant_id !== tenantId))
        throw new HttpError(404, "Assistant or workspace unavailable.");
      db.put(table, { ...row, execution: input.execution }, true);
    });
    return Response.json(input);
  } catch (error) {
    return fail(error);
  }
}

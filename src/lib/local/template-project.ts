import type { LocalDatabase } from "./database";
import { LOCAL_USER_ID } from "../runtime";
import { requestsRetiredMedia, templateProjectSchema, materializeTemplateOrchestration } from "../templates";
import { registerWebSource } from "./web-knowledge";

// Register the complete project in one transaction before any network operation.
export function importLocalTemplate(
  db: LocalDatabase,
  input: unknown,
  projectId?: string,
  templateId?: string,
  revalidate?: () => void,
) {
  const config = templateProjectSchema.parse(input);
  if (requestsRetiredMedia(config)) throw new Error("Unsupported media template.");
  const result = db.transaction(() => {
    revalidate?.();
    const existing = projectId ? db.get("projects", projectId) : null;
    if (projectId && !existing) throw new Error("Project not found.");
    if (
      existing &&
      db.rows("assistants").some((a) => a.project_id === projectId)
    )
      throw new Error(
        "Import into an empty project to preserve existing assistants.",
      );
    // Projects store the resolved hex only, so later palette selection remains independent.
    const { assistants, palette: _palette, orchestration: _orchestration, ...fields } = config;
    const project = db.put(
      "projects",
      {
        ...(existing ?? {}),
        ...fields,
        tenant_id: LOCAL_USER_ID,
        template_id: templateId ?? existing?.template_id ?? null,
      },
      !!existing,
    );
    const documents: string[] = [];
    const assistantIds: string[] = [];
    for (const { sources, model: _model, ...fields } of assistants) {
      const assistant = db.put("assistants", {
        ...fields,
        tenant_id: LOCAL_USER_ID,
        project_id: project.id,
        model_id: null,
      });
      assistantIds.push(assistant.id);
      for (const url of sources)
        documents.push(registerWebSource(db, assistant.id, url).id);
    }
    const configuredProject = db.put("projects", {
      ...project,
      ...(config.requested_tools ? { requested_tool_assistant_ids: assistantIds } : {}),
      orchestration: materializeTemplateOrchestration(config.orchestration, assistantIds),
    }, true);
    return { project: configuredProject, documents, assistantIds };
  });
  result.assistantIds.forEach((id) => db.syncKnowledgeFiles(id));
  return result;
}

export function localAssistantSources(
  db: LocalDatabase,
  assistantId: string,
): string[] {
  return db
    .rows("documents")
    .filter((d) => d.assistant_id === assistantId && d.source_url)
    .map((d) => d.source_url);
}

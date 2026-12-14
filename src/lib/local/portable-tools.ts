import { createHash } from "node:crypto";
import { LOCAL_USER_ID } from "../runtime";
import { retiredCapability } from "../tool-permission-gateway";
import { retiredActionDigests } from "../templates";
import type { TemplateProject, McpRequest } from "../templates";
import { listActions } from "./actions";
import type { LocalDatabase } from "./database";

export function portableTools(
  db: LocalDatabase,
  id: string,
  assistants: string[],
): TemplateProject["requested_tools"] {
  const project = db.get("projects", id);
  if (project?.tenant_id !== LOCAL_USER_ID)
    throw new Error("Project unavailable.");
  const actions = listActions(db)
    .filter((a) => project.action_ids?.includes(a.id))
    .map(actionReference);
  const rules = project.permissions?.rules ?? [];
  const rows = db.sql
    .prepare(
      `SELECT s.id, json_extract(s.package,'$.slug') AS name,
    json_extract(s.package,'$.digest') AS digest, a.assistant_id
    FROM project_skills s LEFT JOIN assistant_skills a ON a.skill_id=s.id
    WHERE s.project_id=? ORDER BY s.name,a.assistant_id`,
    )
    .all(id);
  const bySkill = new Map<
    string,
    { name: string; digest: string; assistant_indices: number[] }
  >();
  for (const row of rows) {
    const key = String(row.id);
    const skill = bySkill.get(key) ?? {
      name: String(row.name),
      digest: String(row.digest),
      assistant_indices: [],
    };
    const index = assistants.indexOf(String(row.assistant_id));
    if (index >= 0) skill.assistant_indices.push(index);
    bySkill.set(key, skill);
  }
  const requested: TemplateProject["requested_tools"] = project.requested_tools;
  const actionRefs = new Map(
    (requested?.actions ?? []).map((a) => [a.digest, a]),
  );
  for (const action of actions) actionRefs.set(action.digest, action);
  const ruleRefs = new Map(
    (requested?.rules ?? []).map((r) => [r.capability, r]),
  );
  for (const rule of rules) ruleRefs.set(rule.capability, rule);
  for (const digest of retiredActionDigests) actionRefs.delete(digest);
  for (const key of ruleRefs.keys()) if (retiredCapability(key)) ruleRefs.delete(key);

  const skillRefs = new Map<
    string,
    { name: string; digest: string; assistant_indices: number[] }
  >();
  const importedIds: string[] = project.requested_tool_assistant_ids ?? [];
  for (const skill of requested?.skills ?? []) {
    const indices = skill.assistant_indices
      .map((index) => assistants.indexOf(importedIds[index]))
      .filter((index) => index >= 0);
    skillRefs.set(skill.digest, { ...skill, assistant_indices: indices });
  }
  for (const skill of bySkill.values()) {
    const previous = skillRefs.get(skill.digest);
    skillRefs.set(skill.digest, {
      ...skill,
      assistant_indices: [
        ...new Set([
          ...(previous?.assistant_indices ?? []),
          ...skill.assistant_indices,
        ]),
      ].sort((a, b) => a - b),
    });
  }
  // Exact MCP permission keys contain a machine-specific connection identity.
  for (const capability of ruleRefs.keys())
    if (/^mcp\.[a-f0-9]{64}$/.test(capability)) ruleRefs.delete(capability);
  const mcp = new Map<string, McpRequest>();
  function include(
    server: string,
    tool: string,
    digest: string,
    indices: number[],
  ) {
    const key = JSON.stringify([server, tool, digest]);
    const existing = mcp.get(key);
    const merged = new Set([
      ...(existing?.assistant_indices ?? []),
      ...indices,
    ]);
    mcp.set(key, {
      server,
      tool,
      digest,
      assistant_indices: [...merged].sort((a, b) => a - b),
    });
  }
  for (const request of requested?.mcp ?? []) {
    const indices = request.assistant_indices
      .map((i) => assistants.indexOf(importedIds[i]))
      .filter((i) => i >= 0);
    include(request.server, request.tool, request.digest, indices);
  }
  assistants.forEach((assistantId, index) => {
    const assistant = db.get("assistants", assistantId);
    if (assistant?.tenant_id !== LOCAL_USER_ID || assistant.project_id !== id)
      return;
    for (const [capability, ref] of Object.entries(
      assistant.mcp_references ?? {},
    ) as [string, Omit<McpRequest, "assistant_indices">][]) {
      if (assistant.mcp_assignments?.[capability] === ref.digest)
        include(ref.server, ref.tool, ref.digest, [index]);
    }
  });
  if (!actionRefs.size && !ruleRefs.size && !skillRefs.size && !mcp.size)
    return undefined;
  return {
    ...(mcp.size ? { mcp: [...mcp.values()] } : {}),
    actions: [...actionRefs.values()],
    rules: [...ruleRefs.values()],
    skills: [...skillRefs.values()],
  };
}
export function actionReference(
  action: ReturnType<typeof listActions>[number],
) {
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        action.kind,
        action.name,
        action.markdown,
        action.capability ?? null,
      ]),
    )
    .digest("hex");
  return { name: action.name, digest };
}

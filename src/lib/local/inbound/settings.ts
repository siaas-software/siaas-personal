// Only the authenticated desktop receives this projection. No paths, tool
// configurations, document contents or private key material leave the store.
import type { LocalDatabase } from "../database";
import { owned } from "../application-policy";
import { projectSkills } from "../project-skills";
import { listServers } from "../mcp/registry";
import { listActions } from "../actions";
import { LOCAL_USER_ID } from "../../runtime";
import type { Client, scopes } from "./security";

export type Scope = (typeof scopes)[number];
export type Right = Client["rights"][number];
export type Resource = { id: string; label: string; digest?: string };
export type Choices = Partial<Record<Scope, Resource[]>>;
export type Status = {
  instance: "primary" | "secondary";
  running: boolean;
  shutdownPending?: boolean;
  settings: { enabled: boolean; host: string; port: number };
  revisions: readonly string[];
  calls: number;
  damaged: boolean;
  certificate: null | {
    pem: string;
    fingerprint: string;
    expires: number;
    valid: boolean;
  };
  clients: (Client & {
    id: string;
    accessUntil: number | null;
    refreshUntil: number | null;
    lastUsed: number | null;
  })[];
  pending: { id: string; client: string; scope: string }[];
};

export function options(
  db: LocalDatabase,
  project: string,
  assistant: string | undefined,
  picks: Resource[],
) {
  const row = owned(db, project, assistant);
  const choices: Choices = {};
  const selected = new Set<string>(row.action_ids ?? []);
  const actions = listActions(db);
  const skills = projectSkills(db, project);
  const assigned = actions
    .filter((a) => selected.has(a.id))
    .map((a) => ({ id: a.id, label: a.name }));
  // An empty resource list must never become an unscoped grant.
  function resources(op: Scope, items: Resource[]) {
    if (items.length) choices[op] = items;
  }
  if (!assistant) {
    choices["projects.read"] = [];
    choices["projects.update"] = [];
    choices["assistants.create"] = [];
    if (
      !db.sql
        .prepare("SELECT 1 FROM assistants WHERE project_id=? LIMIT 1")
        .get(project)
    )
      choices["projects.import"] = [];
    resources("actions.read", assigned);
    resources(
      "actions.assign",
      actions
        .filter((a) => a.kind === "builtin")
        .map((a) => ({ id: a.id, label: a.name })),
    );
    resources(
      "skills.read",
      skills.map((s) => ({ id: s.id, label: s.name })),
    );
  } else {
    choices["assistants.read"] = [];
    choices["assistants.update"] = [];
    choices["assistants.execute"] = [];
    resources(
      "actions.execute",
      assigned.filter((a) => a.id === "builtin:list-sources"),
    );
    resources(
      "skills.assign",
      skills.map((s) => ({ id: s.id, label: s.name, digest: s.digest })),
    );
    resources(
      "mcp.assign",
      listServers(db, project).flatMap((s) =>
        s.tools.map((t) => ({
          id: t.capability,
          label: s.name + " / " + t.name,
          digest: t.digest,
        })),
      ),
    );
    choices["knowledge.url"] = [];
    resources("knowledge.link", picks);
    const read: Resource[] = [],
      use: Resource[] = [];
    const ids = db.sql.prepare(
      "SELECT id FROM documents WHERE assistant_id=? AND tenant_id=?",
    );
    for (const { id } of ids.iterate(assistant, LOCAL_USER_ID)) {
      // Respect the existing folder-level visibility projection.
      const d = db.get("documents", String(id));
      if (!d || d.tenant_id !== LOCAL_USER_ID || d.assistant_id !== assistant)
        continue;
      const item = {
        id: String(id),
        label: String(d.title || d.kind)
          .split(/[\\/]/)
          .pop()!
          .slice(0, 100),
      };
      if (d.enabled !== false) read.push(item);
      if (!d.source_url) use.push(item);
    }
    resources("knowledge.read", read);
    resources("knowledge.use", use);
  }
  return choices;
}

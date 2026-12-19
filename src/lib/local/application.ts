import { z } from "zod";
import { ActionError } from "../actions";
import type { Assistant, Project } from "../catalog";
import { LOCAL_USER_ID as tenant_id, isDesktop } from "../runtime";
import { verifyLocalChatModel } from "../ollama";
import {
  parseProjectOrchestration,
  validateProjectParticipants,
} from "../project-orchestration";
import { desktopAssistantSchema } from "../validation";
import { listTemplates } from "../template-store";
import { requestsRetiredMedia, templateBundleSchema } from "../templates";
import {
  ApplicationError,
  appId as id,
  deny,
  desktopEffect,
  invocation,
  owned,
  revision,
  type Authority,
  type Control,
  type Effect,
  type Operation,
  type Target,
} from "./application-policy";
import { attachPicked } from "./application-resources";
import type { LocalDatabase } from "./database";
import { getAction, listActions } from "./actions";
import { assignSkill, installedSkill } from "./project-skills";
import { registerWebSource } from "./web-knowledge";
import { setKnowledgeUse } from "./knowledge";
import { importLocalTemplate } from "./template-project";
import {
  executeAssistantTask,
  type AssistantTaskOptions,
} from "./assistant-execution";
import { localIntent } from "./chat-router";

const scoped = { project: id },
  member = { ...scoped, assistant: id },
  resource = { ...member, resource: id };
const projectFields = {
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional(),
};
const actionId = z.string().min(1).max(128);
const assistantFields = desktopAssistantSchema
  .pick({ name: true, description: true, instructions: true, color: true })
  .strict();
const commands = {
  "projects.create": z.strictObject({
    ...projectFields,
    name: z.string().trim().max(100).optional(),
    template_id: z.string().min(1).max(180).nullable().optional(),
  }),
  "projects.read": z.strictObject(scoped),
  "projects.update": z.strictObject({
    ...scoped,
    ...projectFields,
    orchestration: z.unknown().optional(),
  }),
  "projects.import": z.strictObject({
    ...scoped,
    bundle: templateBundleSchema,
  }),
  "assistants.read": z.strictObject(member),
  "assistants.create": z.strictObject({
    ...scoped,
    fields: desktopAssistantSchema.strict(),
  }),
  "assistants.update": z.strictObject({
    ...member,
    fields: desktopAssistantSchema.strict(),
  }),
  "assistants.execute": z.strictObject({
    ...member,
    question: z.string().trim().min(1).max(1800),
    language: z.enum(["it", "en"]),
  }),
  "actions.read": z.strictObject({ ...scoped, resource: actionId }),
  "actions.select": z.strictObject({
    ...scoped,
    ids: z.array(actionId).max(100),
  }),
  "skills.read": z.strictObject({ ...scoped, resource: id }),
  "skills.assign": z.strictObject({
    ...resource,
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    enabled: z.boolean(),
  }),
  "knowledge.read": z.strictObject(resource),
  "knowledge.url": z.strictObject({
    ...member,
    url: z.string().trim().min(1).max(1500),
  }),
  "knowledge.link": z.strictObject(resource),
  "knowledge.use": z.strictObject({
    ...resource,
    kind: z.enum(["document", "folder"]),
    enabled: z.boolean(),
  }),
} satisfies Record<Operation, z.ZodType>;
type Inputs = { [K in Operation]: z.input<(typeof commands)[K]> };
type Command = {
  [K in Operation]: { type: K; data: z.output<(typeof commands)[K]> };
}[Operation];
type Row = Record<string, any>;
const desktop = Symbol("verified desktop session");
const projectView = (row: Row) => ({
  id: String(row.id),
  name: String(row.name),
  color: String(row.color),
});
const assistantView = (row: Row) => ({
  ...projectView(row),
  project_id: String(row.project_id),
});

// Preflight before Zod can strip unknown keys or reset a portable model.
const inertBundle = z.strictObject({
  format: z.literal("siaas-project-v1"),
  project: z.strictObject({
    name: z.string(),
    description: z.string().optional(),
    color: z.string().optional(),
    palette: z.string().optional(),
    assistants: z
      .array(
        z.strictObject({
          name: z.string(),
          description: z.string().optional(),
          instructions: z.string().optional(),
          model: z.null().optional(),
          sources: z.array(z.never()).max(0).optional(),
        }),
      )
      .max(50),
  }),
});
function parse(type: Operation, value: unknown, human: boolean): Command {
  if (!Object.hasOwn(commands, type)) deny();
  if (!human) {
    if (
      type === "actions.select" ||
      (type === "projects.create" &&
        (value as { template_id?: unknown })?.template_id != null) ||
      (type === "projects.update" &&
        (value as { orchestration?: unknown })?.orchestration !== undefined)
    )
      deny();
    if (type === "assistants.create" || type === "assistants.update")
      assistantFields.parse((value as { fields?: unknown })?.fields);
    if (
      type === "projects.import" &&
      !inertBundle.safeParse((value as { bundle?: unknown })?.bundle).success
    )
      deny();
  }
  const data = commands[type].parse(value);
  return { type, data } as Command;
}
async function apply(
  db: LocalDatabase,
  source: typeof desktop | Authority,
  command: Command,
  ctx: Effect,
) {
  const { guard, signal, correlation } = ctx;
  const human = source === desktop;
  const atomic = <T>(fn: () => T) =>
    db.transaction(() => {
      guard();
      return fn();
    });
  const project = (row: Row) => (human ? row : projectView(row));
  const assistant = (row: Row) => (human ? row : assistantView(row));
  switch (command.type) {
    case "projects.create": {
      const input = command.data;
      if (input.template_id) {
        if (!human) deny();
        const t = (await listTemplates(db, tenant_id)).find(
          (x) =>
            x.id === input.template_id || x.builtin_key === input.template_id,
        );
        if (!t) throw new ActionError(404, "Template non trovato.");
        if (requestsRetiredMedia(t))
          throw new ActionError(409, "Unsupported media template.");
        return importLocalTemplate(
          db,
          {
            ...t,
            name: input.name || t.name,
            description: input.description || t.description,
          },
          undefined,
          t.id,
          guard,
        );
      }
      const { name, description = "" } = input;
      if (!name) throw new ActionError(400, "Inserisci il nome del progetto.");
      return {
        project: project(
          atomic(() =>
            db.put("projects", {
              tenant_id,
              name,
              description,
              color: input.color ?? "#FFFFFF",
            }),
          ),
        ),
        documents: [] as string[],
      };
    }
    case "projects.read":
      return project(owned(db, command.data.project));
    case "projects.update": {
      const { project: p, orchestration, ...fields } = command.data;
      return atomic(() => {
        const row = owned(db, p);
        let config = {};
        if (orchestration !== undefined) {
          if (!human) deny();
          const parsed = parseProjectOrchestration(orchestration);
          validateProjectParticipants(
            row as Project,
            tenant_id,
            parsed,
            db
              .rows("assistants")
              .filter(
                (a) => a.tenant_id === tenant_id && a.project_id === p,
              ) as Assistant[],
          );
          config = { orchestration: parsed };
        }
        return project(
          db.put("projects", { ...row, ...fields, ...config }, true),
        );
      });
    }
    case "projects.import": {
      const { project: p, bundle } = command.data;
      const config = bundle.project;
      if (
        !human &&
        (config.requested_tools ||
          config.orchestration ||
          config.assistants.some((a) => a.sources.length))
      )
        deny();
      owned(db, p);
      if (
        db.sql
          .prepare("SELECT 1 FROM assistants WHERE project_id=? LIMIT 1")
          .get(p)
      )
        throw new ActionError(
          409,
          "Il progetto contiene già assistenti. Importa in un progetto vuoto per evitare sovrascritture.",
        );
      const result = importLocalTemplate(db, config, p, undefined, guard);
      return human
        ? result
        : {
            project: project(result.project),
            assistants: result.assistantIds.length,
          };
    }
    case "assistants.read": {
      const { project: p, assistant: a } = command.data;
      owned(db, p, a);
      return assistant(db.get("assistants", a)!);
    }
    case "assistants.create":
    case "assistants.update": {
      const { project: p, fields } = command.data;
      const a =
        command.type === "assistants.update"
          ? command.data.assistant
          : undefined;
      const before = revision(db, p);
      owned(db, p, a);
      if (
        human &&
        fields.model_id &&
        (!a || db.get("assistants", a)?.model_id !== fields.model_id)
      )
        await verifyLocalChatModel(fields.model_id);
      return atomic(() => {
        owned(db, p, a);
        if (before !== revision(db, p))
          throw new ApplicationError("stale", 409);
        const update = human
          ? fields
          : assistantFields.parse({
              name: fields.name,
              description: fields.description,
              color: fields.color,
              instructions: fields.instructions,
            });
        return assistant(
          db.put(
            "assistants",
            {
              ...(a ? db.get("assistants", a) : {}),
              ...update,
              tenant_id,
              project_id: p,
            },
            !!a,
          ),
        );
      });
    }
    case "assistants.execute": {
      const { project: p, assistant: a, question, language } = command.data;
      // Delegated tools, model calls, history and nested MCP require separate
      // capabilities. Never attach a UI conversation or inherit its grants.
      const intent = localIntent(question);
      if (!intent || !["help", "arithmetic", "clarify"].includes(intent.kind))
        throw new ApplicationError("unsupported");
      guard();
      owned(db, p, a);
      const result = await executeAssistantTask({
        db,
        assistant: db.get("assistants", a) as Assistant,
        applicationTraceId: correlation,
        question,
        language,
        signal,
        emit: () => {},
      });
      guard();
      if (result.status !== "complete")
        throw new ApplicationError("failed", 409);
      return {
        text: result.text.slice(0, 4096),
        executionPath: result.executionPath,
      };
    }
    case "actions.read": {
      const { project: p, resource: r } = command.data;
      const selected = owned(db, p).action_ids;
      if (!Array.isArray(selected) || !selected.includes(r)) deny();
      const { id, name, kind } = getAction(db, r);
      return { id, name, kind };
    }
    case "actions.select": {
      if (!human) deny();
      const { project: p, ids } = command.data;
      return atomic(() => {
        const row = owned(db, p);
        const available = new Set(listActions(db).map((a) => a.id));
        if (
          new Set(ids).size !== ids.length ||
          ids.some((i) => !available.has(i))
        )
          throw new ActionError(400, "Invalid project Actions.");
        db.put("projects", { ...row, action_ids: ids }, true);
        return { selected: ids };
      });
    }
    case "skills.read": {
      const { project: p, resource: r } = command.data;
      const { data } = installedSkill(db, p, r);
      return { id: r, name: data.slug, digest: data.digest };
    }
    case "skills.assign": {
      const {
        project: p,
        assistant: a,
        resource: r,
        digest,
        enabled,
      } = command.data;
      assignSkill(db, p, a, r, digest, enabled, guard);
      return { ok: true };
    }
    case "knowledge.read": {
      const { project: p, assistant: a, resource: r } = command.data;
      return documentMetadata(db, p, a, r);
    }
    case "knowledge.url": {
      const { project: p, assistant: a, url } = command.data;
      // Automated registration is inert. Network access stays with the UI.
      const doc = atomic(() => {
        owned(db, p, a);
        const registered = registerWebSource(db, a, url);
        return human
          ? registered
          : db.put(
              "documents",
              { ...registered, enabled: false, chat_preference: false },
              true,
            );
      });
      if (!human) db.syncKnowledgeFiles(a);
      return { id: String(doc.id) };
    }
    case "knowledge.link": {
      if (human) deny();
      return attachPicked(db, command.data.assistant, ctx);
    }
    case "knowledge.use": {
      const {
        project: p,
        assistant: a,
        resource: r,
        kind,
        enabled,
      } = command.data;
      owned(db, p, a);
      if (!human) {
        const doc = db.get("documents", r);
        if (
          kind === "folder" ||
          !doc ||
          doc.assistant_id !== a ||
          doc.tenant_id !== tenant_id ||
          doc.source_url
        )
          deny();
      }
      setKnowledgeUse(db, a, [{ id: r, kind }], enabled, guard);
      return { ok: true };
    }
  }
}
export function documentMetadata(
  db: LocalDatabase,
  p: string,
  a: string,
  r: string,
) {
  owned(db, p, a);
  const doc = db.get("documents", r);
  if (
    !doc ||
    doc.tenant_id !== tenant_id ||
    doc.assistant_id !== a ||
    doc.enabled === false
  )
    deny();
  return { id: r, kind: String(doc.kind), status: String(doc.status) };
}
function target(data: Command["data"]) {
  const { project, assistant, resource } = data as Target;
  return { project, assistant, resource };
}
// Only pass the bound function to the adapter. Authority and DB stay private.
export function bindApplication(db: LocalDatabase, authority: Authority) {
  return async function invoke<K extends Operation>(
    type: K,
    input: Inputs[K],
    control: Control,
  ) {
    if (!db || !authority || typeof authority.current !== "function") deny();
    let command: Command;
    try {
      command = parse(type, input, false);
    } catch (e) {
      if (e instanceof ApplicationError) throw e;
      throw new ApplicationError("invalid_input", 400);
    }
    return invocation(
      db,
      authority,
      type,
      target(command.data),
      command.data,
      control,
      (ctx) => apply(db, authority, command, ctx),
    );
  };
}
export function requireDesktop(request: Request) {
  const key = process.env.SIAAS_DESKTOP_KEY,
    origin = process.env.SIAAS_DESKTOP_ORIGIN;
  if (
    !request ||
    !isDesktop() ||
    !key ||
    key.length < 32 ||
    !origin ||
    !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(origin) ||
    request.headers.get("host") !== new URL(origin).host ||
    request.headers.get("x-siaas-desktop-key") !== key ||
    request.headers.get("origin") !== origin
  )
    deny();
}
export function desktopApplication(db: LocalDatabase, request: Request) {
  if (!db) deny();
  requireDesktop(request);
  const invoke = <K extends Operation>(type: K, input: Inputs[K]) => {
    const command = parse(type, input, true);
    return desktopEffect(
      db,
      type,
      target(command.data),
      request.signal,
      (ctx) => apply(db, desktop, command, ctx),
    );
  };
  return {
    createProject: (input: Inputs["projects.create"]) =>
      invoke("projects.create", input) as Promise<{
        project: Row;
        documents: string[];
      }>,
    updateProject: (input: Inputs["projects.update"]) =>
      invoke("projects.update", input),
    importProject: (input: Inputs["projects.import"]) =>
      invoke("projects.import", input) as Promise<
        ReturnType<typeof importLocalTemplate>
      >,
    createAssistant: (input: Inputs["assistants.create"]) =>
      invoke("assistants.create", input),
    updateAssistant: (input: Inputs["assistants.update"]) =>
      invoke("assistants.update", input),
    selectActions: (input: Inputs["actions.select"]) =>
      invoke("actions.select", input),
    assignSkill: (input: Inputs["skills.assign"]) =>
      invoke("skills.assign", input),
    addURL: (input: Inputs["knowledge.url"]) =>
      invoke("knowledge.url", input) as Promise<{ id: string }>,
    execute: (
      options: Omit<AssistantTaskOptions, "db" | "applicationTraceId">,
    ) => {
      owned(db, options.assistant.project_id, options.assistant.id);
      return executeAssistantTask({ ...options, db });
    },
  };
}

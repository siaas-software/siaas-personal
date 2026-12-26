import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { catalogs } from "../application";
import { appId } from "../application-policy";
import {
  inputSchema,
  listSchema,
  operationScope,
} from "../inbound/capabilities";
import { scopes } from "../inbound/security";
import { digest } from "../inbound/proof";
import { protocol } from "../peer/channel";

// Never compile a peer expression. Only this build's exact local Zod inputs
// can be selected. JSON object order has no bearing on the capability digest.
const inputs = new Map<string, z.ZodObject>();
for (const op of scopes) inputs.set(op, inputSchema(op));
for (const read of catalogs)
  inputs.set(read.replace(".read", ".list"), listSchema);

function depth(value: unknown, left: number) {
  if (!value || typeof value !== "object") return;
  if (!left) throw Error();
  for (const v of Object.values(value)) depth(v, left - 1);
}
export function catalog(
  raw: unknown,
  binding: string,
  granted: string[],
  consent: string,
) {
  const page = z
    .strictObject({
      tools: z
        .array(
          z.strictObject({
            name: z.string().max(64),
            inputSchema: z.unknown(),
          }),
        )
        .max(23),
    })
    .parse(raw);
  const names = new Set<string>();
  return page.tools.map(({ name, inputSchema: offered }) => {
    const validator = inputs.get(name);
    if (
      !validator ||
      names.has(name) ||
      !granted.includes(operationScope(name)!)
    )
      throw Error();
    names.add(name);
    depth(offered, 16);
    const schema = z.toJSONSchema(validator, {
      io: "input",
      target: "draft-2020-12",
    });
    if (
      !isDeepStrictEqual(offered, schema) ||
      Buffer.byteLength(JSON.stringify(offered)) > 4096
    )
      throw Error();
    const capability =
      "mcp." +
      createHash("sha256")
        .update(JSON.stringify([binding, name]))
        .digest("hex");
    return {
      name,
      capability,
      digest: digest(JSON.stringify([protocol, capability, schema, consent])),
      fields: Object.keys(validator.shape),
    };
  });
}
export function argumentsFor(name: string, value: unknown) {
  const input = inputs.get(name);
  if (!input) throw Error();
  depth(value, 16);
  return input.parse(value);
}

// JSON.parse alone collapses duplicate keys. Reject ambiguous envelopes,
// including escaped aliases, before matching any protocol or receipt fields.
export function decode(raw: string) {
  const stack: Set<string>[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "{" || c === "[") {
      if (stack.length >= 24) throw Error();
      stack.push(new Set());
    } else if (c === "}" || c === "]") stack.pop();
    else if (c === '"') {
      const start = i;
      while (++i < raw.length && raw[i] !== '"') if (raw[i] === "\\") i++;
      let j = i + 1;
      while (j < raw.length && /\s/.test(raw[j])) j++;
      if (raw[j] === ":") {
        const key = JSON.parse(raw.slice(start, i + 1)),
          keys = stack.at(-1);
        if (!keys || keys.has(key)) throw Error();
        keys.add(key);
      }
    }
  }
  return JSON.parse(raw);
}
const label = z.string().max(512),
  project = z.strictObject({ id: appId, name: label, color: label }),
  assistant = project.extend({ project_id: appId }),
  ok = z.strictObject({ ok: z.literal(true) }),
  reference = z.strictObject({ id: appId });
const outputs = {
  "projects.read": project,
  "projects.update": project,
  "projects.create": z.strictObject({
    project,
    documents: z.array(z.never()).max(0),
  }),
  "projects.import": z.strictObject({
    project,
    assistants: z.int().min(0).max(50),
  }),
  "assistants.read": assistant,
  "assistants.create": assistant,
  "assistants.update": assistant,
  "assistants.execute": z.strictObject({
    text: z.string().max(4096),
    executionPath: z.enum(["arithmetic", "help", "clarify"]),
  }),
  "actions.read": z.strictObject({ id: label, name: label, kind: label }),
  "actions.assign": ok,
  "actions.execute": z.strictObject({ documents: z.array(appId).max(50) }),
  "skills.read": z.strictObject({
    id: appId,
    name: label,
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  "skills.assign": ok,
  "mcp.assign": ok,
  "knowledge.read": z.strictObject({ id: appId, kind: label, status: label }),
  "knowledge.link": reference,
  "knowledge.url": reference,
  "knowledge.use": ok,
} satisfies Record<(typeof scopes)[number], z.ZodType>;
export const contentResult = z.strictObject({
  isError: z.boolean().optional(),
  content: z.tuple([
    z.strictObject({ type: z.literal("text"), text: z.string().max(16000) }),
  ]),
});
export function receipt(
  name: string,
  r: z.infer<typeof contentResult>,
  args: Record<string, unknown>,
) {
  const value = decode(r.content[0].text);
  if (r.isError)
    return z
      .strictObject({
        error: z.enum([
          "denied",
          "stale",
          "unsupported",
          "duplicate",
          "failed",
          "approval_required",
          "invalid_input",
          "timeout",
          "cancelled",
        ]),
      })
      .parse(value);
  const op = z.enum(scopes).parse(operationScope(name));
  const entry = z.strictObject({
    correlation: appId,
    revision: z.int().nonnegative(),
    result: outputs[op],
  });
  function match(result: unknown, target: Record<string, unknown>) {
    const row = result as Record<string, unknown>;
    const id =
      op === "projects.read"
        ? target.project
        : op === "assistants.read"
          ? target.assistant
          : target.resource;
    if (
      !id ||
      row.id !== id ||
      (op === "assistants.read" && row.project_id !== target.project)
    )
      throw Error();
  }
  if (name === op) {
    const parsed = entry.parse(value);
    if (op.endsWith(".read")) match(parsed.result, args);
    return parsed;
  }
  const target = inputSchema(op);
  const page = z
    .strictObject({
      items: z.array(entry.extend({ target })).max(12),
      next: z.int().min(1).max(1024).nullable(),
    })
    .parse(value);
  for (const item of page.items) {
    if (
      !("project" in item.target) ||
      (args.project !== undefined && item.target.project !== args.project)
    )
      throw Error();
    match(item.result, item.target);
  }
  if (page.next !== null && page.next !== Number(args.offset ?? 0) + 12)
    throw Error();
  return page;
}

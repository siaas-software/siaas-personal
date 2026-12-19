import { randomUUID } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { bindApplication, documentMetadata } from "../application";
import {
  appId,
  ApplicationError,
  evaluate,
  type Authority,
} from "../application-policy";
import type { LocalDatabase } from "../database";
import type { scopes } from "./security";

type Scope = (typeof scopes)[number];
const read = { project: appId };
const member = { ...read, assistant: appId };
const schemas = {
  "projects.read": z.strictObject(read),
  "projects.create": z.strictObject({
    name: z.string().trim().min(1).max(100),
    requestId: appId,
  }),
  "assistants.read": z.strictObject(member),
  "assistants.execute": z.strictObject({
    ...member,
    language: z.enum(["en", "it"]),
    question: z.string().trim().min(1).max(1800),
    requestId: appId,
    expectedRevision: z.number().int().nonnegative(),
  }),
};
const content = (value: unknown) => [
  { type: "text" as const, text: JSON.stringify(value) },
];
export async function dispatch(
  db: LocalDatabase,
  authority: Authority,
  request: Request,
) {
  const invoke = bindApplication(db, authority);
  const signal = request.signal;
  const handler = createMcpHandler(
    () => {
      const server = new McpServer(
        { name: "siaas-personal", version: "1.0.0" },
        { logger: {} },
      );
      const grant = authority.current();
      if (!grant || grant.kind !== "mcp") throw Error();
      const available = new Set<Scope>();
      const resources = new Set<string>();
      for (const r of grant.rights) {
        const { operation, project, assistant, resource } = r;
        try {
          const policy = evaluate(db, grant, operation, {
            project,
            assistant,
            resource,
          });
          if (
            operation === "knowledge.read" &&
            project &&
            assistant &&
            resource &&
            !policy.ask &&
            !resources.has(resource)
          ) {
            documentMetadata(db, project, assistant, resource);
            resources.add(resource);
            const uri = "siaas://document/" + resource;
            server.registerResource(
              "document-" + resource,
              uri,
              { mimeType: "application/json" },
              async () => {
                const result = await invoke(
                  "knowledge.read",
                  { project, assistant, resource },
                  { signal, requestId: randomUUID() },
                );
                return {
                  contents: [
                    {
                      uri,
                      mimeType: "application/json",
                      text: JSON.stringify(result),
                    },
                  ],
                };
              },
            );
          }
          available.add(operation as Scope);
        } catch {
          continue;
        }
      }
      for (const operation of Object.keys(
        schemas,
      ) as (keyof typeof schemas)[]) {
        if (!available.has(operation)) continue;
        server.registerTool(
          operation,
          { inputSchema: schemas[operation] },
          async (args: unknown) => {
            try {
              const { requestId, expectedRevision, ...input } = args as Record<
                string,
                unknown
              >;
              const id = operation.endsWith(".read")
                ? randomUUID()
                : appId.parse(requestId);
              // The SDK validates the wire schema. WP01 independently parses the domain input.
              const value = await invoke(
                operation,
                input as Parameters<typeof invoke>[1],
                {
                  signal,
                  requestId: id,
                  expectedRevision: expectedRevision as number | undefined,
                  timeoutMs: 8000,
                },
              );
              return { content: content(value) };
            } catch (e) {
              return {
                isError: true,
                content: content({
                  error: e instanceof ApplicationError ? e.code : "denied",
                }),
              };
            }
          },
        );
      }
      return server;
    },
    {
      legacy: "reject",
      responseMode: "json",
      maxRequestBodySize: 16384,
      logger: {},
    },
  );
  try {
    const result = await handler.fetch(request);
    const bytes = await result.arrayBuffer();
    if (bytes.byteLength > 65536 || !authority.current()) throw Error();
    signal.throwIfAborted();
    return { status: result.status, body: Buffer.from(bytes) };
  } finally {
    await handler.close();
  }
}

import { randomUUID } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  bindApplication,
  documentMetadata,
  automatedInputs,
  catalogs,
  listApplication,
} from "../application";
import {
  appId,
  ApplicationError,
  evaluate,
  type Authority,
} from "../application-policy";
import type { LocalDatabase } from "../database";
import type { scopes } from "./security";

export const revisions = ["2026-07-28", "2025-11-25"] as const;
type Scope = (typeof scopes)[number];
const readForList = new Map(
  catalogs.map((read) => [read.replace(".read", ".list"), read]),
);
export function operationScope(name: string | null) {
  return name && (readForList.get(name) ?? name);
}
function inputSchema(operation: Scope) {
  const schema = automatedInputs[operation];
  if (operation.endsWith(".read")) return schema;
  return schema.extend(
    operation === "projects.create"
      ? { requestId: appId }
      : { requestId: appId, expectedRevision: z.number().int().nonnegative() },
  );
}
const content = (value: unknown) => [
  { type: "text" as const, text: JSON.stringify(value) },
];
export async function dispatch(
  db: LocalDatabase,
  authority: Authority,
  request: Request,
  legacy: boolean,
) {
  const invoke = bindApplication(db, authority);
  const signal = request.signal;
  const handler = createMcpHandler(
    () => {
      const server = new McpServer(
        { name: "siaas-personal", version: "1.0.0" },
        { logger: {}, supportedProtocolVersions: [...revisions] },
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
      for (const [name, read] of readForList) {
        if (!available.has(read)) continue;
        server.registerTool(
          name,
          {
            inputSchema: z.strictObject({
              project:
                automatedInputs["projects.read"].shape.project.optional(),
              offset: z.number().int().min(0).max(1024).optional(),
            }),
          },
          async ({ offset, project }) => {
            try {
              return {
                content: content(
                  await listApplication(
                    db,
                    authority,
                    read,
                    offset,
                    signal,
                    project,
                  ),
                ),
              };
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
      for (const operation of available) {
        server.registerTool(
          operation,
          { inputSchema: inputSchema(operation) },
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
      legacy: legacy ? "stateless" : "reject",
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
    return {
      status: result.status,
      mime: result.headers.get("content-type"),
      body: Buffer.from(bytes),
    };
  } finally {
    await handler.close();
  }
}

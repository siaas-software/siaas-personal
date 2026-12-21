import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { z } from "zod";
import { appId, owned, revision } from "../application-policy";
import {
  parseProjectToolPermissions,
  resolveToolPermission,
} from "../../tool-permission-gateway";
import type { LocalDatabase } from "../database";
import { fingerprint, digest, token } from "../inbound/proof";
import { protocol } from "../peer/channel";
import { post, type Peer } from "../peer/oauth";
import {
  argumentsFor,
  catalog,
  contentResult,
  decode,
  receipt,
} from "./personal-contract";

const owner = {
  thumb: fingerprint,
  localProject: appId,
  confirmed: z.literal(true),
};
export const discoverCommand = z.strictObject({
  ...owner,
  action: z.literal("peerDiscover"),
});
export const callCommand = z.strictObject({
  ...owner,
  action: z.literal("peerCall"),
  name: z.string().min(1).max(64),
  digest: fingerprint,
  arguments: z.record(z.string(), z.unknown()),
});
type Command = z.infer<typeof discoverCommand> | z.infer<typeof callCommand>;
class Denied extends Error {}
export function envelope(
  reply: Awaited<ReturnType<typeof post>>,
  id: string | number,
) {
  if (reply.status === 401 || reply.status === 403) throw new Denied();
  if (reply.status !== 200) throw Error();
  const data =
    reply.mime === "application/json"
      ? reply.body
      : reply.mime === "text/event-stream"
        ? /^event: message\r?\ndata: ([^\r\n]+)\r?\n\r?\n$/.exec(
            reply.body,
          )?.[1]
        : undefined;
  if (!data) throw Error();
  return z
    .strictObject({
      jsonrpc: z.literal("2.0"),
      id: z.literal(id),
      result: z.record(z.string(), z.unknown()),
    })
    .parse(decode(data));
}
export function checkVersion(version: unknown) {
  if (version !== protocol) throw Error();
}
function gateway(
  db: LocalDatabase,
  project: string,
  capability: string,
  tool?: string,
) {
  const permissions = parseProjectToolPermissions(
    owned(db, project).permissions,
  );
  for (const key of [
    capability,
    ...(tool && permissions.rules.some((r) => r.capability === tool)
      ? [tool]
      : []),
  ]) {
    // Ask is satisfied only by this authenticated, explicit single-action command.
    if (
      resolveToolPermission({
        capability: key,
        projectPermissions: permissions,
        registered: true,
        assistantScopeAllowed: true,
      }).decision === "deny"
    )
      throw new Denied();
  }
}
export async function personal(
  db: LocalDatabase,
  cmd: Command,
  p: Peer,
  access: string,
  signal: AbortSignal,
) {
  const project = cmd.localProject;
  const initial = revision(db, project);
  const client = new Client(
    { name: "siaas-personal", version: "1" },
    { capabilities: {} },
  );
  const methods = [
    "initialize",
    "notifications/initialized",
    "tools/list",
    "tools/call",
  ];
  let step = 0,
    capacityRejected = false,
    dispatched = false,
    write = false,
    capability: string | undefined;
  const guard = () => {
    signal.throwIfAborted();
    if (
      !p.grant ||
      p.grant.until <= Date.now() ||
      revision(db, project) !== initial
    )
      throw new Denied();
    gateway(db, project, "mcp.read");
    if (capability)
      gateway(db, project, write ? "mcp.write" : "mcp.read", capability);
  };
  // Stateless SDK client over the WP02 pinned transport. No subscriptions,
  // unsolicited messages, automatic reconnects or inherited authentication.
  const transport: Transport = {
    async start() {
      guard();
    },
    async close() {
      this.onclose?.();
    },
    setProtocolVersion: checkVersion,
    async send(msg) {
      if (!("method" in msg) || msg.method !== methods[step++]) throw Error();
      const init = msg.method === "initialize",
        call = msg.method === "tools/call";
      if (init) checkVersion(msg.params?.protocolVersion);
      // Each short-lived SDK client starts its numeric ID sequence at zero.
      // Correlate on a fresh opaque ID on the wire, restore the SDK ID locally.
      const id = token();
      const body = JSON.stringify("id" in msg ? { ...msg, id } : msg);
      const reply = await post(p, "/mcp", body, signal, access, {
        catalog: msg.method === "tools/list",
        call,
        beforeSend() {
          guard();
          if (call) {
            if (!capability || dispatched) throw new Denied();
            dispatched = true;
          }
        },
      });
      if (msg.method === "notifications/initialized") {
        if (reply.status !== 202 || reply.body) throw Error();
        return;
      }
      if (!("id" in msg) || msg.id == null) throw Error();
      // Only the pinned server's exact pre-dispatch refusal is conclusive.
      // An empty 429 can instead come from the short-term request budget.
      if (
        call &&
        dispatched &&
        reply.status === 429 &&
        reply.mime === "application/json" &&
        reply.body === '{"error":"capacity"}'
      ) {
        capacityRejected = true;
        throw new Denied();
      }
      const response = envelope(reply, id);
      if (init) checkVersion(response.result.protocolVersion);
      this.onmessage?.({ ...response, id: msg.id });
    },
  };
  try {
    await client.connect(transport, { signal, timeout: 10000 });
    if (
      !client.getServerCapabilities()?.tools ||
      client.getServerVersion()?.name !== "siaas-personal"
    )
      throw Error();
    const raw = await client.request(
      { method: "tools/list", params: {} },
      z.record(z.string(), z.unknown()),
      { signal, timeout: 8000 },
    );
    const binding = digest(JSON.stringify([project, p.peer]));
    const consent = digest(
      JSON.stringify([p.thumb, p.client, p.scope, p.grant?.id, p.grant?.until]),
    );
    const tools = catalog(raw, binding, p.scope!.split(" "), consent);
    guard();
    if (cmd.action === "peerDiscover")
      return {
        protocol,
        tools: tools.map((tool) => {
          try {
            gateway(
              db,
              project,
              tool.fields.includes("requestId") ? "mcp.write" : "mcp.read",
              tool.capability,
            );
            return { ...tool, allowed: true };
          } catch {
            return { ...tool, allowed: false };
          }
        }),
      };
    const tool = tools.find(
      (t) => t.name === cmd.name && t.digest === cmd.digest,
    );
    if (!tool) throw new Denied();
    capability = tool.capability;
    write = !/\.(read|list)$/.test(tool.name);
    guard();
    let args;
    try {
      args = argumentsFor(tool.name, cmd.arguments);
    } catch {
      return { error: "invalid_input" };
    }
    const result = await client.request(
      { method: "tools/call", params: { name: tool.name, arguments: args } },
      contentResult,
      { signal, timeout: 15000 },
    );
    guard();
    const value = receipt(tool.name, result, args);
    if ("error" in value) {
      if (write && ["timeout", "cancelled", "failed"].includes(value.error))
        return { error: "uncertain" };
      return value;
    }
    return { protocol, name: tool.name, value };
  } catch (e) {
    if (capacityRejected) return { error: "capacity" };
    return {
      error: dispatched
        ? "uncertain"
        : e instanceof Denied
          ? "denied"
          : "disconnected",
    };
  } finally {
    await client.close();
  }
}
export function canDiscover(db: LocalDatabase, project: string) {
  try {
    gateway(db, project, "mcp.read");
    return true;
  } catch {
    return false;
  }
}

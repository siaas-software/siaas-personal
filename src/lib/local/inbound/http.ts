import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { LocalDatabase } from "../database";
import { dispatch, operationScope } from "./capabilities";
import { Security, scopes } from "./security";

const metadata = "/.well-known/oauth-protected-resource/mcp";
const limit = 16384;
class Failure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
function fields(query: string) {
  const params = new URLSearchParams(query);
  if (new Set(params.keys()).size !== params.size)
    throw new Failure(400, "invalid_request");
  return Object.fromEntries(params);
}
async function body(req: IncomingMessage, type: string) {
  const mime = req.headers["content-type"]?.toLowerCase().split(";")[0].trim();
  if (mime !== type || req.headers["content-encoding"])
    throw new Failure(415, "unsupported_media_type");
  if (Number(req.headers["content-length"]) > limit)
    throw new Failure(413, "too_large");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if ((size += chunk.length) > limit) throw new Failure(413, "too_large");
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks),
  );
}
const methods = new Set([
  "server/discover",
  "ping",
  "tools/list",
  "tools/call",
  "resources/list",
  "resources/read",
  "resources/templates/list",
]);
function bounded(raw: string) {
  let depth = 0,
    quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quoted && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (!quoted) {
      if (c === "[" || c === "{") depth++;
      if (c === "]" || c === "}") depth--;
      if (depth > 24 || depth < 0) return false;
    }
  }
  return depth === 0;
}
async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  db: LocalDatabase,
  auth: Security,
  signal: AbortSignal,
) {
  const url = req.url!,
    issuer = auth.issuer,
    resource = auth.resource;
  const json = (status: number, obj: unknown) =>
    res.writeHead(status).end(JSON.stringify(obj));
  if (
    !auth.config().enabled ||
    req.headers.host !== new URL(issuer).host ||
    (req.headers.origin !== undefined && req.headers.origin !== issuer) ||
    Object.entries(req.headersDistinct).some(
      ([k, v]) =>
        v?.length !== 1 || k === "forwarded" || k.startsWith("x-forwarded-"),
    ) ||
    req.headers["mcp-session-id"] !== undefined
  )
    throw new Failure(403, "forbidden");
  if (req.method === "GET") {
    if (url === metadata || url === "/.well-known/oauth-protected-resource")
      return json(200, {
        resource,
        authorization_servers: [issuer],
        scopes_supported: scopes,
        dpop_signing_alg_values_supported: ["ES256"],
      });
    if (url === "/.well-known/oauth-authorization-server")
      return json(200, {
        issuer,
        authorization_endpoint: issuer + "/authorize",
        token_endpoint: issuer + "/token",
        revocation_endpoint: issuer + "/revoke",
        scopes_supported: scopes,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["none"],
        revocation_endpoint_auth_methods_supported: ["none"],
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
        dpop_signing_alg_values_supported: ["ES256"],
      });
    if (url.startsWith("/authorize?")) {
      const location = await auth.authorize(fields(url.slice(11)), signal);
      return res.writeHead(302, { location }).end();
    }
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    throw new Failure(405, "method_not_allowed");
  }
  const jwt = req.headers.dpop;
  if (url === "/token" || url === "/revoke") {
    if (typeof jwt !== "string" || req.headers.authorization !== undefined)
      throw new Failure(400, "invalid_request");
    const params = fields(await body(req, "application/x-www-form-urlencoded"));
    if (url === "/revoke") {
      await auth.revoke(params, jwt);
      return res.writeHead(200).end();
    }
    try {
      return json(200, await auth.issue(params, jwt, signal));
    } catch {
      throw new Failure(400, "invalid_grant");
    }
  }
  if (url !== "/mcp") throw new Failure(404, "not_found");
  let authority;
  try {
    authority = await auth.authenticate(
      db,
      req.headers.authorization ?? "",
      typeof jwt === "string" ? jwt : "",
    );
  } catch {
    res.setHeader(
      "WWW-Authenticate",
      'DPoP resource_metadata="' + issuer + metadata + '", algs="ES256"',
    );
    throw new Failure(401, "invalid_token");
  }
  const raw = await body(req, "application/json");
  const headers = new Headers();
  for (const key of [
    "accept",
    "content-type",
    "mcp-method",
    "mcp-name",
    "mcp-protocol-version",
  ]) {
    const v = req.headers[key];
    if (typeof v === "string") headers.set(key, v);
  }
  const method = headers.get("mcp-method");
  const media = headers
    .get("accept")
    ?.toLowerCase()
    .split(",")
    .map((x) => x.split(";")[0].trim());
  if (
    !media?.includes("application/json") ||
    !media.includes("text/event-stream")
  )
    throw new Failure(406, "not_acceptable");
  if (!method || !methods.has(method) || !bounded(raw))
    return json(400, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    });
  signal.throwIfAborted();
  const active = authority.current();
  if (!active || active.kind !== "mcp") throw new Failure(401, "invalid_token");
  if (
    (method === "tools/call" &&
      headers.has("mcp-name") &&
      !active.scopes.some(
        (s) => s === operationScope(headers.get("mcp-name")),
      )) ||
    (method === "resources/read" && !active.scopes.includes("knowledge.read"))
  ) {
    res.setHeader(
      "WWW-Authenticate",
      'DPoP error="insufficient_scope", resource_metadata="' +
        issuer +
        metadata +
        '"',
    );
    throw new Failure(403, "insufficient_scope");
  }
  if ((method === "tools/call" || method === "resources/read") && !auth.admit())
    throw new Failure(429, "capacity");
  const result = await dispatch(
    db,
    authority,
    new Request(resource, { method: "POST", body: raw, headers, signal }),
  );
  res.writeHead(result.status).end(result.body);
}

export async function listen(db: LocalDatabase, auth: Security) {
  const config = auth.config();
  if (!config.enabled) throw Error("Disabled");
  const shutdown = new AbortController();
  let inflight = 0,
    budget = 120,
    window = Date.now();
  const server = createServer(
    {
      requestTimeout: 10000,
      headersTimeout: 5000,
      maxHeaderSize: 8192,
      connectionsCheckingInterval: 1000,
      requireHostHeader: true,
    },
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Connection", "close");
      if (Date.now() - window >= 60000) {
        window = Date.now();
        budget = 120;
      }
      if (inflight >= 8 || --budget < 0 || shutdown.signal.aborted) {
        res.writeHead(429).end();
        return;
      }
      inflight++;
      const disconnected = new AbortController();
      res.once("close", () => disconnected.abort());
      const signal = AbortSignal.any([
        disconnected.signal,
        shutdown.signal,
        AbortSignal.timeout(req.url?.startsWith("/authorize?") ? 60000 : 10000),
      ]);
      const interrupt = () => {
        if (!res.writableEnded) res.destroy();
      };
      signal.addEventListener("abort", interrupt, { once: true });
      try {
        await handle(req, res, db, auth, signal);
      } catch (e) {
        if (!res.headersSent && !res.destroyed) {
          const f =
            e instanceof Failure ? e : new Failure(400, "invalid_request");
          res.writeHead(f.status).end(JSON.stringify({ error: f.code }));
        }
      } finally {
        signal.removeEventListener("abort", interrupt);
        inflight--;
      }
    },
  );
  server.maxConnections = 24;
  server.setTimeout(65000);
  server.on("checkContinue", (_req, res) => res.writeHead(417).end());
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(config.port, config.host, () => {
      server.off("error", fail);
      ok();
    });
  });
  return async () => {
    const done = new Promise<void>((resolve) => server.close(() => resolve()));
    shutdown.abort();
    server.closeAllConnections();
    await done;
    while (inflight) await new Promise((r) => setTimeout(r, 5));
    auth.reset();
  };
}

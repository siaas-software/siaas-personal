import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:https";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
import { LocalDatabase } from "../src/lib/local/database";
import { LOCAL_USER_ID } from "../src/lib/runtime";
import {
  inputSchema,
  listSchema,
  revisions,
} from "../src/lib/local/inbound/capabilities";
import { scopes } from "../src/lib/local/inbound/security";
import { token, proof } from "../src/lib/local/inbound/proof";
import {
  provision,
  publicIdentity,
  serverIdentity,
} from "../src/lib/local/inbound/certificate";
import {
  identity,
  requestedScopes,
  type Peer,
} from "../src/lib/local/peer/oauth";
import { protocol, issuer } from "../src/lib/local/peer/channel";
import {
  catalog,
  argumentsFor,
  decode,
  receipt,
} from "../src/lib/local/mcp/personal-contract";
import {
  checkVersion,
  envelope,
  personal,
} from "../src/lib/local/mcp/personal";
import { normalizedTool } from "../src/lib/local/mcp/tools";
const schema = (v: z.ZodObject) =>
  z.toJSONSchema(v, { io: "input", target: "draft-2020-12" });
const tools = [
  ...scopes.map((name) => ({ name, inputSchema: schema(inputSchema(name)) })),
  ...scopes
    .filter((s) => s.endsWith(".read"))
    .map((s) => ({
      name: s.replace(".read", ".list"),
      inputSchema: schema(listSchema),
    })),
];
test("exact overlap, bounded JSON and single-message SSE with correlated IDs", () => {
  assert.deepEqual(
    revisions.filter((v) => SUPPORTED_PROTOCOL_VERSIONS.includes(v)),
    [protocol],
  );
  for (const v of [revisions[0], "2025-06-18", undefined, ""])
    assert.throws(() => checkVersion(v));
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: "a",
    result: { ok: true },
  });
  const reply = { body, status: 200, mime: "application/json" };
  const event = {
    ...reply,
    mime: "text/event-stream",
    body: "event: message\r\ndata: " + body + "\r\n\r\n",
  };
  assert.deepEqual(envelope(reply, "a"), envelope(event, "a"));
  for (const bad of [
    { ...reply, mime: "text/plain" },
    { ...reply, status: 202 },
    { ...reply, body: body.replace('"a"', '"b"') },
    { ...event, body: event.body.repeat(2) },
    { ...event, body: event.body.trimEnd() },
    { ...reply, body: body.replace("{", '{"id":"a",') },
  ])
    assert.throws(() => envelope(bad, "a"));
  assert.throws(() => decode('{"id":1,"\\u0069d":2}'));
  assert.throws(() => decode("[".repeat(25) + "]".repeat(25)));
  assert.throws(() =>
    receipt(
      "projects.read",
      {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              correlation: randomUUID(),
              revision: 0,
              result: {
                id: randomUUID(),
                name: "ok",
                color: "#123456",
                secret: "refuse",
              },
            }),
          },
        ],
      },
      {},
    ),
  );
  assert.throws(() =>
    receipt(
      "projects.read",
      {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              correlation: randomUUID(),
              revision: 0,
              result: { id: randomUUID(), name: "Other", color: "#123456" },
            }),
          },
        ],
      },
      { project: randomUUID() },
    ),
  );
});
test("only the 23 approved exact schemas, stable capability and consent-specific digest", () => {
  const read = (raw: unknown, grant = "one") =>
    catalog(raw, "local", [...scopes], grant);
  const all = read({ tools });
  assert.equal(all.length, 23);
  assert.equal(
    tools.filter((v) => {
      try {
        normalizedTool(v);
        return true;
      } catch {
        return false;
      }
    }).length,
    0,
  );
  const first = tools[0];
  const reordered = {
    ...first,
    inputSchema: Object.fromEntries(
      Object.entries(first.inputSchema).reverse(),
    ),
  };
  assert.deepEqual(read({ tools: [reordered] })[0], all[0]);
  const renewed = read({ tools: [first] }, "two")[0];
  assert.equal(renewed.capability, all[0].capability);
  assert.notEqual(renewed.digest, all[0].digest);
  assert.throws(() => catalog({ tools: [first] }, "local", [], "one"));
  for (const bad of [
    [first, first],
    [...tools, first],
    [{ ...first, name: "projects.remove" }],
    [{ ...first, name: "Projects.read" }],
    [{ ...first, name: "constructor" }],
    ...[
      { $ref: "#" },
      { pattern: ".+" },
      { description: "x".repeat(4097) },
      { items: JSON.parse("[".repeat(18) + "]".repeat(18)) },
      { additionalProperties: true },
      { required: [] },
    ].map((change) => [
      { ...first, inputSchema: { ...first.inputSchema, ...change } },
    ]),
  ])
    assert.throws(() => read({ tools: bad }));
  assert.throws(() => read({ tools: [], nextCursor: "x" }));
  assert.throws(() =>
    argumentsFor("knowledge.link", {
      project: randomUUID(),
      assistant: randomUUID(),
      path: "private",
    }),
  );
  assert.throws(() =>
    argumentsFor("assistants.create", {
      project: randomUUID(),
      expectedRevision: 0,
      requestId: randomUUID(),
      fields: { name: "Example", model_id: "x" },
    }),
  );
  for (const s of [
    "projects.read projects.read",
    "projects.delete",
    "",
    "skills.execute",
    "projects.read  actions.read",
  ])
    assert(!requestedScopes.safeParse(s).success);
});
test("pinned JSON peer, live permission withdrawal, protocol faults, interruption and no repeat after uncertain write", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wp03-"));
  const db = new LocalDatabase(join(dir, "profile"));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const row = db.put("projects", { tenant_id: LOCAL_USER_ID, name: "Local" });
  const cert = publicIdentity(provision(dir)),
    tls = serverIdentity(dir, cert.pem);
  let mode = "ok",
    calls = 0;
  const ids = new Set(),
    proofs = new Set();
  const key = await identity(),
    access = token();
  const srv = createServer(
    { key: tls.key, cert: tls.cert },
    async (req, res) => {
      assert.equal(req.headers["mcp-protocol-version"], protocol);
      assert.equal(req.headers.authorization, "DPoP " + access);
      const claims = await proof(
        String(req.headers.dpop),
        issuer(peer.target) + "/mcp",
        access,
      );
      assert.equal(claims.thumb, key.thumb);
      assert(!proofs.has(claims.id));
      proofs.add(claims.id);
      const parts = [];
      for await (const part of req) parts.push(part);
      const msg = JSON.parse(Buffer.concat(parts).toString());
      if (msg.method === "notifications/initialized") {
        res.writeHead(202).end();
        return;
      }
      assert(!ids.has(msg.id));
      ids.add(msg.id);
      res.setHeader("Content-Type", "application/json");
      const reply = (result: unknown) =>
        res.end(JSON.stringify({ id: msg.id, jsonrpc: "2.0", result }));
      if (msg.method === "initialize") {
        assert.equal(msg.params.protocolVersion, protocol);
        if (mode === "header")
          res.setHeader("MCP-Protocol-Version", revisions[0]);
        if (mode === "session") res.setHeader("MCP-Session-Id", "unexpected");
        if (mode === "mime")
          res.setHeader("Content-Type", "application/json; charset=utf-16");
        if (mode === "large") {
          res.end("x".repeat(16385));
          return;
        }
        if (mode === "invalid") {
          res.writeHead(401).end();
          return;
        }
        if (mode === "timeout") return;
        reply({
          protocolVersion: mode === "version" ? "2025-06-18" : protocol,
          capabilities: { tools: {} },
          serverInfo: { name: "siaas-personal", version: "1" },
        });
        return;
      }
      if (msg.method === "tools/list") {
        if (mode === "revoke")
          db.put(
            "projects",
            {
              ...row,
              permissions: {
                rules: [{ capability: "mcp.write", decision: "deny" }],
              },
            },
            true,
          );
        if (mode === "oversized") {
          res.end("x".repeat(32769));
          return;
        }
        reply({
          tools:
            mode === "changed"
              ? [{ ...tools[1], inputSchema: {} }]
              : mode === "removed"
                ? []
                : [tools[1]],
        });
        return;
      }
      assert.equal(msg.method, "tools/call");
      calls++;
      if (mode === "capacity" || mode === "empty429" || mode === "other429") {
        res
          .writeHead(429)
          .end(
            mode === "capacity"
              ? '{"error":"capacity"}'
              : mode === "other429"
                ? '{"error":"other"}'
                : "",
          );
        return;
      }
      if (mode === "abort") {
        res.write("{");
        setImmediate(() => res.destroy());
        return;
      }
      if (mode === "nonce") {
        res
          .writeHead(401, {
            "DPoP-Nonce": "nonce",
            "WWW-Authenticate": 'DPoP error="use_dpop_nonce"',
          })
          .end();
        return;
      }
      reply({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              correlation: randomUUID(),
              revision: 0,
              result: {
                project: { id: randomUUID(), name: "One", color: "#ffffff" },
                documents: [],
              },
            }),
          },
        ],
      });
    },
  );
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  const addr = srv.address();
  assert(addr && typeof addr !== "string");
  const peer: Peer = {
    target: {
      instance: "primary",
      port: addr.port,
      pem: cert.pem,
      fingerprint: cert.fingerprint,
    },
    thumb: key.thumb,
    privateKey: key.privateKey,
    client: randomUUID(),
    port: 18888,
    peer: token(),
    scope: "projects.create",
    grant: { until: Date.now() + 60000, refresh: token() },
  };
  const owner = {
    localProject: String(row.id),
    confirmed: true as const,
    thumb: peer.thumb,
  };
  const page = await personal(
    db,
    { ...owner, action: "peerDiscover" },
    peer,
    access,
    AbortSignal.timeout(8000),
  );
  assert("tools" in page && page.tools);
  const cmd = {
    ...owner,
    action: "peerCall" as const,
    name: "projects.create",
    digest: page.tools[0].digest,
    arguments: { requestId: randomUUID(), name: "One" },
  };
  const call = () => personal(db, cmd, peer, access, AbortSignal.timeout(9000));
  for (mode of [
    "header",
    "version",
    "session",
    "mime",
    "large",
    "oversized",
    "invalid",
    "changed",
    "removed",
    "revoke",
  ]) {
    const failed = await call();
    assert("error" in failed, mode);
    assert.equal(calls, 0);
  }
  db.put("projects", row, true);
  mode = "ok";
  assert("value" in (await call()));
  assert.equal(calls, 1);
  mode = "abort";
  assert.deepEqual(await call(), { error: "uncertain" });
  assert.equal(calls, 2);
  mode = "nonce";
  assert.deepEqual(await call(), { error: "uncertain" });
  assert.equal(calls, 3);
  for (mode of ["capacity", "empty429", "other429"]) {
    const before: number = calls;
    assert.deepEqual(await call(), {
      error: mode === "capacity" ? "capacity" : "uncertain",
    });
    assert.equal(calls, before + 1);
  }
  mode = "timeout";
  assert.deepEqual(await call(), { error: "disconnected" });
  assert.equal(calls, 6);
});

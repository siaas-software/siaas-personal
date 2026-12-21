import { DatabaseSync } from "node:sqlite";
// Requires desktop:build. Only synthetic, private installations.
import { setDefaultCACertificates } from "node:tls";
import { mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import JSZip from "jszip";
import { inspectSkillArchive } from "../src/lib/local/skill-archive.ts";
import {
  installSkill,
  enabledSkills,
} from "../src/lib/local/project-skills.ts";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { request } from "node:https";
import { setTimeout as wait } from "node:timers/promises";
import {
  generateKeyPair,
  exportJWK,
  calculateJwkThumbprint,
  SignJWT,
} from "jose";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { bindApplication } from "../src/lib/local/application.ts";
import { desktop } from "./fixtures/rc8-desktop.mjs";
import { fixtureEnv } from "./rc71-profile.mjs";
import { token, digest } from "../src/lib/local/inbound/proof.ts";
import { revision } from "../src/lib/local/application-policy.ts";

import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { connectMcp } from "../src/lib/local/mcp/client.ts";
import { z } from "zod";

async function pressure() {
  // Hold fully authenticated requests before completion, then disconnect.
  const partial = async () => {
    const req = request(resource, {
      method: "POST",
      headers: {
        ...(await headers()),
        "content-type": "application/json",
        "mcp-method": "tools/list",
        accept: "application/json, text/event-stream",
      },
    });
    req.on("error", () => {});
    req.write("{");
    return req;
  };
  const holds = await Promise.all(Array.from({ length: 8 }, partial));
  try {
    await wait(150);
    assert.equal(
      (await fetch(base + "/.well-known/oauth-authorization-server")).status,
      429,
    );
  } finally {
    for (const r of holds) r.destroy();
  }
  await wait(200);
  assert.equal(
    (await fetch(base + "/.well-known/oauth-authorization-server")).status,
    200,
  );
  const slow = await partial();
  const started = Date.now();
  await once(slow, "close", { signal: AbortSignal.timeout(14500) }).catch(
    (e) => {
      if (e.code !== "ECONNRESET") throw e;
    },
  );
  assert.ok(Date.now() - started >= 9000);
  assert.equal(
    (await fetch(base + "/.well-known/oauth-authorization-server")).status,
    200,
  );
  console.log(
    "PASS concurrent admission ceiling, disconnect cleanup, slow request timeout and recovery",
  );
}

async function authorize(client) {
  const { id: client_id } = await ui("register", { client });
  const code_verifier = token(),
    state = token(),
    scope = [...new Set(client.rights.map((x) => x.operation))].join(" ");
  const query = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri,
    resource,
    scope,
    state,
    code_challenge_method: "S256",
    code_challenge: digest(code_verifier),
  });
  const authUrl = base + "/authorize?" + query;
  const start = fetch(authUrl, {
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  let pending;
  for (let i = 0; i < 60 && !pending; i++) {
    pending = (await ui("status")).pending[0];
    if (!pending) await wait(30);
  }
  assert.equal(pending?.client, client_id);
  await ui("consent", { id: pending.id, allow: true });
  const location = new URL((await start).headers.get("location"));
  assert.equal(location.searchParams.get("iss"), base);
  assert.equal(location.searchParams.get("state"), state);
  issued = await oauth("/token", {
    client_id,
    grant_type: "authorization_code",
    code: location.searchParams.get("code"),
    code_verifier,
    resource,
    redirect_uri,
  });
  return { client_id, authUrl };
}
async function checkAssignment(endpoint) {
  const route = "/api/projects/" + project + "/mcp";
  const { id } = await app.get(
    route,
    {
      op: "save",
      name: "Synthetic",
      config: { transport: "http", endpoint, allowLoopback: true },
    },
    201,
  );
  const original = issued,
    primary = sdk;
  try {
    await app.get(route, { op: "connect", id });
    const servers = (await app.get(route)).servers;
    const tool = servers.find((s) => s.id === id).tools[0];
    const target = {
      project,
      assistant,
      resource: tool.capability,
      digest: tool.digest,
    };
    const { client_id } = await authorize({
      ...client,
      rights: [{ operation: "mcp.assign", decision: "allow", ...target }],
    });
    sdk = await connect();
    assert.deepEqual(
      (await sdk.listTools()).tools.map((t) => t.name),
      ["mcp.assign"],
    );
    const link = (args) =>
      call("mcp.assign", {
        ...target,
        requestId: randomUUID(),
        expectedRevision: revision(app.db, project),
        enabled: true,
        ...args,
      });
    assert.equal((await link({ assistant: app.b.id })).error, "denied");
    assert.equal((await link({ digest: "0".repeat(64) })).error, "denied");
    assert.ok((await link({})).result.ok);
    assert.equal(
      (await app.get(route + "?assistant=" + assistant)).assignments[
        tool.capability
      ],
      tool.digest,
    );
    await app.get(route, { op: "disconnect", id });
    assert.equal((await link({})).error, "denied");
    await ui("revoke", { id: client_id });
    assert.equal((await post()).status, 401);
    console.log(
      "PASS isolated second client, pinned outgoing tool assignment without invocation, wrong digest, foreign assistant, offline and revocation denial",
    );
  } finally {
    if (primary !== sdk) await sdk.close();
    issued = original;
    sdk = primary;
    await app.get(route, { op: "remove", id });
  }
}

async function simultaneous(execute) {
  const fixture = createMcpHandler(
    () => {
      const service = new McpServer({ name: "echo-only", version: "1.0.0" });
      service.registerTool(
        "echo",
        { inputSchema: z.strictObject({ text: z.string() }) },
        ({ text }) => ({ content: [{ type: "text", text }] }),
      );
      return service;
    },
    { legacy: "stateless" },
  );
  let endpoint;
  const echo = createServer(async (req, res) => {
    if (
      req.method !== "POST" ||
      req.headers.host !== new URL(endpoint).host ||
      req.url !== "/echo" ||
      req.headers.authorization ||
      req.headers.dpop
    )
      return res.writeHead(405).end();
    const raw = [];
    for await (const chunk of req) raw.push(chunk);
    const response = await fixture.fetch(
      new Request(endpoint, {
        method: "POST",
        headers: req.headers,
        body: Buffer.concat(raw),
      }),
    );
    res
      .writeHead(response.status, Object.fromEntries(response.headers))
      .end(Buffer.from(await response.arrayBuffer()));
  });
  echo.listen(0, "127.0.0.1");
  await once(echo, "listening");
  endpoint = "http://127.0.0.1:" + echo.address().port + "/echo";
  const signal = AbortSignal.timeout(10000);
  let connection,
    checks = 0;
  try {
    connection = await connectMcp(
      { transport: "http", endpoint, allowLoopback: true },
      signal,
    );
    const [incoming, outgoing] = await Promise.all([
      execute("24 * 2"),
      connection.call("echo", { text: "parallel" }, signal, () => checks++),
    ]);
    assert.equal(incoming.result.text, "48");
    assert.equal(outgoing, "parallel");
    assert.equal(checks, 1);
    await checkAssignment(endpoint);
    console.log(
      "PASS concurrent incoming assistant and existing outgoing HTTP client, no forwarded credential",
    );
  } finally {
    await connection?.close();
    echo.closeAllConnections();
    await new Promise((r) => echo.close(r));
    await fixture.close();
  }
}

const app = await desktop();
const project = app.project.id,
  assistant = app.a.id;
const doc = app.db.put("documents", {
  kind: "text",
  tenant_id: app.tenant_id,
  assistant_id: assistant,
  enabled: true,
  title: "private",
  raw_text: "never return",
});
const portServer = createServer().listen(0, "127.0.0.1");
await once(portServer, "listening");
const port = portServer.address().port;
await new Promise((r) => portServer.close(r));
const base = "https://127.0.0.1:" + port,
  resource = base + "/mcp";
const path = "/api/local/mcp-server";
const ui = (action, data = {}, expected = 200) =>
  app.get(path, { action, ...data }, expected);
const keys = await generateKeyPair("ES256"),
  jwk = await exportJWK(keys.publicKey);
const thumb = await calculateJwkThumbprint(jwk);
const redirect_uri =
  "http://127.0.0.1:" + (port === 45551 ? 45552 : 45551) + "/callback";
const rights = [
  { operation: "projects.read", project },
  { operation: "projects.create" },
  { operation: "assistants.read", project, assistant, decision: "ask" },
  { operation: "assistants.execute", project, assistant },
  { operation: "knowledge.read", project, assistant, resource: doc.id },
].map((x) => ({ decision: "allow", ...x }));
const client = {
  name: "Synthetic",
  thumb,
  redirect: redirect_uri,
  expires: Date.now() + 3600000,
  rights,
};
const sign = async (url, access, pair = keys) =>
  new SignJWT({
    htu: url,
    htm: "POST",
    jti: randomUUID(),
    iat: Math.floor(Date.now() / 1000),
    ath: access ? digest(access) : undefined,
  })
    .setProtectedHeader({
      typ: "dpop+jwt",
      alg: "ES256",
      jwk: await exportJWK(pair.publicKey),
    })
    .sign(pair.privateKey);
const oauth = async (route, params, expected = 200) => {
  const res = await fetch(base + route, {
    method: "POST",
    headers: { DPoP: await sign(base + route) },
    body: new URLSearchParams(params),
  });
  assert.equal(res.status, expected, route);
  return route === "/revoke" ? null : res.json();
};
let issued, child, sdk, last;
const headers = async () => ({
  authorization: "DPoP " + issued.access_token,
  dpop: await sign(resource, issued.access_token),
});
const post = async (extra = {}, body = "{}") =>
  fetch(resource, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(await headers()),
      ...extra,
    },
    body,
  });
const connect = async () => {
  const c = new Client(
    { name: "reference", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await c.connect(
    new StreamableHTTPClientTransport(new URL(resource), {
      fetch: async (url, init) => {
        const h = new Headers(init.headers);
        last = { headers: Object.fromEntries(h), body: init.body };
        for (const [k, v] of Object.entries(await headers())) h.set(k, v);
        return fetch(url, { ...init, headers: h, redirect: "error" });
      },
    }),
  );
  assert.equal(c.getNegotiatedProtocolVersion(), "2026-07-28");
  assert.ok(c.getDiscoverResult());
  return c;
};
const call = async (name, args) => {
  const r = await sdk.callTool({ name, arguments: args });
  return JSON.parse(r.content[0].text);
};
const spawn = () => {
  const p = fork("scripts/headless.ts", [], {
    execArgv: ["--import", "tsx"],
    env: { ...process.env, ...fixtureEnv(app.dir) },
    silent: true,
  });
  p.stdout.resume();
  p.stderr.resume();
  return p;
};
const message = async (p) => {
  const [state] = await once(p, "message", {
    signal: AbortSignal.timeout(15000),
  });
  assert.deepEqual(state, { version: 1, running: true, endpoint: resource });
};
const stop = async (p, crash = false) => {
  const exited = once(p, "exit");
  if (crash) p.kill("SIGKILL");
  else p.send("stop");
  const [code] = await exited;
  if (!crash) assert.equal(code, 0);
};
try {
  await app.start();
  assert.equal((await ui("status")).settings.enabled, false);
  await ui("start", {}, 403);
  await assert.rejects(fetch(resource));
  assert.equal(
    (
      await fetch(app.origin + path, {
        method: "POST",
        headers: { origin: app.origin },
        body: '{"action":"start"}',
      })
    ).status,
    403,
  );
  const { certificate } = await ui("certificate", { previous: null });
  setDefaultCACertificates([certificate.pem]);
  await ui("configure", {
    settings: { enabled: false, host: "127.0.0.1", port },
  });
  await ui("configure", {
    settings: { enabled: true, host: "127.0.0.1", port },
  });
  assert.equal((await ui("start")).endpoint, resource);
  assert.equal((await fetch(resource, { method: "POST" })).status, 401);
  const metadata = await (
    await fetch(base + "/.well-known/oauth-protected-resource/mcp")
  ).json();
  assert.equal(metadata.resource, resource);
  assert.equal(
    (
      await (
        await fetch(base + "/.well-known/oauth-authorization-server")
      ).json()
    ).issuer,
    base,
  );
  assert.equal(
    (
      await fetch(resource, {
        method: "POST",
        headers: { origin: "https://other.invalid" },
      })
    ).status,
    403,
  );
  const badHost = await new Promise((ok, fail) =>
    request(
      resource,
      { method: "POST", servername: "", headers: { host: "other.invalid" } },
      (r) => {
        r.resume();
        ok(r.statusCode);
      },
    )
      .on("error", fail)
      .end(),
  );
  assert.equal(badHost, 403);
  console.log(
    "PASS disabled default, desktop key, discovery metadata, unauthorized, Host and Origin rejection",
  );
  const { db, tenant_id } = app;
  const member = { project, assistant };
  const action = "builtin:list-sources";
  const allowedDoc = { ...member, resource: doc.id };
  db.put("documents", { ...doc, status: "ready" }, true);
  const hidden = db.put("documents", {
    tenant_id,
    assistant_id: assistant,
    kind: "text",
    status: "ready",
    title: "hidden-title",
    enabled: true,
  });
  const empty = db.put("projects", { tenant_id, name: "import target" }).id;
  const dir = join(app.dir, "approved");
  mkdirSync(dir);
  const local = join(dir, "sensitive-local.txt");
  writeFileSync(local, "unshared-payload");
  const folder = join(dir, "folder");
  mkdirSync(folder);
  writeFileSync(join(folder, "note.txt"), "folder-payload");
  const outside = join(app.dir, "forbidden.txt");
  writeFileSync(outside, "wrong-root");
  const pick = (path, kind = "file", expect = 200) =>
    ui("pick", { ...member, path, root: dir, kind }, expect);
  await pick(outside, "file", 403);
  const alias = join(dir, "alias.txt");
  symlinkSync(outside, alias);
  await pick(alias, "file", 403);
  const fileId = (await pick(local)).id;
  const folderId = (await pick(folder, "folder")).id;
  const cancelled = (await pick(local)).id;
  const zip = new JSZip();
  zip.file(
    "review/SKILL.md",
    "---\nname: review\ndescription: Review evidence\n---\nHidden guidance.",
  );
  const skill = await inspectSkillArchive(
    await zip.generateAsync({ type: "nodebuffer", platform: "UNIX" }),
  );
  const skillId = installSkill(db, project, skill, "keep");
  const grant = (operation, target) =>
    rights.push({ operation, ...target, decision: "allow" });
  grant("projects.update", { project });
  grant("projects.import", { project: empty });
  grant("assistants.create", { project: empty });
  grant("assistants.create", { project });
  grant("assistants.update", member);
  grant("assistants.read", { project, assistant: app.b.id });
  for (const operation of ["actions.assign", "actions.read"])
    grant(operation, { project, resource: action });
  grant("actions.execute", { ...member, resource: action });
  grant("skills.read", { project, resource: skillId });
  grant("skills.assign", {
    ...member,
    resource: skillId,
    digest: skill.digest,
  });
  grant("knowledge.url", member);
  grant("knowledge.use", allowedDoc);
  for (const resource of [fileId, folderId, cancelled])
    grant("knowledge.link", { ...member, resource });
  await ui(
    "register",
    {
      client: {
        ...client,
        rights: [
          {
            operation: "knowledge.link",
            project,
            assistant: app.b.id,
            resource: fileId,
            decision: "allow",
          },
        ],
      },
    },
    403,
  );
  const { client_id, authUrl } = await authorize(client);
  const rotate = async () =>
    (issued = await oauth("/token", {
      client_id,
      grant_type: "refresh_token",
      refresh_token: issued.refresh_token,
      resource,
    }));
  assert.equal(issued.token_type, "DPoP");
  assert.equal((await post({}, "a".repeat(16385))).status, 413);
  assert.equal(
    (await post({ "mcp-method": "tools/list" }, "[".repeat(200))).status,
    400,
  );
  assert.equal((await post({ "mcp-session-id": "forged" })).status, 403);
  sdk = await connect();
  assert.deepEqual(
    (await sdk.listTools()).tools.map((t) => t.name).sort(),
    [
      ...new Set([
        ...rights
          .map((r) => r.operation)
          .filter((op) => op !== "actions.read" && op !== "actions.execute"),
        "projects.list",
        "assistants.list",
        "skills.list",
        "knowledge.list",
      ]),
    ].sort(),
  );
  const captured = last;
  const wrongKey = await generateKeyPair("ES256");
  const forged = await sign(resource, issued.access_token, wrongKey);
  assert.equal(
    (await post({ ...captured.headers, dpop: forged }, captured.body)).status,
    401,
  );
  const signed = { ...captured.headers, ...(await headers()) };
  assert.equal((await post(signed, captured.body)).status, 200);
  assert.equal((await post(signed, captured.body)).status, 401);
  for (const mismatch of [
    { "mcp-method": "tools/call" },
    { "mcp-protocol-version": "2025-11-25" },
  ])
    assert.equal(
      (await post({ ...captured.headers, ...mismatch }, captured.body)).status,
      400,
    );
  assert.equal((await post(captured.headers, "{")).status, 400);
  console.log(
    "PASS authorization code + PKCE, DPoP replay refusal, 2026-07-28 discovery, malformed, oversized and header mismatch rejection",
  );
  const uri = "siaas://document/" + doc.id;
  assert.deepEqual(
    (await sdk.listResources()).resources.map((r) => r.uri),
    [uri],
  );
  const data = await sdk.readResource({ uri });
  assert.equal(JSON.parse(data.contents[0].text).result.id, doc.id);
  assert.ok(!JSON.stringify(data).includes("never return"));
  const read = await call("projects.read", { project });
  assert.equal(read.result.id, project);
  assert.equal(
    (await call("projects.read", { project: app.outside.project_id })).error,
    "denied",
  );
  assert.equal(
    (await call("assistants.read", { project, assistant })).error,
    "approval_required",
  );
  const execute = (question, a = assistant) =>
    call("assistants.execute", {
      project,
      assistant: a,
      question,
      language: "en",
      requestId: randomUUID(),
      expectedRevision: revision(app.db, project),
    });
  assert.equal((await execute("21 * 2", app.b.id)).error, "denied");
  assert.equal(
    (await execute("send a recursive MCP request")).error,
    "unsupported",
  );
  assert.equal((await execute("21 * 2")).result.text, "42");
  await simultaneous(execute);
  await pressure();
  assert.equal(
    (
      await post(
        {
          ...captured.headers,
          "mcp-method": "tools/call",
          "mcp-name": "settings.write",
        },
        captured.body,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await post(
        { ...captured.headers, accept: "application/json" },
        captured.body,
      )
    ).status,
    406,
  );
  assert.equal(
    (
      await post(
        { ...captured.headers, "content-type": "text/plain" },
        captured.body,
      )
    ).status,
    415,
  );
  assert.equal(
    (
      await post(
        { ...captured.headers, authorization: "Bearer " + issued.access_token },
        captured.body,
      )
    ).status,
    401,
  );
  const original = app.db.get("projects", project);
  app.db.put(
    "projects",
    {
      ...original,
      permissions: {
        rules: [{ capability: "documents.read", decision: "deny" }],
      },
    },
    true,
  );
  await assert.rejects(sdk.readResource({ uri }));
  app.db.put("projects", original, true);
  assert.equal((await call("projects.read", { project })).result.id, project);
  assert.equal(app.prompts.length, 0);
  const mutate = (op, args) =>
    call(op, {
      requestId: randomUUID(),
      expectedRevision: revision(db, args.project),
      ...args,
    });
  const list = async (op) =>
    (await call(op + ".list", {})).items.map((item) => item.result.id);
  assert.deepEqual(await list("projects"), [project]);
  assert.deepEqual(await list("assistants"), [app.b.id]);
  assert.deepEqual(await list("knowledge"), [doc.id]);
  assert.deepEqual(await list("skills"), [skillId]);
  const members = await call("assistants.list", { project });
  assert.deepEqual(
    members.items.map((item) => item.result.id),
    [app.b.id],
  );
  assert.equal(
    (await call("assistants.list", { project: app.outside.project_id })).error,
    "denied",
  );
  for (const name of [
    "projects.delete",
    "assistants.delete",
    "projects.export",
    "projects.execute",
    "actions.select",
    "actions.create",
    "skills.execute",
    "runs.cancel",
    "runs.status",
    "runs.result",
  ]) {
    const response = await post(
      {
        ...captured.headers,
        ...(await headers()),
        "mcp-method": "tools/call",
        "mcp-name": name,
      },
      JSON.stringify({
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {
          name,
          arguments: { project },
          _meta: JSON.parse(captured.body).params._meta,
        },
      }),
    );
    assert.equal(response.status, 403, name);
  }
  console.log(
    "PASS project-filtered membership, foreign project denial and unavailable operation refusal",
  );
  const stale = read.revision;
  const updated = await mutate("projects.update", {
    project,
    name: "Scoped project",
  });
  assert.equal(updated.result.name, "Scoped project");
  assert.equal(
    (
      await mutate("projects.update", {
        project,
        name: "stale",
        expectedRevision: stale,
      })
    ).error,
    "stale",
  );
  assert.equal(
    (
      await mutate("projects.update", {
        project: app.outside.project_id,
        name: "forbidden",
      })
    ).error,
    "denied",
  );
  const created = await mutate("assistants.create", {
    project,
    fields: { name: "New member" },
  });
  assert.equal(created.result.project_id, project);
  assert.equal(db.get("assistants", created.result.id).model_id, null);
  assert.equal(
    (
      await mutate("assistants.update", {
        ...member,
        fields: { name: "Edited" },
      })
    ).result.name,
    "Edited",
  );
  assert.equal(db.get("assistants", assistant).model_id, "ollama/plain:1b");
  assert.equal(
    (
      await mutate("projects.import", {
        project: empty,
        bundle: {
          format: "siaas-project-v1",
          project: { name: "Inert", assistants: [{ name: "One" }] },
        },
      })
    ).result.assistants,
    1,
  );
  assert.ok(
    (
      await sdk.callTool({
        name: "assistants.update",
        arguments: {
          ...member,
          fields: { name: "No", model_id: "x" },
          requestId: randomUUID(),
          expectedRevision: revision(db, project),
        },
      })
    ).isError,
  );
  const selected = { project, resource: action };
  assert.ok(
    (await mutate("actions.assign", { ...selected, enabled: true })).result.ok,
  );
  assert.deepEqual(await list("actions"), [action]);
  const afterSelection = (await sdk.listTools()).tools.map((t) => t.name);
  for (const tool of ["actions.list", "actions.read", "actions.execute"])
    assert(afterSelection.includes(tool));
  const performed = await mutate("actions.execute", {
    ...member,
    resource: action,
  });
  assert.deepEqual(performed.result.documents, [doc.id]);
  assert.ok(!JSON.stringify(performed).includes(hidden.id));
  const assign = { ...member, resource: skillId, enabled: true };
  assert.equal(
    (await mutate("skills.assign", { ...assign, digest: "0".repeat(64) }))
      .error,
    "denied",
  );
  assert.ok(
    (await mutate("skills.assign", { ...assign, digest: skill.digest })).result
      .ok,
  );
  assert.equal(enabledSkills(db, project, assistant)[0].id, skillId);
  assert.ok(
    !JSON.stringify(
      await call("skills.read", { project, resource: skillId }),
    ).includes("Hidden guidance"),
  );
  console.log(
    "PASS authorized lists, updates, stale revision, inert import, assistant creation, native Action projection and pinned Skill",
  );
  for (const url of [
    "https://example.org/?token=hidden",
    "http://127.0.0.1/",
    "https://user:pass@example.org/",
  ])
    assert.ok((await mutate("knowledge.url", { ...member, url })).error);
  const page = await mutate("knowledge.url", {
    ...member,
    url: "https://example.org/reference",
  });
  assert.equal(db.get("documents", page.result.id).enabled, false);
  assert.ok(
    (
      await mutate("knowledge.use", {
        ...allowedDoc,
        kind: "document",
        enabled: false,
      })
    ).result.ok,
  );
  assert.deepEqual(
    (await mutate("actions.execute", { ...member, resource: action })).result
      .documents,
    [],
  );
  assert.ok(
    (
      await mutate("knowledge.use", {
        ...allowedDoc,
        kind: "document",
        enabled: true,
      })
    ).result.ok,
  );
  const link = (resource) => mutate("knowledge.link", { ...member, resource });
  assert.equal((await link(randomUUID())).error, "denied");
  await ui("forget", { id: cancelled });
  assert.equal((await link(cancelled)).error, "denied");
  writeFileSync(local, "changed");
  assert.equal((await link(fileId)).error, "denied");
  writeFileSync(local, "unshared-payload");
  const copy = await link(fileId);
  assert.deepEqual(Object.keys(copy.result), ["id"]);
  assert.equal(db.get("documents", copy.result.id).assistant_id, assistant);
  const linked = await link(folderId);
  assert.equal(db.get("knowledge_sources", linked.result.id).path, folder);
  assert.deepEqual(Object.keys(linked.result), ["id"]);
  assert.ok(
    (
      await sdk.callTool({
        name: "knowledge.link",
        arguments: {
          ...member,
          resource: fileId,
          path: outside,
          expectedRevision: revision(db, project),
          requestId: randomUUID(),
        },
      })
    ).isError,
  );
  assert.doesNotMatch(
    JSON.stringify([
      linked,
      copy,
      page,
      performed,
      db.sql.prepare("SELECT * FROM application_events").all(),
    ]),
    /sensitive-local|folder-payload|forbidden.txt|example.org|hidden-title|unshared-payload/,
  );
  console.log(
    "PASS approved root, symlink rejection, opaque file and folder references, no network by URL association, revocation, redaction and no path injection",
  );
  const parity = {
    name: "Parity",
    color: "#123456",
    description: "Three adapters",
  };
  const desktopRow = await app.get("/api/projects", parity, 201);
  const grantInternal = {
    kind: "internal",
    profile: db,
    subject: randomUUID(),
    generation: 1,
    expires: Date.now() + 10000,
    rights: [{ operation: "projects.create", decision: "allow" }],
  };
  const internal = bindApplication(db, { current: () => grantInternal });
  const localRow = await internal("projects.create", parity, {
    requestId: randomUUID(),
  });
  const remoteRow = await call("projects.create", {
    ...parity,
    requestId: randomUUID(),
  });
  const ids = [
    desktopRow.id,
    localRow.result.project.id,
    remoteRow.result.project.id,
  ];
  assert.equal(new Set(ids).size, 3);
  for (const id of ids) {
    const row = db.get("projects", id);
    for (const [k, v] of Object.entries({
      ...parity,
      tenant_id: app.tenant_id,
    }))
      assert.equal(row[k], v);
    assert.equal(
      (await call("projects.read", { project: id })).error,
      "denied",
    );
  }
  for (const operation of [
    "projects.delete",
    "skills.execute",
    "mcp.invoke",
    "settings.update",
    "knowledge.upload",
  ]) {
    await ui(
      "register",
      {
        client: {
          ...client,
          rights: [{ operation, project, decision: "allow" }],
        },
      },
      403,
    );
    await assert.rejects(
      internal(operation, { project }, { requestId: randomUUID() }),
    );
  }
  console.log(
    "PASS desktop HTTP, in-process and inbound creation parity, no implicit read, unsupported operations unavailable",
  );
  const create = { name: "only once", requestId: randomUUID() };
  const both = await Promise.all([
    call("projects.create", create),
    call("projects.create", create),
  ]);
  assert.equal(both.filter((r) => r.error === "duplicate").length, 1);
  assert.equal(both.filter((r) => r.result?.project?.id).length, 1);
  const legacyReply = await post(
    { "mcp-protocol-version": "2025-11-25" },
    JSON.stringify({
      id: 9,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "projects.create", arguments: create },
    }),
  );
  assert.equal(legacyReply.status, 200);
  assert.match(legacyReply.headers.get("content-type"), /^text\/event-stream/);
  const event = JSON.parse(
    (await legacyReply.text()).match(/^data: (.*)$/m)[1],
  );
  assert.equal(JSON.parse(event.result.content[0].text).error, "duplicate");
  console.log(
    "PASS cross-revision DPoP idempotency, legacy SSE duplicate refused",
  );
  // Keep the body incomplete until the old access grant has been rotated.
  const interruptedBody = last.body
    .replace(create.requestId, randomUUID())
    .replace("only once", "withdrawn");
  assert.notEqual(interruptedBody, last.body);
  const partial = request(resource, {
    method: "POST",
    headers: { ...last.headers, ...(await headers()) },
  });
  const response = once(partial, "response", {
    signal: AbortSignal.timeout(8000),
  });
  partial.write(interruptedBody.slice(0, -1));
  await wait(100);
  await rotate();
  partial.end(interruptedBody.slice(-1));
  const [blocked] = await response;
  blocked.resume();
  assert.equal(blocked.statusCode, 401);
  assert.ok(!app.db.rows("projects").some((r) => r.name === "withdrawn"));
  console.log(
    "PASS wrong proof key and rotation during incomplete create request, zero effects",
  );
  const id = both.find((r) => r.result).result.project.id;
  assert.equal((await call("projects.read", { project: id })).error, "denied");
  assert.ok(
    (
      await sdk.callTool({
        name: "projects.create",
        arguments: { ...create, subject: client_id },
      })
    ).isError,
  );
  console.log(
    "PASS scoped metadata, isolation, Ask, deterministic execution, no nesting, concurrent duplicate and self-grant denial",
  );
  const eventCount = () =>
    app.db.sql.prepare("SELECT count(*) n FROM application_events").get().n;
  const before = eventCount();
  const interrupted = request(resource, {
    method: "POST",
    headers: { ...(await headers()), ...last.headers },
  });
  interrupted.on("error", () => {});
  interrupted.write("{");
  await wait(100);
  await sdk.close();
  await ui("restart");
  interrupted.destroy();
  assert.equal(eventCount(), before);
  assert.equal((await post()).status, 401);
  await rotate();
  await ui("stop");
  await app.stop();
  child = spawn();
  await message(child);
  assert.equal((await fetch(authUrl, { redirect: "manual" })).status, 400);
  const duplicate = spawn();
  assert.equal((await once(duplicate, "exit"))[0], 1);
  await rotate();
  sdk = await connect();
  assert.equal((await call("projects.read", { project })).result.id, project);
  assert.equal(
    (await call("assistants.read", { project, assistant })).error,
    "approval_required",
  );
  await sdk.close();
  const ready = message(child);
  child.send("restart");
  await ready;
  await rotate();
  await stop(child, true);
  child = spawn();
  await message(child);
  assert.equal((await post()).status, 401);
  await rotate();
  sdk = await connect();
  assert.equal((await call("projects.create", create)).error, "duplicate");
  assert.equal(
    app.db.rows("projects").filter((r) => r.name === create.name).length,
    1,
  );
  assert.equal(
    app.db.sql.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  );
  assert.ok(
    !JSON.stringify(
      app.db.sql.prepare("SELECT * FROM application_events").all(),
    ).includes(issued.access_token),
  );
  const budget = new DatabaseSync(
    join(fixtureEnv(app.dir).SIAAS_DATA_DIR, "rc9-authorization.sqlite"),
  );
  budget.exec("UPDATE admission SET calls=99998");
  budget.close();
  assert.equal((await call("projects.read", { project })).result.id, project);
  const finalRead = await post(last.headers, last.body);
  assert.equal(finalRead.status, 200);
  assert.equal(finalRead.headers.get("siaas-calls-remaining"), "0");
  await finalRead.text();
  const receipts = eventCount();
  const full = await post(last.headers, last.body);
  assert.equal(full.status, 429);
  assert.equal(eventCount(), receipts);
  assert((await sdk.listTools()).tools.length > 0);
  console.log(
    "PASS admitted final read, warning, HTTP 429 before effects and continued discovery",
  );
  await sdk.close();
  await oauth("/revoke", { client_id, token: issued.refresh_token });
  assert.equal((await post()).status, 401);
  await oauth(
    "/token",
    {
      client_id,
      grant_type: "refresh_token",
      refresh_token: issued.refresh_token,
      resource,
    },
    400,
  );
  await stop(child);
  console.log(
    "PASS desktop restart, single headless owner, UI-closed refresh, SIGKILL recovery, idempotency, SQLite integrity, revocation, graceful shutdown",
  );
} finally {
  await sdk?.close().catch(() => {});
  if (child && child.exitCode === null && !child.signalCode)
    await stop(child, true);
  await app.close();
}

// Run in a separate process. Only this test process and the optional disposable
// n8n children trust the public leaf. No user trust store or profile is touched.
import assert from "node:assert/strict";
import { mkdtempSync, chmodSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { once } from "node:events";
import { setDefaultCACertificates } from "node:tls";
import { setTimeout as wait } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LocalDatabase } from "../src/lib/local/database.ts";
import { LOCAL_USER_ID } from "../src/lib/runtime.ts";
import { desktopController } from "../src/lib/local/inbound/runtime.ts";
import { token, digest } from "../src/lib/local/inbound/proof.ts";

const tmp = mkdtempSync(join(tmpdir(), "siaas-compat-"));
const host = "127.0.0.1",
  socket = createServer().listen(0, host);
await once(socket, "listening");
const port = socket.address().port;
socket.close();
await once(socket, "close");
const origin = "http://127.0.0.1:18800";
Object.assign(process.env, {
  SIAAS_RUNTIME: "desktop",
  SIAAS_DESKTOP_ORIGIN: origin,
  SIAAS_DESKTOP_KEY: token(),
});
const db = new LocalDatabase(tmp);
const create = (name) =>
  db.put("projects", { name, tenant_id: LOCAL_USER_ID }).id;
const project = create("SyntheticReadOK"),
  other = create("SyntheticHidden");
const controller = desktopController(db);
const admin = (action, data = {}) =>
  controller.desktop(
    new Request(origin, {
      method: "POST",
      headers: {
        origin,
        host: new URL(origin).host,
        "x-siaas-desktop-key": process.env.SIAAS_DESKTOP_KEY,
      },
    }),
    { action, ...data },
  );
const settings = { enabled: true, host, port },
  base = "https://" + host + ":" + port,
  resource = base + "/mcp";
const redirect_uri = "http://127.0.0.1:5678/rest/oauth2-credential/callback";
const scope = "projects.read";
const client = {
  name: "Synthetic",
  redirect: redirect_uri,
  expires: Date.now() + 3600000,
  mode: "bearer",
  acknowledgeReplay: true,
  rights: [{ operation: scope, project, decision: "allow" }],
};
const enroll = async (name) =>
  (await admin("register", { client: { ...client, name } })).id;
const revoke = (id) => admin("revoke", { id });
const readJSON = async (url) => {
  const r = await fetch(url, { redirect: "error" });
  assert.equal(r.status, 200);
  return r.json();
};
const asUrl = base + "/.well-known/oauth-authorization-server";
function verify(as) {
  assert.equal(as.issuer, base);
  for (const [field, path] of [
    ["authorization", "authorize"],
    ["token", "token"],
    ["revocation", "revoke"],
  ])
    assert.equal(as[field + "_endpoint"], base + "/" + path);
  assert.equal(as.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
}
function callback(url, state) {
  assert.equal(url.origin + url.pathname, redirect_uri);
  for (const [k, v] of [
    ["state", state],
    ["iss", base],
  ])
    assert.deepEqual(url.searchParams.getAll(k), [v]);
  assert.equal(url.searchParams.getAll("code").length, 1);
  return url.searchParams.get("code");
}
async function consent(url) {
  const r = fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
  });
  for (let i = 0; i < 200; i++) {
    const [pending] = (await admin("status")).pending;
    if (pending) {
      assert.equal(pending.client, url.searchParams.get("client_id"));
      assert.equal(pending.scope, scope);
      await admin("consent", { id: pending.id, allow: true });
      break;
    }
    await wait(10);
  }
  const response = await r;
  assert.equal(response.status, 302);
  const reply = new URL(response.headers.get("location"));
  callback(reply, url.searchParams.get("state"));
  return reply;
}
async function exchange(params, status = 200, headers = {}) {
  const r = await fetch(base + "/token", {
    method: "POST",
    redirect: "error",
    headers,
    body: new URLSearchParams(params),
  });
  assert.equal(r.status, status);
  if (status !== 200) return;
  const pair = await r.json();
  assert.equal(pair.scope, scope);
  assert.equal(pair.token_type, "Bearer");
  assert.equal(pair.expires_in, 120);
  return pair;
}
async function grant(client_id, negative = false) {
  const code_verifier = token(),
    state = token() + "+/=";
  const query = {
    response_type: "code",
    client_id,
    redirect_uri,
    scope,
    resource,
    state,
    code_challenge: digest(code_verifier),
    code_challenge_method: "S256",
  };
  const url = (changes = {}) =>
    new URL(
      base + "/authorize?" + new URLSearchParams({ ...query, ...changes }),
    );
  if (negative) {
    for (const changes of [
      { state: "short" },
      { state: "a".repeat(513) },
      { state: state + "\n" },
      { scope: "projects.create" },
      { resource: base + "/other" },
      { redirect_uri: redirect_uri + "/" },
      { dpop_jkt: token() },
    ])
      assert.equal(
        (
          await fetch(url(changes), {
            redirect: "manual",
            signal: AbortSignal.timeout(2000),
          })
        ).status,
        400,
      );
    assert.equal((await fetch(url() + "&state=duplicate")).status, 400);
  }
  const reply = await consent(url());
  if (negative)
    for (const k of ["iss", "state"]) {
      const copy = new URL(reply);
      copy.searchParams.set(k, "https://wrong.invalid");
      assert.throws(() => callback(copy, state));
      copy.searchParams.delete(k);
      assert.throws(() => callback(copy, state));
    }
  const params = {
    grant_type: "authorization_code",
    code: callback(reply, state),
    code_verifier,
    client_id,
    redirect_uri,
    resource,
  };
  if (negative) {
    await exchange({ ...params, redirect_uri: redirect_uri + "/" }, 400);
    await exchange({ ...params, code_verifier: token() }, 400);
    await exchange({ ...params, resource: base + "/other" }, 400);
    await exchange(params, 400, { DPoP: "unexpected" });
  }
  const pair = await exchange(params);
  if (negative) await exchange(params, 400);
  return pair;
}
const refresh = (client_id, pair, status, changes = {}, headers) =>
  exchange(
    {
      client_id,
      resource,
      grant_type: "refresh_token",
      refresh_token: pair.refresh_token,
      ...changes,
    },
    status,
    headers,
  );
const v1 = "2025-11-25",
  v2 = "2026-07-28",
  version = "mcp-protocol-version";
const rpc = (method, params = {}) => ({
  id: 42,
  jsonrpc: "2.0",
  method,
  params,
});
const legacy = { [version]: v1 };
function modern(method, name, args) {
  const params = {
    _meta: {
      "io.modelcontextprotocol/protocolVersion": v2,
      "io.modelcontextprotocol/clientInfo": { name: "reference", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  };
  const headers = { [version]: v2, "mcp-method": method };
  if (name) {
    headers["mcp-name"] = name;
    Object.assign(params, { name, arguments: args });
  }
  return { headers, body: rpc(method, params) };
}
const post = (pair, headers = legacy, msg = rpc("tools/list")) =>
  fetch(resource, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...(pair ? { authorization: "Bearer " + pair.access_token } : {}),
      ...headers,
    },
    body: JSON.stringify(msg),
    redirect: "error",
  });
const status = async (expected, ...args) =>
  assert.equal((await post(...args)).status, expected);
try {
  const alternate = port === 8976 ? 8977 : 8976;
  const disabled = { ...settings, enabled: false };
  await admin("configure", { settings: disabled });
  await assert.rejects(admin("configure", { settings }));
  const first = (await admin("certificate", { previous: null })).certificate;
  await assert.rejects(admin("certificate", { previous: null }));
  const { certificate } = await admin("certificate", {
    previous: first.fingerprint,
  });
  assert.notEqual(certificate.fingerprint, first.fingerprint);
  if (process.platform !== "win32") {
    const file = join(tmp, "rc9-listener.key");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    chmodSync(file, 0o644);
    await assert.rejects(admin("configure", { settings }));
    chmodSync(file, 0o600);
  }
  await assert.rejects(
    admin("configure", { settings: { ...settings, port: alternate } }),
  );
  assert.deepEqual((await admin("status")).settings, disabled);
  await admin("configure", { settings });
  await assert.rejects(
    admin("configure", { settings: { ...disabled, port: alternate } }),
  );
  await admin("start");
  await assert.rejects(
    admin("certificate", { previous: certificate.fingerprint }),
  );
  await assert.rejects(readJSON(asUrl));
  setDefaultCACertificates([first.pem]);
  await assert.rejects(readJSON(asUrl));
  setDefaultCACertificates([certificate.pem]);
  const rs = await readJSON(base + "/.well-known/oauth-protected-resource/mcp");
  assert.equal(rs.resource, resource);
  assert.deepEqual(rs.authorization_servers, [base]);
  const as = await readJSON(asUrl);
  verify(as);
  assert.throws(() => verify({ ...as, issuer: base + "/other" }));
  assert.doesNotMatch((await post()).headers.get("www-authenticate"), /Bearer/);
  console.log(
    "PASS missing, untrusted and rotated leaf, owner-only key, live replacement blocked, exact HTTPS metadata and issuer",
  );
  for (const bad of [
    { mode: undefined },
    { acknowledgeReplay: false },
    { thumb: token() },
    { rights: [{ operation: "projects.create", decision: "allow" }] },
  ])
    await assert.rejects(admin("register", { client: { ...client, ...bad } }));
  const id = await enroll("Reader"),
    second = await enroll("Other");
  const { name, redirect, expires, rights } = client;
  const { id: dpop } = await admin("register", {
    client: { name, redirect, expires, rights, thumb: token() },
  });
  assert.match((await post()).headers.get("www-authenticate"), /Bearer/);
  const pair = await grant(id, true);
  for (const changed of [
    { ...settings, port: alternate },
    { ...disabled, port: alternate },
    { ...settings, port: 0 },
    { ...settings, host: "0.0.0.0" },
  ]) {
    await assert.rejects(admin("configure", { settings: changed }));
    const snapshot = await admin("status");
    assert.equal(snapshot.running, true);
    assert.equal(snapshot.endpoint, resource);
    assert.deepEqual(snapshot.settings, settings);
    assert(snapshot.clients.some((c) => c.id === id));
    await status(200, pair);
  }
  console.log(
    "PASS rejected transitions preserve running endpoint, registration and live access",
  );
  await status(401, pair, { ...legacy, DPoP: "unexpected" });
  await status(401, pair, {
    ...legacy,
    authorization: "DPoP " + pair.access_token,
  });
  await refresh(second, pair, 400);
  await refresh(dpop, pair, 400);
  await refresh(id, pair, 400, { scope: "projects.create" });
  await refresh(id, pair, 400, {}, { DPoP: "unexpected" });
  console.log(
    "PASS explicit read-only enrollment, opaque state, exact callback, PKCE, one-use code, scope, audience and mode separation",
  );
  const offer = await post(
    pair,
    {},
    rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "older", version: "1" },
    }),
  );
  assert.equal(offer.status, 200);
  assert.equal(
    JSON.parse((await offer.text()).match(/^data: (.*)$/m)[1]).result
      .protocolVersion,
    v1,
  );
  const badVersion = await post(pair, { [version]: "2025-06-18" });
  assert.equal(badVersion.status, 400);
  const error = (await badVersion.json()).error;
  assert.equal(error.code, -32022);
  assert.deepEqual(error.data.supported, [v2, v1]);
  console.log(
    "PASS older initialize only receives 2025-11-25 counteroffer, unsupported wire version refused",
  );
  const sdk = new Client({ name: "reference", version: "1.0.0" });
  await sdk.connect(
    new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: {
        headers: { Authorization: "Bearer " + pair.access_token },
      },
    }),
  );
  assert.deepEqual((await sdk.listTools()).tools.map((t) => t.name).sort(), [
    "projects.list",
    "projects.read",
  ]);
  const read = async (project) =>
    JSON.parse(
      (await sdk.callTool({ name: scope, arguments: { project } })).content[0]
        .text,
    );
  assert.equal((await read(project)).result.id, project);
  assert.equal((await read(other)).error, "denied");
  await sdk.close();
  const m = modern("tools/call", scope, { project });
  const result = await post(pair, m.headers, m.body);
  assert.equal(result.status, 200);
  assert.equal(
    JSON.parse((await result.json()).result.content[0].text).result.id,
    project,
  );
  for (const [h, msg] of [
    [{}, rpc("tools/list")],
    [legacy, m.body],
    [{ ...m.headers, ...legacy }, m.body],
    [legacy, rpc("server/discover")],
    [{ [version]: v2 }, m.body],
    [m.headers, rpc("tools/call", { name: scope, arguments: { project } })],
    [{ ...m.headers, "mcp-name": "projects.list" }, m.body],
    [legacy, { ...rpc("tools/list"), id: undefined }],
    [
      {},
      rpc("initialize", {
        protocolVersion: v2,
        capabilities: {},
        clientInfo: { name: "forbidden", version: "1" },
      }),
    ],
    [{ [version]: "2025-06-18" }, rpc("tools/list")],
  ])
    await status(400, pair, h, msg);
  await status(
    403,
    pair,
    legacy,
    rpc("tools/call", { name: "projects.create", arguments: {} }),
  );
  console.log(
    "PASS SDK 1.32.2 initialize, discovery and scoped read, modern JSON read, cross-project denial, unsupported and mixed revisions rejected",
  );
  await admin("restart");
  await status(401, pair);
  const rotated = await refresh(id, pair);
  await status(200, rotated);
  await refresh(id, pair, 400);
  await status(401, rotated);
  await refresh(id, rotated, 400);
  const fresh = await grant(second);
  await status(200, fresh);
  await revoke(second);
  await status(401, fresh);
  await refresh(second, fresh, 400);
  await revoke(id);
  await revoke(dpop);
  console.log(
    "PASS restart, persisted rotation, replay invalidates family, individual revocation",
  );
  const retained = await enroll("Callback");
  assert.equal(
    (await admin("configure", { settings: disabled })).running,
    false,
  );
  await assert.rejects(
    admin("configure", { settings: { ...disabled, port: 5678 } }),
  );
  const collision = createServer().listen(0, host);
  await once(collision, "listening");
  try {
    const blocked = { ...settings, port: collision.address().port };
    const off = { ...blocked, enabled: false };
    await admin("configure", { settings: off });
    await admin("configure", { settings: blocked });
    await assert.rejects(admin("start"));
    const refused = await admin("status");
    assert.equal(refused.running, false);
    assert.deepEqual(refused.settings, blocked);
    await admin("configure", { settings: off });
    console.log("PASS occupied port fails without reassignment");
  } finally {
    collision.close();
  }
  await admin("configure", { settings: { ...disabled, port: alternate } });
  await admin("configure", { settings: disabled });
  await admin("configure", { settings });
  assert.equal((await admin("start")).endpoint, resource);
  await revoke(retained);
  console.log(
    "PASS disabled-only change, callback exclusion, explicit enable and start",
  );
  if (process.argv[2]) {
    const { workflows } = await import("./fixtures/rc9-native.mjs");
    await workflows({
      entry: resolve(process.argv[2]),
      resource,
      project,
      other,
      pem: certificate.pem,
      redirect_uri,
      enroll,
      revoke,
      consent,
      grant,
      refresh,
      modern,
      status,
    });
  }
} finally {
  await controller.close();
  db.close();
  rmSync(tmp, { recursive: true, force: true });
}

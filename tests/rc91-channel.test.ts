import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:https";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { decodeJwt } from "jose";
import {
  provision,
  publicIdentity,
  serverIdentity,
} from "../src/lib/local/inbound/certificate";
import { token, proof } from "../src/lib/local/inbound/proof";
import {
  discover,
  issuer,
  leaf,
  target,
  type Target,
} from "../src/lib/local/peer/channel";
import { responseCode } from "../src/lib/local/peer/callback";
import { identity, issued, post, type Peer } from "../src/lib/local/peer/oauth";
import { remoteEndpoint } from "../src/lib/local/mcp/http";

test("exact callback, state, code and response issuer", () => {
  const uri = "http://127.0.0.1:28091/siaas/return",
    iss = "https://127.0.0.1:28976",
    state = token(),
    code = token();
  const valid = uri + "?" + new URLSearchParams({ state, iss, code });
  assert.equal(responseCode(valid, uri, state, iss), code);
  for (const bad of [
    valid.replace("127.0.0.1", "localhost"),
    valid.replace("28091", "28092"),
    valid.replace("/return", "/other"),
    valid.replace("127.0.0.1", "127.0.0.1@invalid.example"),
    valid + "#fragment",
    valid + "&code=" + code,
    valid + "&error=access_denied",
    valid.replace(state, token()),
    valid.replace("28976", "28975"),
    valid.replace(code, "invalid"),
    valid.replace("code=", "state="),
  ])
    assert.throws(() => responseCode(bad, uri, state, iss));
});

test("strict native grant, proof binding, replay inputs, expiry and no Bearer downgrade", async () => {
  const key = await identity(),
    access = token();
  const p: Peer = {
    target: { instance: "primary", port: 8976, pem: "", fingerprint: "" },
    peer: token(),
    port: 17861,
    scope: "projects.read",
    client: randomUUID(),
    thumb: key.thumb,
    privateKey: key.privateKey,
  };
  const iss = issuer(p.target),
    resource = iss + "/mcp";
  const valid = {
    siaas_instance: "primary",
    siaas_peer: p.peer,
    siaas_until: Date.now() + 3600000,
    iss,
    resource,
    siaas_jkt: p.thumb,
    scope: p.scope,
    token_type: "DPoP",
    access_token: access,
    refresh_token: token(),
    expires_in: 300,
  };
  assert.equal(issued(p, valid).token_type, "DPoP");
  for (const n of [0, 128])
    assert.equal(
      issued(p, { ...valid, siaas_refresh_remaining: n })
        .siaas_refresh_remaining,
      n,
    );
  for (const n of [-1, 0.5, 129])
    assert.throws(() => issued(p, { ...valid, siaas_refresh_remaining: n }));
  for (const bad of [
    { iss: iss + "/" },
    { resource: iss },
    { scope: "actions.read" },
    { token_type: "Bearer" },
    { expires_in: 0 },
    { expires_in: 301 },
    { siaas_until: Date.now() - 1 },
    { siaas_peer: token() },
    { siaas_jkt: token() },
    { siaas_instance: "secondary" },
    { refresh_token: access },
  ])
    assert.throws(() => issued(p, { ...valid, ...bad }));
  const jwt = await key.sign(resource, access),
    first = await proof(jwt, resource, access);
  assert.equal(first.thumb, key.thumb);
  assert.notEqual(
    first.id,
    (await proof(await key.sign(resource, access), resource, access)).id,
  );
  await assert.rejects(proof(jwt, iss, access));
  await assert.rejects(proof(jwt, resource, token()));
});

test("leaf expiry, authority, duplicate pins, unknown cert, metadata and redirects fail closed", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "peer-tls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cert = publicIdentity(provision(dir)),
    tls = serverIdentity(dir, cert.pem);
  const wrong = publicIdentity(provision(dir));
  const { pem, fingerprint } = cert;
  assert.throws(() => leaf(pem + wrong.pem));
  t.mock.method(Date, "now", () => cert.expires);
  assert.throws(() => leaf(pem));
  t.mock.restoreAll();
  const fixture = { instance: "primary", pem, fingerprint, port: 8976 };
  for (const extra of [
    { hostname: "localhost" },
    { path: "/other" },
    { port: "8976" },
    { user: "other" },
    { url: "https://127.0.0.1:8976/mcp" },
  ])
    assert.throws(() => target.parse({ ...fixture, ...extra }));
  assert.throws(() => remoteEndpoint("https://127.0.0.1:8976/mcp", true));
  let calls = 0,
    mode = "redirect";
  const srv = createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    calls++;
    if (mode === "redirect") {
      res.writeHead(302, { location: "https://127.0.0.1:1/token" }).end();
      return;
    }
    res.setHeader("content-type", "application/json");
    const url = "https://" + req.headers.host;
    res.end(
      JSON.stringify(
        req.url?.endsWith("/mcp")
          ? {
              resource: url + "/mcp",
              authorization_servers: [url],
              dpop_signing_alg_values_supported: ["ES256"],
            }
          : {
              issuer: url,
              siaas_instance: "primary",
              siaas_peer: token(),
              authorization_endpoint: url + "/authorize",
              token_endpoint: url + "/token",
              revocation_endpoint: url + "/revoke",
              authorization_response_iss_parameter_supported: true,
              response_types_supported: ["code"],
              grant_types_supported: ["authorization_code", "refresh_token"],
              code_challenge_methods_supported: ["S256"],
              dpop_signing_alg_values_supported: ["ES256"],
              [mode]: url + "/elsewhere",
            },
      ),
    );
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => {
    srv.close();
    srv.closeAllConnections();
  });
  const addr = srv.address();
  assert(addr && typeof addr !== "string");
  const endpoint = target.parse({ ...fixture, port: addr.port });
  const signal = AbortSignal.timeout(10000);
  await assert.rejects(
    discover(
      { ...endpoint, pem: wrong.pem, fingerprint: wrong.fingerprint },
      signal,
    ),
  );
  await assert.rejects(
    discover({ ...endpoint, fingerprint: wrong.fingerprint }, signal),
  );
  assert.equal(calls, 0);
  await assert.rejects(discover(endpoint, signal));
  assert.equal(calls, 1);
  for (mode of [
    "issuer",
    "authorization_endpoint",
    "token_endpoint",
    "revocation_endpoint",
    "siaas_instance",
  ])
    await assert.rejects(discover(endpoint, signal));
});

test("nonce challenge retries once with a new bound proof and rejects a repeated challenge", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "peer-nonce-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { pem, fingerprint } = publicIdentity(provision(dir)),
    tls = serverIdentity(dir, pem);
  const proofs: string[] = [],
    nonce = token();
  const server = createServer({ cert: pem, key: tls.key }, (req, res) => {
    proofs.push(String(req.headers.dpop));
    req.resume();
    res
      .writeHead(400, {
        "DPoP-Nonce": nonce,
        "content-type": "application/json",
      })
      .end(JSON.stringify({ error: "use_dpop_nonce" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const target: Target = {
    instance: "primary",
    port: addr.port,
    pem,
    fingerprint,
  };
  const { thumb, privateKey } = await identity();
  const result = await post(
    { thumb, privateKey, target, peer: token(), port: 17861 },
    "/token",
    "",
    AbortSignal.timeout(5000),
  );
  assert.equal(result.status, 400);
  assert.equal(proofs.length, 2);
  for (const jwt of proofs)
    assert.equal((await proof(jwt, issuer(target) + "/token")).thumb, thumb);
  assert.equal(decodeJwt(proofs[0]).nonce, undefined);
  assert.equal(decodeJwt(proofs[1]).nonce, nonce);
  assert.notEqual(decodeJwt(proofs[0]).jti, decodeJwt(proofs[1]).jti);
});

import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  generateKeyPair,
  exportJWK,
  calculateJwkThumbprint,
  SignJWT,
} from "jose";
import { LocalDatabase } from "../src/lib/local/database";
import { claimProfile } from "../src/lib/local/profile-owner";
import { Security } from "../src/lib/local/inbound/security";
import { digest, token } from "../src/lib/local/inbound/proof";
import { headless } from "../src/lib/local/inbound/runtime";
import { bindApplication } from "../src/lib/local/application";

test("profile owner fences concurrent desktop/headless admission and disabled starts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wp02-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new LocalDatabase(dir);
  const s = new Security(dir, true);
  assert.equal(s.config().enabled, false);
  s.close();
  db.close();
  const release = claimProfile(dir);
  assert.throws(() => claimProfile(dir));
  await assert.rejects(headless(dir), /in use/);
  release();
  await assert.rejects(headless(dir), /Disabled/);
  claimProfile(dir)();
});

test("desktop-bound registration, consent, key binding, expiry, replay, revocation and no stored credentials", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wp02-"));
  const db = new LocalDatabase(dir);
  const s = new Security(dir, true);
  const origin = "http://127.0.0.1:41214",
    key = randomUUID();
  const env = {
    SIAAS_RUNTIME: "desktop",
    SIAAS_DESKTOP_ORIGIN: origin,
    SIAAS_DESKTOP_KEY: key,
  };
  const old = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const k in env)
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    s.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const admin = (action: string, data = {}, secret = key) =>
    s.administer(
      new Request(origin, {
        method: "POST",
        headers: {
          host: new URL(origin).host,
          origin,
          "x-siaas-desktop-key": secret,
        },
      }),
      { action, ...data },
    );
  const settings = { enabled: true, host: "127.0.0.1", port: 8976 };
  assert.throws(() => admin("configure", { settings }, randomUUID()));
  for (const invalid of [
    { host: "0.0.0.0" },
    { host: "localhost" },
    { port: 0 },
    { port: 65536 },
    { enabled: 1 },
  ])
    assert.throws(() =>
      admin("configure", { settings: { ...settings, ...invalid } }),
    );
  assert.throws(() => admin("certificate", { previous: null }, randomUUID()));
  admin("certificate", { previous: null });
  const until = s.tls().until;
  t.mock.method(Date, "now", () => until);
  assert.throws(() => admin("configure", { settings }));
  const expired = admin("status");
  assert.ok(
    "certificate" in expired &&
      expired.certificate &&
      "valid" in expired.certificate &&
      expired.certificate.valid === false,
  );
  t.mock.restoreAll();
  admin("configure", { settings });
  const keys = await generateKeyPair("ES256"),
    jwk = await exportJWK(keys.publicKey);
  const thumb = await calculateJwkThumbprint(jwk);
  const redirect_uri = "http://127.0.0.1:44551/callback";
  const scope = "projects.create";
  const client = {
    name: "test",
    thumb,
    redirect: redirect_uri,
    expires: Date.now() + 3600000,
    rights: [{ operation: scope, decision: "allow" }],
  };
  assert.throws(() =>
    admin("register", {
      client: { ...client, redirect: "https://other.invalid" },
    }),
  );
  assert.throws(() =>
    admin("register", {
      client: {
        ...client,
        rights: [{ operation: "settings.write", decision: "allow" }],
      },
    }),
  );
  assert.throws(() =>
    admin("register", {
      client: { ...client, rights: [...client.rights, ...client.rights] },
    }),
  );
  const result = admin("register", { client });
  assert.throws(() =>
    admin("configure", { settings: { ...settings, port: 44551 } }),
  );
  if (!("id" in result)) throw Error();
  const client_id = result.id;
  const sig = new AbortController();
  const signal = sig.signal;
  const code_verifier = token(),
    resource = s.resource;
  const q = {
    response_type: "code",
    client_id,
    redirect_uri,
    resource,
    scope,
    state: token(),
    code_challenge_method: "S256",
    code_challenge: digest(code_verifier),
  };
  for (const bad of [
    { scope: "assistants.execute" },
    { client_id: randomUUID() },
    { code_challenge_method: "plain" },
    { resource: origin },
    { redirect_uri: redirect_uri + "x" },
    { dpop_jkt: token() },
  ])
    await assert.rejects(s.authorize({ ...q, ...bad }, signal));
  const cancelled = s.authorize(q, signal);
  sig.abort();
  await assert.rejects(cancelled);
  const live = new AbortController().signal;
  const consent = async (allow: boolean) => {
    const response = s.authorize(q, live);
    const status = admin("status");
    if (!status.pending) throw Error();
    const id = status.pending[0].id;
    admin("consent", { id, allow });
    assert.throws(() => admin("consent", { id, allow: true }));
    return new URL(await response).searchParams;
  };
  assert.equal((await consent(false)).get("error"), "access_denied");
  const code = (await consent(true)).get("code");
  const sign = async (path: string, access?: string, claims = {}) =>
    new SignJWT({
      htu: s.issuer + path,
      htm: "POST",
      jti: randomUUID(),
      iat: Math.floor(Date.now() / 1000),
      ath: access ? digest(access) : undefined,
      ...claims,
    })
      .setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk })
      .sign(keys.privateKey);
  const grant = {
    grant_type: "authorization_code",
    code,
    client_id,
    code_verifier,
    resource,
    redirect_uri,
  };
  for (const bad of [
    { code_verifier: token() },
    { resource: origin },
    { code: token() },
  ])
    await assert.rejects(
      s.issue({ ...grant, ...bad }, await sign("/token"), live),
    );
  const issued = await s.issue(grant, await sign("/token"), live);
  await assert.rejects(s.issue(grant, await sign("/token"), live));
  const access = issued.access_token,
    header = "DPoP " + access;
  for (const bad of [
    { htu: origin },
    { iat: 1 },
    { ath: token() },
    { htm: "GET" },
  ])
    await assert.rejects(
      s.authenticate(db, header, await sign("/mcp", access, bad)),
    );
  const bearer = admin("register", {
    client: {
      name: "Reader",
      redirect: redirect_uri,
      expires: client.expires,
      mode: "bearer",
      acknowledgeReplay: true,
      rights: [
        {
          operation: "projects.read",
          project: randomUUID(),
          decision: "allow",
        },
      ],
    },
  });
  assert.ok("id" in bearer && bearer.id);
  await assert.rejects(s.authenticate(db, "Bearer " + access, undefined));
  await assert.rejects(s.authenticate(db, header, undefined));
  const proof = await sign("/mcp", access);
  const authority = await s.authenticate(db, header, proof);
  await assert.rejects(s.authenticate(db, header, proof));
  const invoke = bindApplication(db, authority);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 301000);
  assert.equal(authority.current(), undefined);
  await assert.rejects(s.authenticate(db, header, await sign("/mcp", access)));
  t.mock.restoreAll();
  const refresh = {
    grant_type: "refresh_token",
    client_id,
    resource,
    refresh_token: issued.refresh_token,
  };
  for (const bad of [
    { scope: "projects.read" },
    { resource: origin },
    { client_id: randomUUID() },
  ])
    await assert.rejects(
      s.issue({ ...refresh, ...bad }, await sign("/token"), live),
    );
  await assert.rejects(
    s.issue({ ...refresh, client_id: bearer.id }, undefined, live),
  );
  await assert.rejects(s.issue(refresh, undefined, live));
  const second = await s.issue(refresh, await sign("/token"), live);
  assert.equal(authority.current(), undefined);
  await assert.rejects(
    invoke("projects.create", { name: "revoked" }, { requestId: randomUUID() }),
  );
  assert.equal(db.rows("projects").length, 0);
  await assert.rejects(s.issue(refresh, await sign("/token"), live));
  await assert.rejects(
    s.issue(
      { ...refresh, refresh_token: second.refresh_token },
      await sign("/token"),
      live,
    ),
  );
  const third = await s.issue(
    { ...grant, code: (await consent(true)).get("code") },
    await sign("/token"),
    live,
  );
  const current = await s.authenticate(
    db,
    "DPoP " + third.access_token,
    await sign("/mcp", third.access_token),
  );
  admin("revoke", { id: client_id });
  assert.equal(current.current(), undefined);
  await assert.rejects(
    s.issue(
      { ...refresh, refresh_token: third.refresh_token },
      await sign("/token"),
      live,
    ),
  );
  const file = readFileSync(join(dir, "rc9-authorization.sqlite"));
  for (const secret of [
    key,
    access,
    issued.refresh_token,
    third.refresh_token,
    proof,
    code!,
    code_verifier,
  ])
    assert.ok(!file.includes(secret));
});

test("persistent admission ceiling survives restart without evicting receipts", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wp05-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  new LocalDatabase(dir).close();
  new Security(dir, true).close();
  const sql = new DatabaseSync(join(dir, "rc9-authorization.sqlite"));
  sql.exec("UPDATE admission SET calls=99999 WHERE id=1");
  sql.close();
  const first = new Security(dir, true);
  assert.equal(first.admit(), true);
  assert.equal(first.admit(), false);
  first.close();
  const second = new Security(dir, false);
  assert.equal(second.admit(), false);
  second.close();
});

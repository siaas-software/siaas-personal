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
    if (!("pending" in status)) throw Error();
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

test("rotation saturation preserves spent proofs across consent, replay, revocation and owner changes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rc9-limits-"));
  const db = new LocalDatabase(dir);
  let s = new Security(dir, true);
  const path = join(dir, "rc9-authorization.sqlite");
  const sql = new DatabaseSync(path);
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
    sql.close();
    s.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const admin = (action: string, data = {}) =>
    s.administer(
      new Request(origin, {
        method: "POST",
        headers: {
          host: new URL(origin).host,
          origin,
          "x-siaas-desktop-key": key,
        },
      }),
      { action, ...data },
    );
  const settings = { enabled: true, host: "127.0.0.1", port: 8976 };
  admin("certificate", { previous: null });
  admin("configure", { settings });
  const redirect_uri = "http://127.0.0.1:44551/callback",
    scope = "projects.read",
    resource = s.resource,
    signal = new AbortController().signal;
  const client = {
    name: "Limit fixture",
    redirect: redirect_uri,
    expires: Date.now() + 10 * 86400000,
    mode: "bearer",
    acknowledgeReplay: true,
    rights: [{ operation: scope, project: randomUUID(), decision: "allow" }],
  };
  function enroll() {
    const row = admin("register", { client });
    if (!("id" in row) || !row.id) throw Error();
    return row.id;
  }
  async function consent(client_id: string) {
    const code_verifier = token();
    const response = s.authorize(
      {
        response_type: "code",
        client_id,
        redirect_uri,
        resource,
        scope,
        state: token(),
        code_challenge_method: "S256",
        code_challenge: digest(code_verifier),
      },
      signal,
    );
    const status = admin("status");
    if (!("pending" in status)) throw Error();
    admin("consent", { id: status.pending[0].id, allow: true });
    const code = new URL(await response).searchParams.get("code");
    return s.issue(
      {
        grant_type: "authorization_code",
        client_id,
        redirect_uri,
        code,
        code_verifier,
        resource,
      },
      undefined,
      signal,
    );
  }
  const rotate = (client_id: string, refresh_token: string) =>
    s.issue(
      { grant_type: "refresh_token", client_id, resource, refresh_token },
      undefined,
      signal,
    );
  const size = () =>
    Number(sql.prepare("PRAGMA page_count").get()?.page_count) *
    Number(sql.prepare("PRAGMA page_size").get()?.page_size);
  const spent = () =>
    Number(sql.prepare("SELECT count(*) n FROM spent").get()?.n);
  const id = enroll(),
    first = await consent(id);
  const before = size();
  const second = await rotate(id, first.refresh_token);
  const fresh = await consent(id);
  assert.equal(spent(), 1);
  await assert.rejects(rotate(id, second.refresh_token));
  await assert.rejects(rotate(id, first.refresh_token));
  await assert.rejects(rotate(id, fresh.refresh_token));
  let current = await consent(id);
  for (let i = 2; i <= 4096; i++) {
    current = await rotate(id, current.refresh_token);
    if (i >= 3968) assert.equal(current.siaas_refresh_remaining, 4096 - i);
  }
  assert.equal(spent(), 4096);
  assert(size() > before);
  t.diagnostic(
    JSON.stringify({
      rotations: spent(),
      beforeBytes: before,
      afterBytes: size(),
    }),
  );
  await assert.rejects(rotate(id, current.refresh_token), /capacity/);
  const auth = await s.authenticate(
    db,
    "Bearer " + current.access_token,
    undefined,
  );
  assert(auth.current());
  await assert.rejects(consent(id), /capacity/);
  assert.equal(auth.current(), undefined);
  await assert.rejects(rotate(id, current.refresh_token));
  sql.exec("UPDATE admission SET calls=99999");
  assert(s.admit());
  assert.equal(s.admissionWarning(), 0);
  assert(!s.admit());
  admin("revoke", { id });
  assert.equal(auth.current(), undefined);
  assert.equal(spent(), 4096);
  const replacement = enroll();
  assert.notEqual(replacement, id);
  const issued = await consent(replacement);
  await assert.rejects(rotate(replacement, current.refresh_token));
  await assert.rejects(rotate(id, current.refresh_token));
  const last = await rotate(replacement, issued.refresh_token);
  // Seed the aggregate boundary with synthetic, still-live retired IDs.
  sql
    .prepare(
      "WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<126975) INSERT INTO spent SELECT 'fixture-'||i,'retired-'||(i/4096),? FROM seq",
    )
    .run(Date.now() + 86400000);
  assert.equal(spent(), 131072);
  await assert.rejects(rotate(replacement, last.refresh_token), /capacity/);
  await s.revoke(
    { client_id: replacement, token: last.refresh_token },
    undefined,
  );
  await assert.rejects(
    s.authenticate(db, "Bearer " + last.access_token, undefined),
  );
  assert.equal(spent(), 131072);
  assert(!s.admit());
  admin("configure", { settings: { ...settings, enabled: false } });
  assert.equal(spent(), 131072);
  admin("configure", { settings });
  s.close();
  s = new Security(dir, true);
  assert(!s.admit());
  assert.equal(spent(), 131072);
  await assert.rejects(rotate(id, first.refresh_token));
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 7 * 86400000 + 1);
  await consent(replacement);
  assert.equal(spent(), 0);
  await assert.rejects(rotate(id, current.refresh_token));
  assert(!s.admit());
  assert.equal(
    sql.prepare("PRAGMA integrity_check").get()?.integrity_check,
    "ok",
  );
});

test("missing or negative admission state cannot reprovision a budget", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rc9-budget-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  new LocalDatabase(dir).close();
  new Security(dir, true).close();
  const sql = new DatabaseSync(join(dir, "rc9-authorization.sqlite"));
  for (const statement of [
    "UPDATE admission SET calls=-1",
    "DELETE FROM admission",
  ]) {
    sql.exec(statement);
    const s = new Security(dir, true);
    assert(!s.admit());
    s.close();
  }
  sql.close();
});

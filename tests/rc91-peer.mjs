// Real HTTPS, owner store, desktop controllers and CLI-independent restart.
// Both profiles and all owner actions are synthetic. No external network.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  statSync,
  copyFileSync,
  renameSync,
} from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { spawn } from "node:child_process";
import { captureSelection } from "../src/lib/local/application-resources.ts";
import { scanFolder } from "../src/lib/local/knowledge.ts";
import { LocalDatabase } from "../src/lib/local/database.ts";
import { LOCAL_USER_ID } from "../src/lib/runtime.ts";
import { claimProfile } from "../src/lib/local/profile-owner.ts";
import { token } from "../src/lib/local/inbound/proof.ts";
import { desktopController } from "../src/lib/local/inbound/runtime.ts";
import { peerController } from "../src/lib/local/peer/controller.ts";
import { vault } from "../src/lib/local/peer/vault.ts";
import { authorization } from "../src/lib/local/peer/callback.ts";
import { identity, exchange, ping } from "../src/lib/local/peer/oauth.ts";
import { send, issuer } from "../src/lib/local/peer/channel.ts";
import policy from "../scripts/lib/rc71.cjs";
const origin = "http://127.0.0.1:18800",
  host = "127.0.0.1",
  key = token();
Object.assign(process.env, {
  SIAAS_RUNTIME: "desktop",
  SIAAS_DESKTOP_ORIGIN: origin,
  SIAAS_DESKTOP_KEY: key,
});
const req = (secret = key) =>
  new Request(origin, {
    method: "POST",
    headers: {
      host: new URL(origin).host,
      origin,
      "x-siaas-desktop-key": secret,
    },
  });
if (process.argv[2] === "refresh") {
  const db = new LocalDatabase(process.argv[3]),
    release = claimProfile(db.directory);
  try {
    const peer = peerController(db);
    const { trust } = await peer(req(), {
      action: "peerRefresh",
      thumb: process.argv[4],
    });
    assert(trust.until > Date.now());
  } finally {
    db.close();
    release();
  }
  process.exit(0);
}
const home = mkdtempSync(join(tmpdir(), "wp02-")),
  signal = AbortSignal.timeout(60000);
function setup(leaf) {
  const directory = join(home, leaf, "profile"),
    id = randomUUID();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  function open() {
    process.env.SIAAS_INSTALLATION_ID = id;
    const release = claimProfile(directory),
      db = new LocalDatabase(directory),
      ctl = desktopController(db),
      peer = peerController(db);
    return {
      db,
      admin: (action, data = {}) => ctl.desktop(req(), { action, ...data }),
      peer: (action, data = {}, secret) =>
        peer(req(secret), { action, ...data }),
      async close() {
        await ctl.close();
        db.close();
        release();
      },
    };
  }
  return {
    directory,
    id,
    open,
    get store() {
      return vault(directory, id);
    },
  };
}
const source = setup(policy.leaf),
  dest = setup(policy.secondaryLeaf);
let a = source.open(),
  b = dest.open();
const port = 28976,
  redirect = 28018,
  scope = "projects.read";
const configure = (enabled) =>
  b.admin("configure", { settings: { host, port, enabled } });
async function consent(job, allow) {
  const pending = Promise.resolve(job);
  pending.catch(() => {});
  for (let i = 0; i < 200; i++) {
    const [q] = (await b.admin("status")).pending;
    if (q) {
      assert.equal(q.scope, scope);
      await b.admin("consent", { id: q.id, allow });
      return pending;
    }
    await Promise.race([
      wait(10),
      pending.then(() => assert.fail("no consent")),
    ]);
  }
  assert.fail("consent not received");
}
try {
  const project = b.db.put("projects", {
    name: "Authorized",
    tenant_id: LOCAL_USER_ID,
  }).id;
  for (const [db, path] of [
    [a.db, dest.directory],
    [b.db, source.directory],
  ]) {
    assert.throws(() => scanFolder(db, path, true));
    assert.throws(() => captureSelection(db, path, path, "folder"));
  }
  console.log(
    "PASS sibling profile denied for folder scanning and MCP selection",
  );
  const { certificate } = await b.admin("certificate", { previous: null });
  const target = {
    instance: "secondary",
    port,
    pem: certificate.pem,
    fingerprint: certificate.fingerprint,
  };
  const trust = { target, confirmed: true, port: redirect };
  assert.equal(
    (await a.peer("peerInspect", { pem: certificate.pem })).fingerprint,
    certificate.fingerprint,
  );
  await assert.rejects(a.peer("peerTrust", trust));
  await configure(true);
  await b.admin("start");
  await assert.rejects(a.peer("peerTrust", trust, token()));
  for (const t of [
    { ...trust, confirmed: false },
    { ...trust, port },
    { ...trust, port: 8976 },
    ...[
      { instance: "primary" },
      { port: 8976 },
      { host: "localhost" },
      { fingerprint: Array(32).fill("00").join(":") },
    ].map((diff) => ({ ...trust, target: { ...target, ...diff } })),
  ])
    await assert.rejects(a.peer("peerTrust", t));
  const info = (await a.peer("peerTrust", trust)).trust;
  const { thumb } = info;
  assert.equal((await b.admin("status")).clients.length, 0);
  assert(!(await a.admin("status")).settings.enabled);
  assert.equal((await b.peer("peerStatus")).trust, null);
  const enroll = async (t, uri = info.callback) =>
    (
      await b.admin("register", {
        client: {
          mode: "dpop",
          name: "Primary",
          thumb: t,
          redirect: uri,
          expires: Date.now() + 3600000,
          rights: [{ operation: scope, project, decision: "allow" }],
        },
      })
    ).id;
  const client = await enroll(thumb),
    otherKey = await identity(),
    other = await enroll(otherKey.thumb, "http://127.0.0.1:28022/siaas/return");
  const ask = () => a.peer("peerAuthorize", { client, scope, thumb });
  await assert.rejects(
    a.peer("peerAuthorize", { client, scope: "actions.execute", thumb }),
  );
  const lock = createServer().listen(redirect, host);
  await once(lock, "listening");
  try {
    await assert.rejects(ask());
  } finally {
    lock.close();
  }
  assert.equal((await b.admin("status")).pending.length, 0);
  await assert.rejects(consent(ask(), false));
  assert(!source.store.read().grant);
  console.log(
    "PASS owner boundary, off by default, TLS confirmation, separate enrollment, scope denial, callback collision and owner refusal",
  );
  const authorized = await consent(ask(), true);
  assert.equal(authorized.trust.client, client);
  assert(authorized.trust.until > Date.now());
  const p = source.store.read();
  assert(p.grant.refresh);
  for (const secret of [p.privateKey, p.grant.refresh]) {
    assert(!JSON.stringify(authorized).includes(secret));
    assert(
      !readFileSync(join(source.directory, "rc9-peer.sqlite")).includes(secret),
    );
  }
  assert.equal(authorized.trust.refreshRemaining, undefined);
  // Seed the warning boundary in the disposable fixture, without a load run.
  const seed = new DatabaseSync(
    join(dest.directory, "rc9-authorization.sqlite"),
  );
  try {
    seed
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3967)
      INSERT INTO spent SELECT 'fixture-'||i,?,? FROM n`,
      )
      .run(client, authorized.trust.until);
  } finally {
    seed.close();
  }
  const refresh = () => a.peer("peerRefresh", { thumb });
  await Promise.all([refresh(), refresh(), refresh()]);
  assert.equal((await a.peer("peerStatus")).trust.refreshRemaining, 128);
  const observer = new DatabaseSync(
    join(dest.directory, "rc9-authorization.sqlite"),
    { readOnly: true },
  );
  try {
    assert.equal(
      observer
        .prepare("SELECT count(*) n FROM spent WHERE client=?")
        .get(client).n,
      3968,
    );
  } finally {
    observer.close();
  }
  const rotated = source.store.read();
  assert.notEqual(rotated.grant.refresh, p.grant.refresh);
  const last = (await b.admin("status")).clients.find((c) => c.id === client);
  assert(last.lastUsed && last.refreshUntil);
  console.log(
    "PASS real pinned discovery + approval, S256 code, bound DPoP ping, protected persistence and concurrent refresh",
  );
  await a.close();
  a = null;
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      import.meta.filename,
      "refresh",
      source.directory,
      thumb,
    ],
    {
      env: { ...process.env, SIAAS_INSTALLATION_ID: source.id },
      stdio: "inherit",
    },
  );
  assert.equal((await once(child, "exit"))[0], 0);
  a = source.open();
  assert.notEqual(source.store.read().grant.refresh, rotated.grant.refresh);
  assert.equal((await a.peer("peerStatus")).trust.refreshRemaining, 127);
  await b.admin("restart");
  await refresh();
  const grant = source.store.read();
  const second = {
    ...p,
    client: other,
    thumb: otherKey.thumb,
    privateKey: otherKey.privateKey,
    port: 28022,
    grant: undefined,
  };
  const secondCode = await consent(
    authorization(target, 28022, other, second.thumb, scope, signal),
    true,
  );
  const secondGrant = await exchange(second, signal, secondCode);
  await a.peer("peerRevoke", { thumb });
  await ping(second, secondGrant.access_token, signal);
  await assert.rejects(exchange(grant, signal));
  assert((await b.admin("status")).clients.some((c) => c.id === other));
  assert.equal(
    (await b.admin("status")).clients.find((c) => c.id === client).refreshUntil,
    null,
  );
  await consent(ask(), true);
  await assert.rejects(exchange(grant, signal));
  console.log(
    "PASS new initiating process, destination listener restart, grant revocation and re-consent, other client retained",
  );
  await configure(false);
  await assert.rejects(refresh());
  await configure(true);
  await b.admin("start");
  await assert.rejects(refresh());
  assert(!source.store.read().grant);
  assert(!(await a.admin("status")).settings.enabled);
  const credentials = source.store.read();
  const authorize = () =>
    consent(
      authorization(target, redirect, client, thumb, scope, signal),
      true,
    );
  const code = await authorize();
  await assert.rejects(
    exchange(credentials, signal, { ...code, code_verifier: token() }),
  );
  const issued = await exchange(credentials, signal, code);
  await assert.rejects(exchange(credentials, signal, code));
  const access = issued.access_token;
  const signer = await identity(credentials.privateKey);
  const body = JSON.stringify({ jsonrpc: "2.0", method: "ping", id: token() });
  const call = (proof) =>
    send(target, { path: "/mcp", proof, body, access }, signal);
  const url = issuer(target) + "/mcp";
  assert.equal((await call(await signer.sign(url + "x", access))).status, 401);
  assert.equal((await call(await signer.sign(url, token()))).status, 401);
  const proof = await signer.sign(url, access);
  assert.equal((await call(proof)).status, 200);
  assert.equal((await call(proof)).status, 401);
  await b.admin("revoke", { id: client });
  await assert.rejects(
    exchange(
      {
        ...credentials,
        grant: { refresh: issued.refresh_token, until: issued.siaas_until },
      },
      signal,
    ),
  );
  console.log(
    "PASS disable survives re-enable, bad PKCE, one-use code, target and access hash, replay and destination revocation",
  );
  const dbFile = "rc9-peer.sqlite",
    keyFile = "rc91-peer.key";
  for (const file of [dbFile, keyFile]) {
    const path = join(source.directory, file);
    assert.equal(statSync(path).mode & 0o077, 0);
    copyFileSync(path, join(dest.directory, file));
  }
  await assert.rejects(b.peer("peerStatus"));
  const path = join(source.directory, keyFile);
  renameSync(path, path + ".bak");
  await assert.rejects(a.peer("peerStatus"));
  writeFileSync(path, Buffer.alloc(32), { mode: 0o600 });
  await assert.rejects(a.peer("peerStatus"));
  renameSync(path + ".bak", path);
  await configure(false);
  const fresh = (
    await b.admin("certificate", { previous: certificate.fingerprint })
  ).certificate;
  await configure(true);
  await b.admin("start");
  await assert.rejects(ask());
  await assert.rejects(
    a.peer("peerTrust", {
      ...trust,
      target: { ...target, pem: fresh.pem, fingerprint: fresh.fingerprint },
    }),
  );
  await a.peer("peerForget", { thumb, confirmed: true });
  await assert.rejects(a.peer("peerTrust", trust));
  const next = await a.peer("peerTrust", {
    ...trust,
    target: { ...target, pem: fresh.pem, fingerprint: fresh.fingerprint },
  });
  assert.notEqual(next.trust.thumb, thumb);
  assert(!next.trust.client);
  const renewedClient = await enroll(next.trust.thumb);
  const renewed = await consent(
    a.peer("peerAuthorize", {
      client: renewedClient,
      thumb: next.trust.thumb,
      scope,
    }),
    true,
  );
  assert(renewed.trust.until > Date.now());
  await a.peer("peerRevoke", { thumb: next.trust.thumb });
  console.log(
    "PASS copied vault denied, key loss and corruption fail closed, rotated leaf refused until explicit renewal with fresh key",
  );
} finally {
  await a?.close();
  await b.close();
  rmSync(home, { recursive: true, force: true });
}

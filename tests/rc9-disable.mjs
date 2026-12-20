// Run separately with node --import tsx. Fault hooks live only in this process.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request, Server } from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setDefaultCACertificates } from "node:tls";
import { setTimeout as wait } from "node:timers/promises";
import { LocalDatabase } from "../src/lib/local/database.ts";
import { desktopController } from "../src/lib/local/inbound/runtime.ts";
import { claimProfile } from "../src/lib/local/profile-owner.ts";
import { token, digest } from "../src/lib/local/inbound/proof.ts";
import { LOCAL_USER_ID } from "../src/lib/runtime.ts";

const host = "127.0.0.1",
  socket = createServer().listen(0, host);
await once(socket, "listening");
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const base = "https://" + host + ":" + port,
  resource = base + "/mcp";
const origin = "http://127.0.0.1:18800",
  key = token();
Object.assign(process.env, {
  SIAAS_RUNTIME: "desktop",
  SIAAS_DESKTOP_ORIGIN: origin,
  SIAAS_DESKTOP_KEY: key,
});
const dir = mkdtempSync(join(tmpdir(), "rc9-disable-"));
const release = claimProfile(dir),
  db = new LocalDatabase(dir);
let owner = desktopController(db);
const observer = new DatabaseSync(join(dir, "rc9-authorization.sqlite"), {
  readOnly: true,
});
const version = () =>
  observer.prepare("PRAGMA data_version").get().data_version;
const admin = (action, data = {}) =>
  owner.desktop(
    new Request(origin, {
      method: "POST",
      headers: {
        origin,
        host: new URL(origin).host,
        "x-siaas-desktop-key": key,
      },
    }),
    { action, ...data },
  );
const configure = (enabled) =>
  admin("configure", { settings: { host, port, enabled } });
const project = db.put("projects", {
  name: "Synthetic",
  tenant_id: LOCAL_USER_ID,
}).id;
const scope = "projects.read",
  redirect_uri = "http://127.0.0.1:5678/callback";
const enroll = async (name) =>
  (
    await admin("register", {
      client: {
        name,
        mode: "bearer",
        acknowledgeReplay: true,
        redirect: redirect_uri,
        expires: Date.now() + 3600000,
        rights: [{ operation: scope, project, decision: "allow" }],
      },
    })
  ).id;
async function until(check) {
  for (let i = 0; i < 200; i++) {
    const value = await check();
    if (value) return value;
    await wait(10);
  }
  assert.fail("Fixture timed out");
}
async function consent(client_id) {
  const code_verifier = token(),
    state = token();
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
  const reply = fetch(base + "/authorize?" + query, {
    redirect: "manual",
    signal: AbortSignal.timeout(30000),
  });
  // Disable may abort the connection before the error redirect.
  reply.catch(() => {});
  const item = await until(async () =>
    (await admin("status")).pending.find((r) => r.client === client_id),
  );
  const accept = async () => {
    await admin("consent", { id: item.id, allow: true });
    const response = await reply;
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get("location"));
    assert.equal(url.origin + url.pathname, redirect_uri);
    assert.equal(url.searchParams.get("iss"), base);
    assert.equal(url.searchParams.get("state"), state);
    const code = url.searchParams.get("code");
    assert(code);
    return {
      grant_type: "authorization_code",
      code,
      client_id,
      resource,
      code_verifier,
      redirect_uri,
    };
  };
  return { item, reply, accept };
}
const issue = async (params, status = 200) => {
  const r = await fetch(base + "/token", {
    method: "POST",
    body: new URLSearchParams(params),
    redirect: "error",
  });
  assert.equal(r.status, status);
  return r.json();
};
const headers = (pair) => ({
  Authorization: "Bearer " + pair.access_token,
  Accept: "application/json, text/event-stream",
  "Content-Type": "application/json",
  "MCP-Protocol-Version": "2025-11-25",
});
const probe = async (pair) =>
  (
    await fetch(resource, {
      method: "POST",
      headers: headers(pair),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    })
  ).status;
const ticket = async (id) => (await consent(id)).accept();
const stored = () =>
  observer
    .prepare("SELECT refresh, scope, until FROM clients ORDER BY id")
    .all();
const committedOff = () => {
  assert.equal(
    JSON.parse(observer.prepare("SELECT value FROM config").get().value)
      .enabled,
    false,
  );
  assert(
    stored().every(
      (row) => row.refresh === null && row.scope === null && row.until === null,
    ),
  );
};

try {
  await configure(false);
  const { certificate } = await admin("certificate", { previous: null });
  setDefaultCACertificates([certificate.pem]);
  await configure(true);
  await admin("start");
  const id = await enroll("Reader"),
    codeClient = await enroll("Code"),
    waiting = await enroll("Consent");
  let pair = await issue(await ticket(id));
  const refresh = () => ({
    grant_type: "refresh_token",
    client_id: id,
    resource,
    refresh_token: pair.refresh_token,
  });
  const code = await ticket(codeClient);
  const pending = await consent(waiting);
  for (const fault of ["busy", "write"]) {
    assert.equal(await probe(pair), 200);
    const before = await admin("status"),
      rows = stored(),
      v = version();
    assert.equal(before.endpoint, resource);
    if (fault === "busy") {
      observer.exec("BEGIN");
      try {
        stored(); // Shared lock permits UPDATE but blocks COMMIT.
        await assert.rejects(configure(false), (e) => e.errcode === 5);
      } finally {
        observer.exec("ROLLBACK");
      }
    } else {
      const prepare = DatabaseSync.prototype.prepare;
      try {
        DatabaseSync.prototype.prepare = function (sql, ...args) {
          if (sql.startsWith("UPDATE config SET value=")) {
            assert(this.isTransaction);
            assert.equal(
              prepare
                .call(
                  this,
                  "SELECT count(*) n FROM clients WHERE refresh IS NOT NULL",
                )
                .get().n,
              0,
            );
            assert.deepEqual(stored(), rows);
            throw Error("Injected second write failure");
          }
          return prepare.call(this, sql, ...args);
        };
        await assert.rejects(configure(false), /Injected second write failure/);
      } finally {
        DatabaseSync.prototype.prepare = prepare;
      }
    }
    assert.equal(version(), v);
    assert.deepEqual(stored(), rows);
    assert.deepEqual(await admin("status"), before);
    assert.equal(await probe(pair), 200);
    pair = await issue(refresh());
    console.log(
      "PASS",
      fault,
      "rollback, unchanged data_version, endpoint, pending consent, access and refresh",
    );
  }
  await issue(code);
  const deferred = await pending.accept();
  console.log(
    "PASS code exchange and pending consent survive both rejected disables",
  );

  const abandoned = await consent(waiting);
  const slow = await enroll("Slow"),
    slowPair = await issue(await ticket(slow));
  const partial = request(resource, {
    method: "POST",
    headers: headers(slowPair),
  });
  const closed = new Promise((resolve) => partial.once("close", resolve));
  partial.on("error", () => {});
  partial.write("{");
  await until(
    async () =>
      (await admin("status")).clients.find((c) => c.id === slow)?.lastUsed,
  );
  // Simulate close failure with a socket still bound. Queue an enable and
  // status behind the disable while its asynchronous callback is outstanding.
  const close = Server.prototype.close;
  let failed;
  try {
    Server.prototype.close = function (callback) {
      committedOff();
      assert(this.listening);
      setImmediate(() => callback(Error("Injected close failure")));
      return this;
    };
    const outcomes = await Promise.allSettled([
      configure(false),
      configure(true),
      admin("status"),
    ]);
    assert.match(outcomes[0].reason.message, /Injected close failure/);
    assert.match(outcomes[1].reason.message, /Shutdown pending/);
    failed = outcomes[2].value;
  } finally {
    Server.prototype.close = close;
  }
  await closed;
  assert.equal(failed.shutdownPending, true);
  assert.equal(failed.running, false);
  assert.equal(failed.endpoint, null);
  assert.equal(failed.settings.enabled, false);
  assert.equal(failed.pending.length, 0);
  assert(
    failed.clients.every(
      (c) => c.accessUntil === null && c.refreshUntil === null,
    ),
  );
  const cancelled = await abandoned.reply.catch(() => null);
  if (cancelled)
    assert.equal(
      new URL(cancelled.headers.get("location")).searchParams.get("error"),
      "access_denied",
    );
  await assert.rejects(
    admin("consent", { id: abandoned.item.id, allow: true }),
  );
  for (const action of ["start", "restart"])
    await assert.rejects(admin(action), /Shutdown pending/);
  assert.equal(await probe(pair), 429);
  committedOff();
  console.log(
    "PASS committed disable precedes failing close, in-flight request aborted, queued enable blocked, retained socket fenced",
  );
  await admin("revoke", { id: slow });
  await admin("stop");
  assert.equal(owner.status().shutdownPending, undefined);
  await assert.rejects(probe(pair));
  await owner.close();
  owner = desktopController(db);
  await assert.rejects(admin("start"), /Disabled/);
  await configure(true);
  await admin("start");
  assert.equal(await probe(pair), 401);
  await issue(refresh(), 400);
  await issue(deferred, 400);
  assert(!(await admin("status")).clients.some((c) => c.id === slow));
  console.log(
    "PASS retry stop and profile reopen, previous access, refresh and code refused, revocation preserved",
  );
  pair = await issue(await ticket(id));
  assert.equal(await probe(pair), 200);
  const done = await configure(false);
  assert.equal(done.running, false);
  assert.equal(done.settings.enabled, false);
  assert(
    done.clients.every(
      (c) => c.accessUntil === null && c.refreshUntil === null,
    ),
  );
  committedOff();
  await assert.rejects(probe(pair));
  console.log("PASS fresh consent, successful disable and listener release");
} finally {
  await owner.close();
  observer.close();
  db.close();
  release();
  rmSync(dir, { recursive: true, force: true });
}

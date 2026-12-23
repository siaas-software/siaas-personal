// Production Next desktop backends, isolated synthetic installs. No renderer
// automation or real user approvals. Build with npm run desktop:build first.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { desktop } from "./fixtures/rc8-desktop.mjs";
import { installation } from "./fixtures/rc91-retirement.mjs";
import { vault } from "../src/lib/local/peer/vault.ts";
import { exchange } from "../src/lib/local/peer/oauth.ts";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { existsSync, renameSync } from "node:fs";
const a = await desktop(),
  b = await desktop(true, a);
const first = installation(a.dir, false, true, true),
  second = installation(a.dir, true, false, true);
const route = "/api/local/mcp-server";
const admin = (f, action, data = {}, expected = 200) =>
  f.get(route, { action, ...data }, expected);
try {
  await a.start();
  await b.start();
  const scope = "projects.read";
  const settings = { enabled: true, port: 28976, host: "127.0.0.1" };
  async function pair(source, destination, instance, port, callbackPort) {
    const {
      certificate: { pem, fingerprint },
    } = await admin(destination, "certificate", { previous: null });
    await admin(destination, "configure", { settings: { ...settings, port } });
    await admin(destination, "start");
    const { trust } = await admin(source, "peerTrust", {
      target: { instance, port, pem, fingerprint },
      confirmed: true,
      port: callbackPort,
    });
    const { thumb, callback: redirect } = trust;
    const { id: client } = await admin(destination, "register", {
      client: {
        mode: "dpop",
        name: "Test",
        thumb,
        redirect,
        expires: Date.now() + 3600000,
        rights: [
          {
            operation: scope,
            decision: "allow",
            project: destination.project.id,
          },
        ],
      },
    });
    const job = admin(source, "peerAuthorize", { client, scope, thumb });
    job.catch(() => {});
    let approved = false;
    for (let i = 0; i < 120; i++) {
      const [q] = (await admin(destination, "status")).pending;
      if (q) {
        assert.equal(q.client, client);
        assert.equal(q.scope, scope);
        await admin(destination, "consent", { id: q.id, allow: true });
        approved = true;
        break;
      }
      await wait(50);
    }
    const result = await job;
    assert(approved && result.trust.until > Date.now());
    return { client, thumb, redirect };
  }
  const { client, thumb, redirect } = await pair(
    a,
    b,
    "secondary",
    28976,
    28027,
  );
  const reverse = await pair(b, a, "primary", 8976, 17861);
  const reverseClient = reverse.client;
  console.log(
    "PASS two compiled backends, independent bidirectional registration and consent",
  );
  await admin(b, "peerRefresh", { thumb: reverse.thumb });
  const extra = {
    mode: "dpop",
    name: "Unrelated",
    thumb: randomBytes(32).toString("base64url"),
    redirect,
    expires: Date.now() + 3600000,
    rights: [{ operation: scope, decision: "allow", project: b.project.id }],
  };
  const { id: third } = await admin(b, "register", { client: extra });
  first.invoke(null, 1);
  await a.stop();
  first.control("status", "stopped");
  const old = vault(first.profile, first.id).read();
  const key = join(first.profile, "rc91-peer.key");
  function rows(query) {
    const sql = new DatabaseSync(
      join(first.profile, "rc9-authorization.sqlite"),
      { readOnly: true },
    );
    try {
      return sql.prepare(query).all();
    } finally {
      sql.close();
    }
  }
  const history = () => rows("SELECT * FROM spent ORDER BY id");
  const spent = history();
  assert(spent.length);
  const plan = first.invoke();
  assert.deepEqual(plan.revokeHere, [reverseClient]);
  assert.deepEqual(plan.revokeInDestinationSettings, [client]);
  assert.equal(plan.destination, second.id);
  const token = plan.confirmation;
  await b.stop();
  first.invoke(token, 0, "clients");
  assert.equal(first.invoke().phase, "intent");
  assert.deepEqual(rows("SELECT id FROM clients"), []);
  first.control("start", "unavailable");
  assert.equal(first.invoke(token, 2).phase, "disabled");
  assert(existsSync(key));
  assert.deepEqual(rows("SELECT id FROM clients"), []);
  await assert.rejects(a.start());
  await a.stop();
  console.log(
    "PASS offline pending, reverse revocation at A, trust preserved, cold backend denied",
  );
  second.control("status", "stopped");
  const journal = join(second.root, ".install.json");
  renameSync(journal, journal + ".saved");
  try {
    second.control("start", "unavailable");
    await assert.rejects(b.start());
    await b.stop();
  } finally {
    renameSync(journal + ".saved", journal);
  }
  second.control("status", "stopped");
  console.log(
    "PASS F2 missing direct activation refuses compiled backend and headless admission",
  );
  second.invoke(second.invoke().confirmation, 1);
  assert.equal(second.invoke().phase, "active");
  console.log(
    "PASS conflicting retirement of linked survivor denied before intent",
  );
  await b.start();
  await admin(b, "start");
  await admin(b, "revoke", { id: reverseClient });
  assert.equal(first.invoke(token, 2).phase, "disabled");
  assert((await admin(b, "status")).clients.some((c) => c.id === client));
  await admin(b, "revoke", { id: client });
  await assert.rejects(exchange(old, AbortSignal.timeout(3000)));
  assert.equal(first.invoke(token, 2).phase, "disabled");
  assert(existsSync(key));
  await admin(b, "peerForget", { thumb: reverse.thumb, confirmed: true });
  first.invoke(token, 0, "verified");
  assert(existsSync(key));
  const { id: added } = await admin(b, "register", {
    client: { ...extra, thumb },
  });
  assert.equal(first.invoke(token, 2).phase, "verified");
  await admin(b, "revoke", { id: added });
  first.invoke(token, 0, "peer");
  assert.equal(first.invoke().phase, "verified");
  assert(existsSync(key));
  for (const boundary of ["cleared", "launcher"]) {
    first.invoke(token, 0, boundary);
    assert.equal(first.invoke().phase, "cleared");
    assert(!existsSync(key));
    const { id: late } = await admin(b, "register", {
      client: { ...extra, thumb },
    });
    await b.stop();
    const offline = first.invoke(token, 2);
    assert.equal(offline.phase, "cleared");
    assert.equal(offline.pending, "destination-offline");
    await b.start();
    await admin(b, "start");
    const blocker = new DatabaseSync(join(second.profile, "rc9-peer.sqlite"));
    try {
      blocker.exec("BEGIN EXCLUSIVE");
      assert.equal(first.invoke(token, 2).pending, "destination-unavailable");
    } finally {
      blocker.close();
    }
    const pending = first.invoke(token, 2);
    assert.equal(pending.phase, "cleared");
    assert.equal(pending.pending, "registration");
    assert.deepEqual(pending.revokeInDestinationSettings, [late]);
    assert.deepEqual(
      new Set((await admin(b, "status")).clients.map((c) => c.id)),
      new Set([third, late]),
    );
    assert.equal(existsSync(first.launcher), boundary === "cleared");
    await admin(b, "revoke", { id: late });
  }
  console.log(
    "PASS F1 offline and fresh same-key IDs pending before and after launcher unlink",
  );
  const receipt = first.invoke(token);
  assert.equal(receipt.phase, "retired");
  assert(!existsSync(key));
  assert.deepEqual(history(), spent);
  assert.equal(first.invoke(token).phase, "retired");
  await assert.rejects(a.start());
  await a.stop();
  first.control("restart", "unavailable");
  first.control("start", "unavailable");
  console.log(
    "PASS compiled headless control before intent, denied during and after, interruption after both store commits",
  );
  const survivor = await admin(b, "status");
  assert.deepEqual(
    survivor.clients.map((c) => c.id),
    [third],
  );
  assert.deepEqual(survivor.settings, settings);
  await b.get("/api/conversations?assistant=" + b.a.id);
  console.log(
    "PASS wrong-ID success refused, revoked refresh rejected, re-registration blocks resume, history and survivor preserved",
  );
  await b.stop();
  assert.deepEqual(first.invoke(token), receipt);
} finally {
  await b.close();
  await a.close();
}

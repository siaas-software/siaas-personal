// Production Next desktop backends, isolated synthetic installs. No renderer
// automation or real user approvals. Build with npm run desktop:build first.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { desktop } from "./fixtures/rc8-desktop.mjs";
const a = await desktop(),
  b = await desktop(true);
const route = "/api/local/mcp-server";
const admin = (f, action, data = {}, expected = 200) =>
  f.get(route, { action, ...data }, expected);
try {
  await a.start();
  await b.start();
  for (const [f, slot] of [
    [a, "primary"],
    [b, "secondary"],
  ]) {
    const state = await admin(f, "status");
    assert(!state.settings.enabled);
    assert.equal(state.instance, slot);
    assert.equal((await admin(f, "peerStatus")).trust, null);
  }
  const { certificate } = await admin(b, "certificate", { previous: null });
  const settings = { enabled: true, port: 28976, host: "127.0.0.1" };
  await admin(b, "configure", { settings });
  await admin(b, "start");
  const target = {
    instance: "secondary",
    port: settings.port,
    pem: certificate.pem,
    fingerprint: certificate.fingerprint,
  };
  const trust = { target, confirmed: true, port: 28027 };
  const denied = await fetch(a.origin + route, {
    method: "POST",
    headers: { ...a.headers, "x-siaas-desktop-key": b.key },
    body: JSON.stringify({ action: "peerTrust", ...trust }),
  });
  assert.equal(denied.status, 403);
  const { trust: info } = await admin(a, "peerTrust", trust);
  const { thumb, callback: redirect } = info,
    scope = "projects.read";
  const { id: client } = await admin(b, "register", {
    client: {
      mode: "dpop",
      name: "Primary",
      thumb,
      redirect,
      expires: Date.now() + 3600000,
      rights: [{ operation: scope, decision: "allow", project: b.project.id }],
    },
  });
  async function approve(source, destination, client, thumb) {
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
    return result;
  }
  const result = await approve(a, b, client, thumb);
  assert.deepEqual(Object.keys(result.trust).sort(), [
    "callback",
    "client",
    "endpoint",
    "fingerprint",
    "scope",
    "thumb",
    "until",
  ]);
  assert(!(await admin(a, "status")).settings.enabled);
  assert.equal((await admin(b, "peerStatus")).trust, null);
  console.log(
    "PASS two compiled desktop backends, independent desktop keys, approved native auth and no reciprocal authority",
  );
  await a.stop();
  await a.start();
  assert.equal((await admin(a, "peerRefresh", { thumb })).trust.client, client);
  // A separate decision in the opposite direction. No operation dispatch.
  const reverseCert = (await admin(a, "certificate", { previous: null }))
    .certificate;
  await admin(a, "configure", { settings: { ...settings, port: 8976 } });
  await admin(a, "start");
  const { trust: reverse } = await admin(b, "peerTrust", {
    target: {
      instance: "primary",
      port: 8976,
      pem: reverseCert.pem,
      fingerprint: reverseCert.fingerprint,
    },
    confirmed: true,
    port: 17861,
  });
  assert.notEqual(reverse.thumb, thumb);
  assert.notEqual(reverse.fingerprint, info.fingerprint);
  await admin(b, "peerAuthorize", { client, scope, thumb }, 403);
  await admin(b, "peerAuthorize", { client, scope, thumb: reverse.thumb }, 403);
  assert.equal((await admin(a, "status")).pending.length, 0);
  const { id: reverseClient } = await admin(a, "register", {
    client: {
      mode: "dpop",
      name: "Secondary",
      thumb: reverse.thumb,
      redirect: reverse.callback,
      expires: Date.now() + 3600000,
      rights: [{ operation: scope, decision: "allow", project: a.project.id }],
    },
  });
  await approve(b, a, reverseClient, reverse.thumb);
  console.log(
    "PASS independent reverse registration and consent, wrong direction and key refused",
  );
  await admin(b, "configure", { settings: { ...settings, enabled: false } });
  await admin(a, "peerRefresh", { thumb }, 403);
  await admin(b, "configure", { settings });
  await admin(b, "start");
  await admin(a, "peerRefresh", { thumb }, 403);
  assert(!(await admin(a, "peerStatus")).trust.until);
  assert.equal(
    (await admin(b, "peerRefresh", { thumb: reverse.thumb })).trust.client,
    reverseClient,
  );
  await admin(b, "peerRevoke", { thumb: reverse.thumb });
  assert(!(await admin(b, "peerStatus")).trust.until);
  console.log(
    "PASS fresh desktop process, serialized grant recovery, disable and re-enable require new consent",
  );
} finally {
  await Promise.all([a.close(), b.close()]);
}

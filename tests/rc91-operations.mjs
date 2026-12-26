// npm run desktop:build, then node --import tsx tests/rc91-operations.mjs
// Two standalone processes. Only consent clicks and local fixture setup are scripted.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { request } from "node:https";
import { discover as metadata, issuer } from "../src/lib/local/peer/channel.ts";
import { authorization, callback } from "../src/lib/local/peer/callback.ts";
import { identity, exchange } from "../src/lib/local/peer/oauth.ts";
import { token } from "../src/lib/local/inbound/proof.ts";
import { once } from "node:events";
import { createServer } from "node:net";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import JSZip from "jszip";
import { inspectSkillArchive } from "../src/lib/local/skill-archive.ts";
import {
  installSkill,
  enabledSkills,
} from "../src/lib/local/project-skills.ts";
import { revision } from "../src/lib/local/application-policy.ts";
import { scopes } from "../src/lib/local/inbound/security.ts";
import { desktop } from "./fixtures/rc8-desktop.mjs";

const a = await desktop(),
  b = await desktop(true);
const admin = (f, action, data = {}, expected = 200) =>
  f.get("/api/local/mcp-server", { action, ...data }, expected);
const rpc = (source, action, data, expected) =>
  admin(
    source,
    action,
    { localProject: source.project.id, confirmed: true, ...data },
    expected,
  );
const action = "builtin:list-sources";
async function fixture(f) {
  const { db, tenant_id } = f,
    project = f.project.id,
    assistant = f.a.id;
  const member = { project, assistant };
  db.put(
    "projects",
    { ...db.get("projects", project), action_ids: [action] },
    true,
  );
  const empty = db.put("projects", { name: "Empty", tenant_id }).id;
  const doc = () =>
    db.put("documents", {
      tenant_id,
      assistant_id: assistant,
      kind: "text",
      status: "ready",
      title: "private title",
      enabled: true,
    }).id;
  const resource = doc(),
    hidden = doc();
  const zip = new JSZip();
  zip.file(
    "review/SKILL.md",
    "---\nname: review\ndescription: Review evidence\n---\nPrivate guidance.",
  );
  const skill = await inspectSkillArchive(
    await zip.generateAsync({ type: "nodebuffer", platform: "UNIX" }),
  );
  const sid = installSkill(db, project, skill, "keep");
  const root = join(f.dir, "chosen"),
    path = join(root, "note.txt");
  mkdirSync(root);
  writeFileSync(path, "local only");
  const pick = (await admin(f, "pick", { ...member, root, path, kind: "file" }))
    .id;
  // Only a destination-local assignment target. No peer transport or invocation uses it.
  const executable = join(f.dir, "fixture");
  execFileSync("cc", ["tests/fixtures/mcp/server.c", "-o", executable]);
  const route = "/api/projects/" + project + "/mcp";
  const { id } = await f.get(
    route,
    {
      op: "save",
      name: "Local",
      config: {
        transport: "stdio",
        executable,
        sha256: createHash("sha256")
          .update(readFileSync(executable))
          .digest("hex"),
      },
    },
    201,
  );
  await f.get(route, { op: "connect", id });
  const [tool] = (await f.get(route)).servers[0].tools;
  const targets = {
    "projects.read": { project },
    "projects.create": {},
    "projects.update": { project },
    "projects.import": { project: empty },
    "assistants.read": member,
    "assistants.create": { project },
    "assistants.update": member,
    "assistants.execute": member,
    "knowledge.read": { ...member, resource },
    "knowledge.use": { ...member, resource },
    "knowledge.link": { ...member, resource: pick },
    "knowledge.url": member,
    "actions.read": { project, resource: action },
    "actions.assign": { project, resource: action },
    "actions.execute": { ...member, resource: action },
    "skills.read": { project, resource: sid },
    "skills.assign": { ...member, resource: sid, digest: skill.digest },
    "mcp.assign": { ...member, resource: tool.capability, digest: tool.digest },
  };
  const rights = scopes.map((operation) => ({
    operation,
    decision: "allow",
    ...targets[operation],
  }));
  rights.push({
    operation: "assistants.create",
    project: empty,
    decision: "allow",
  });
  for (let i = 0; i < 12; i++) {
    const other = db.put("assistants", {
      tenant_id,
      project_id: project,
      name: "Page " + i,
    });
    rights.push({
      operation: "assistants.read",
      project,
      assistant: other.id,
      decision: "allow",
    });
  }
  return { project, member, resource, hidden, sid, targets, rights, route, id };
}
async function enroll(source, dest) {
  const secondary = dest === b;
  const settings = {
    enabled: true,
    port: secondary ? 28976 : 8976,
    host: "127.0.0.1",
  };
  const { certificate } = await admin(dest, "certificate", { previous: null });
  await admin(dest, "configure", { settings });
  await admin(dest, "start");
  const { trust } = await admin(source, "peerTrust", {
    target: {
      instance: secondary ? "secondary" : "primary",
      port: settings.port,
      pem: certificate.pem,
      fingerprint: certificate.fingerprint,
    },
    confirmed: true,
    port: secondary ? 28027 : 17861,
  });
  const { thumb, callback: redirect } = trust;
  const discover = () => rpc(source, "peerDiscover", { thumb });
  assert.equal((await discover()).error, "denied");
  const data = await fixture(dest);
  const { id: client } = await admin(dest, "register", {
    client: {
      mode: "dpop",
      name: "Peer",
      thumb,
      redirect,
      expires: Date.now() + 3600000,
      rights: data.rights,
    },
  });
  const scope = scopes.join(" ");
  const job = admin(source, "peerAuthorize", { client, scope, thumb });
  job.catch(() => {});
  let approved = false;
  for (let i = 0; i < 100; i++) {
    const [q] = (await admin(dest, "status")).pending;
    if (q) {
      assert.equal(q.scope, scope);
      assert.equal(q.client, client);
      await admin(dest, "consent", { id: q.id, allow: true });
      approved = true;
      break;
    }
    await wait(50);
  }
  assert(approved && (await job).trust.until > Date.now());
  const page = await discover();
  assert.equal(page.protocol, "2025-11-25", JSON.stringify(page).slice(0, 100));
  const names = page.tools.map((t) => t.name).sort();
  assert.deepEqual(
    names,
    [
      ...scopes,
      ...["projects", "assistants", "actions", "skills", "knowledge"].map(
        (x) => x + ".list",
      ),
    ].sort(),
  );
  console.log(
    "PASS",
    secondary ? "A -> B" : "B -> A",
    page.protocol,
    names.length,
    names.join(" "),
  );
  const tool = (name) => page.tools.find((t) => t.name === name);
  const call = (name, args, extra = {}, expected = 200) =>
    rpc(
      source,
      "peerCall",
      {
        thumb,
        name,
        digest: tool(name)?.digest ?? tool("projects.read").digest,
        arguments: args,
        ...extra,
      },
      expected,
    );
  const ok = async (name, args) => {
    const r = await call(name, args);
    assert.equal(r.protocol, page.protocol, name + " " + r.error);
    assert.equal(r.name, name);
    assert(
      !/private title|Private guidance|local only|refresh_token|access_token|privateKey/i.test(
        JSON.stringify(r),
      ),
    );
    return r.value;
  };
  return {
    ...data,
    source,
    dest,
    thumb,
    client,
    settings,
    certificate,
    discover,
    call,
    ok,
    tool,
  };
}
async function exercise(x) {
  const {
    source,
    dest,
    project,
    member,
    resource,
    sid,
    targets,
    ok,
    call,
    tool,
    discover,
  } = x;
  const { db } = dest;
  const args = (name, more = {}) => ({
    ...targets[name],
    requestId: randomUUID(),
    ...(name === "projects.create"
      ? {}
      : { expectedRevision: revision(db, targets[name].project) }),
    ...more,
  });
  const change = (name, more) => ok(name, args(name, more));
  const expected = {
    projects: project,
    assistants: member.assistant,
    actions: action,
    skills: sid,
    knowledge: resource,
  };
  for (const kind of Object.keys(expected)) {
    const { items, next } = await ok(kind + ".list", { project });
    assert.equal(items[0].result.id, expected[kind]);
    if (kind === "assistants") {
      assert.equal(next, 12);
      assert.equal(
        (await ok("assistants.list", { project, offset: next })).items.length,
        1,
      );
    }
    const name = kind + ".read";
    assert.equal((await ok(name, targets[name])).result.id, expected[kind]);
  }
  const run = args("assistants.execute", {
    question: "21 * 2",
    language: "en",
  });
  const output = await ok("assistants.execute", run);
  assert.equal(output.result.text, "42");
  assert.equal(output.result.executionPath, "arithmetic");
  assert.deepEqual((await change("actions.execute")).result.documents, [
    resource,
  ]);
  assert((await change("mcp.assign", { enabled: true })).result.ok);
  await dest.get(x.route, { op: "disconnect", id: x.id });
  assert.equal(
    (await call("mcp.assign", args("mcp.assign", { enabled: true }))).error,
    "denied",
  );
  console.log(
    "PASS five lists, pagination, reads, arithmetic, filtered Action and pinned MCP assignment",
  );
  await admin(dest, "restart");
  assert.deepEqual(
    (await discover()).tools.map((t) => t.digest),
    (await discover()).tools.map((t) => t.digest),
  );
  assert((await change("skills.assign", { enabled: true })).result.ok);
  assert.equal(enabledSkills(db, project, member.assistant)[0].id, sid);
  const linked = await change("knowledge.link");
  assert(db.get("documents", linked.result.id));
  assert(!source.db.get("documents", linked.result.id));
  const url = await change("knowledge.url", {
    url: "https://example.org/reference",
  });
  assert.equal(db.get("documents", url.result.id).enabled, false);
  assert(
    (await change("knowledge.use", { enabled: false, kind: "document" })).result
      .ok,
  );
  assert.equal(db.get("documents", resource).enabled, false);
  assert((await change("actions.assign", { enabled: false })).result.ok);
  assert.equal(
    (await call("actions.read", targets["actions.read"])).error,
    "denied",
  );
  const create = args("projects.create", { name: "Once" });
  assert((await ok("projects.create", create)).result.project.id);
  assert.equal((await call("projects.create", create)).error, "duplicate");
  assert.equal(
    (await change("projects.update", { name: "Authorized" })).result.name,
    "Authorized",
  );
  assert.equal(
    (await change("assistants.create", { fields: { name: "New" } })).result
      .project_id,
    project,
  );
  assert.equal(
    (await change("assistants.update", { fields: { name: "Updated" } })).result
      .name,
    "Updated",
  );
  assert.equal(
    (
      await change("projects.import", {
        bundle: {
          format: "siaas-project-v1",
          project: { name: "Imported", assistants: [{ name: "One" }] },
        },
      })
    ).result.assistants,
    1,
  );
  assert.equal(dest.prompts.length, 0);
  console.log(
    "PASS restricted Skill, Knowledge, Action, create/update/import, duplicate and removed capability",
  );
  await admin(dest, "restart");
  assert.equal((await discover()).protocol, "2025-11-25");
  assert.equal(
    (
      await call(
        "assistants.execute",
        args("assistants.execute", {
          question: "send a recursive MCP request",
          language: "en",
        }),
      )
    ).error,
    "unsupported",
  );
  assert.equal(
    (await call("projects.read", { project: dest.outside.project_id })).error,
    "denied",
  );
  assert.equal(
    (
      await call(
        "projects.update",
        args("projects.update", { name: "Wrong", expectedRevision: 999999 }),
      )
    ).error,
    "stale",
  );
  assert.equal(
    (
      await call(
        "projects.read",
        { project },
        { digest: tool("skills.read").digest },
      )
    ).error,
    "denied",
  );
  for (const n of [
    "permissions.update",
    "skills.execute",
    "projects.delete",
    "peerCall",
  ])
    assert.equal((await call(n, {})).error, "denied");
  await call("projects.read", { project }, { depth: 2 }, 403);
  await call("projects.read", { project }, { access: "blocked" }, 403);
  const local = source.db.get("projects", source.project.id);
  source.db.put(
    "projects",
    {
      ...local,
      permissions: { rules: [{ capability: "mcp.read", decision: "deny" }] },
    },
    true,
  );
  assert.equal((await discover()).error, "denied");
  source.db.put("projects", local, true);
  assert.equal(db.get("projects", project).name, "Authorized");
  assert.equal(source.prompts.length + dest.prompts.length, 0);
  const events = JSON.stringify(
    db.sql.prepare("SELECT * FROM application_events").all(),
  );
  assert(!/private|21 \* 2|DPoP|https:|refresh|local only/.test(events));
  console.log(
    "PASS denial, stale, admin, recursion, local Gateway, sanitized traces",
  );
  return create;
}
// A separate synthetic registration lets the harness pause precisely between
// authentication and dispatch on the real compiled destination. No product key export.
async function admission(x) {
  const { dest, settings, certificate } = x;
  const target = {
    instance: "secondary",
    port: settings.port,
    pem: certificate.pem,
    fingerprint: certificate.fingerprint,
  };
  const url = issuer(target) + "/mcp",
    key = await identity(),
    port = 28071;
  const scope = "projects.create";
  const { id: client } = await admin(dest, "register", {
    client: {
      mode: "dpop",
      name: "Admission",
      thumb: key.thumb,
      redirect: callback(target, port),
      expires: Date.now() + 60000,
      rights: [{ operation: scope, decision: "allow" }],
    },
  });
  const signal = AbortSignal.timeout(15000);
  const peer = await metadata(target, signal);
  const auth = authorization(target, port, client, key.thumb, scope, signal);
  auth.catch(() => {});
  for (let i = 0; i < 80; i++) {
    const [q] = (await admin(dest, "status")).pending;
    if (q) {
      assert.equal(q.client, client);
      await admin(dest, "consent", { id: q.id, allow: true });
      break;
    }
    await wait(50);
  }
  const { access_token: access } = await exchange(
    {
      target,
      peer,
      client,
      port,
      scope,
      privateKey: key.privateKey,
      thumb: key.thumb,
    },
    signal,
    await auth,
  );
  const headers = {
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": "2025-11-25",
  };
  const sign = () => key.sign(url, access);
  const raw = (proof, body = {}, extra = {}, hold = false) =>
    new Promise((resolve, reject) => {
      const req = request(
        url,
        {
          method: "POST",
          signal,
          agent: false,
          ca: target.pem,
          headers: {
            ...headers,
            ...(proof ? { authorization: "DPoP " + access, dpop: proof } : {}),
            ...extra,
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
      const text = JSON.stringify({
        jsonrpc: "2.0",
        id: token(),
        method: "tools/list",
        ...body,
      });
      if (!hold) req.end(text);
      else {
        req.write(text.slice(0, -1));
        (async () => {
          for (let i = 0; i < 100; i++) {
            const last = (await admin(dest, "status")).clients.find(
              (c) => c.id === client,
            ).lastUsed;
            if (last > hold) {
              await admin(dest, "revoke", { id: client });
              req.end(text.slice(-1));
              return;
            }
            await wait(20);
          }
          req.destroy();
          reject(Error("No authentication observed"));
        })().catch(reject);
      }
    });
  assert.equal(await raw(), 401);
  const proof = await sign();
  assert.equal(await raw(proof), 200);
  assert.equal(await raw(proof), 401);
  assert.equal(await raw(await key.sign(url, token())), 401);
  assert.equal(
    await raw(await sign(), {}, { "content-type": "text/plain" }),
    415,
  );
  assert.equal(
    await raw(await sign(), {
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    }),
    400,
  );
  assert.equal(
    await raw(await sign(), {}, { "mcp-protocol-version": "2025-06-18" }),
    400,
  );
  assert.equal(
    await raw(await sign(), {}, { "mcp-method": "tools/call" }),
    400,
  );
  const before = (await admin(dest, "status")).clients.find(
    (c) => c.id === client,
  ).lastUsed;
  await wait(10);
  const body = {
    method: "tools/call",
    params: {
      name: scope,
      arguments: { requestId: randomUUID(), name: "Withheld" },
    },
  };
  assert.equal(await raw(await sign(), body, {}, before), 401);
  assert.equal(
    dest.db.sql
      .prepare(
        "SELECT count(*) n FROM projects WHERE json_extract(body, '$.name')='Withheld'",
      )
      .get().n,
    0,
  );
  console.log(
    "PASS compiled destination, separate proof fixture: auth before discovery, replay, invalid proof, version/MIME mismatches, revoke during request before effect",
  );
}
try {
  await a.start();
  await b.start();
  assert.notEqual(a.db.directory, b.db.directory);
  const ab = await enroll(a, b);
  const create = await exercise(ab);
  assert.equal((await admin(b, "peerStatus")).trust, null);
  assert(!(await admin(a, "status")).settings.enabled);
  const ba = await enroll(b, a);
  assert.notEqual(ab.client, ba.client);
  assert.notEqual(ab.thumb, ba.thumb);
  await exercise(ba);
  await a.stop();
  assert((await ba.discover()).error);
  assert.equal(b.db.get("projects", ab.project).name, "Authorized");
  await a.start();
  await admin(a, "start");
  assert.equal((await ba.discover()).protocol, "2025-11-25");
  await Promise.all([a.stop(), b.stop()]);
  await Promise.all([a.start(), b.start()]);
  for (const x of [ab, ba]) await admin(x.dest, "start");
  for (const x of [ab, ba]) {
    assert.equal((await x.discover()).protocol, "2025-11-25");
    assert.equal(
      (await x.ok("projects.read", { project: x.project })).result.id,
      x.project,
    );
  }
  assert.equal((await ab.call("projects.create", create)).error, "duplicate");
  assert.equal(
    b.db.sql
      .prepare(
        "SELECT count(*) n FROM projects WHERE json_extract(body, '$.name')='Once'",
      )
      .get().n,
    1,
  );
  await admission(ab);
  await admin(a, "revoke", { id: ba.client });
  assert((await ba.discover()).error);
  assert.equal(
    (await ab.ok("projects.read", { project: ab.project })).result.id,
    ab.project,
  );
  console.log(
    "PASS single and double cold restart, durable duplicate refusal and independent grant revocation",
  );
  await admin(b, "stop");
  const other = createServer((s) => s.destroy());
  other.listen(ab.settings.port, "127.0.0.1");
  await once(other, "listening");
  try {
    await admin(b, "start", {}, 403);
    assert((await ab.discover()).error);
  } finally {
    other.close();
  }
  await admin(b, "start");
  assert.equal((await ab.discover()).protocol, "2025-11-25");
  await admin(b, "configure", { settings: { ...ab.settings, enabled: false } });
  assert((await ab.discover()).error);
  const { certificate } = await admin(b, "certificate", {
    previous: ab.certificate.fingerprint,
  });
  assert.notEqual(certificate.fingerprint, ab.certificate.fingerprint);
  await admin(b, "configure", { settings: ab.settings });
  await admin(b, "start");
  assert((await ab.discover()).error);
  assert.equal(
    (await admin(a, "peerStatus")).trust.fingerprint,
    ab.certificate.fingerprint,
  );
  console.log(
    "PASS port conflict, endpoint replacement, disabled listener, certificate rotation and retained pin",
  );
} finally {
  await Promise.all([a.close(), b.close()]);
}

// Disposable Linux account only. Build headless.cjs first and supply the CLI
// and npm-cli.js from the pinned Node distribution. No home or pin overrides.
import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  renameSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join, dirname, resolve } from "node:path";
import policy from "../scripts/lib/rc71.cjs";
import { runtimePaths } from "../scripts/lib/managed-runtime.mjs";
import { LocalDatabase } from "../src/lib/local/database.ts";
import { desktopController } from "../src/lib/local/inbound/runtime.ts";
import { claimProfile } from "../src/lib/local/profile-owner.ts";
import { token } from "../src/lib/local/inbound/proof.ts";
import { LOCAL_USER_ID } from "../src/lib/runtime.ts";
assert.equal(process.platform, "linux");
assert.equal(process.env.SIAAS_TEST_DISPOSABLE_ACCOUNT, "yes");
const cli = resolve(process.argv[2]),
  npm = resolve(process.argv[3]),
  home = userInfo().homedir;
const sha = (data) => createHash("sha256").update(data).digest("hex");
const created = [],
  active = new Set(),
  host = "127.0.0.1",
  origin = "http://127.0.0.1:18800",
  key = token();
function install(instance, port) {
  const root = join(
    home,
    instance === "primary" ? policy.leaf : policy.secondaryLeaf,
  );
  const proof = policy.claim(root, false);
  created.push(proof);
  const profile = join(root, "profile"),
    folder = policy.version + "-1";
  const runtime = {
    ...runtimePaths(root, policy.runtimeVersion),
    version: policy.runtimeVersion,
    binarySha256: sha(readFileSync(process.execPath)),
  };
  for (const [to, from] of [
    [runtime.node, process.execPath],
    [runtime.npm, npm],
    [
      join(
        root,
        "versions",
        folder,
        "dist/linux-unpacked/resources/server/headless.cjs",
      ),
      ".next/standalone/headless.cjs",
    ],
  ]) {
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    copyFileSync(from, to);
  }
  const item = {
    profile,
    version: policy.version,
    tag: "v" + policy.version,
    folder,
    runtime,
  };
  policy.seal(root, item);
  policy.bind(proof, item);
  const current = join(root, "current.json"),
    data = {
      schema: 1,
      proof,
      phase: "done",
      receipt: sha(readFileSync(current)),
    };
  const secret = randomBytes(32),
    mac = createHmac("sha256", secret)
      .update(JSON.stringify(data))
      .digest("hex");
  for (const [name, value] of [
    [".install-key", secret],
    [".install-lock", ""],
    [".install.json", JSON.stringify({ data, mac })],
  ])
    writeFileSync(join(root, name), value, { flag: "wx", mode: 0o600 });
  return {
    root,
    profile,
    instance,
    port,
    current,
    id: proof.id,
    file: join(profile, "rc9-control.key"),
  };
}
function run(slot, verb, state, code = 0, implicit = false) {
  const result = spawnSync(
    cli,
    [
      verb,
      "personal",
      ...(verb === "start" ? ["--headless"] : []),
      ...(implicit ? [] : ["--instance", slot.instance]),
      "--json",
    ],
    { encoding: "utf8", timeout: 18000 },
  );
  assert.equal(
    result.status,
    code,
    verb + " " + slot.instance + " " + result.stdout,
  );
  const out = JSON.parse(result.stdout).headless;
  assert.equal(out.instance, slot.instance);
  assert.equal(out.state, state);
  assert(!result.stdout.includes(home));
  if (verb === "start" && !code) active.add(slot);
  if (verb === "stop" && !code) active.delete(slot);
}
function desktop(s) {
  Object.assign(process.env, {
    SIAAS_INSTALLATION_ID: s.id,
    SIAAS_RUNTIME: "desktop",
    SIAAS_DESKTOP_ORIGIN: origin,
    SIAAS_DESKTOP_KEY: key,
  });
  const release = claimProfile(s.profile),
    db = new LocalDatabase(s.profile),
    c = desktopController(db);
  delete process.env.SIAAS_INSTALLATION_ID;
  const admin = (action, data = {}) =>
    c.desktop(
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
  const configure = (enabled, port = s.port) =>
    admin("configure", { settings: { enabled, host, port } });
  return {
    db,
    admin,
    configure,
    async close() {
      await c.close();
      db.close();
      release();
    },
  };
}
async function initialize(s, d, other) {
  const status = await d.admin("status");
  assert.equal(status.instance, s.instance);
  assert.deepEqual(status.settings, { host, enabled: false, port: s.port });
  const project = d.db.put("projects", {
    name: s.instance,
    tenant_id: LOCAL_USER_ID,
  }).id;
  await assert.rejects(d.configure(false, other.port), /instance port/);
  const cert = await d.admin("certificate", { previous: null });
  await d.configure(true);
  const enroll = (p) =>
    d.admin("register", {
      client: {
        name: "Synthetic",
        mode: "bearer",
        acknowledgeReplay: true,
        redirect: "http://127.0.0.1:" + p + "/return",
        expires: Date.now() + 3600000,
        rights: [{ operation: "projects.read", project, decision: "allow" }],
      },
    });
  await assert.rejects(enroll(other.port), /instance callback/);
  await assert.rejects(enroll(s.port));
  const client = await enroll(s.port + 1);
  await d.configure(false);
  await assert.rejects(d.configure(false, s.port + 1));
  await d.configure(true);
  return { pem: cert.certificate.pem, project, id: client.id };
}
try {
  const a = install("primary", 8976),
    b = install("secondary", 28976);
  assert.notEqual(policy.scratch(a.root).TMP, policy.scratch(b.root).TMP);
  const tmp = join(a.root, "saved");
  renameSync(a.profile, tmp);
  try {
    symlinkSync(b.profile, a.profile);
    assert.throws(() => policy.verify(a.root, a.profile));
    unlinkSync(a.profile);
    renameSync(b.profile, a.profile);
    assert.throws(() => policy.verify(a.root, a.profile));
    renameSync(a.profile, b.profile);
  } finally {
    renameSync(tmp, a.profile);
  }
  const verified = policy.verify(a.root, a.profile);
  policy.activation(a.root, verified);
  assert.throws(() => policy.activation(b.root, verified));
  const saved = readFileSync(a.current);
  writeFileSync(a.current, readFileSync(b.current));
  run(a, "status", "unavailable", 4);
  writeFileSync(a.current, saved);
  console.log(
    "PASS linked and swapped profiles, stale receipt, independent scratch",
  );
  let da = desktop(a),
    db = desktop(b);
  const ca = await initialize(a, da, b),
    cb = await initialize(b, db, a);
  assert.notEqual(ca.pem, cb.pem);
  assert.notEqual(ca.id, cb.id);
  assert(!da.db.get("projects", cb.project));
  assert(!db.db.get("projects", ca.project));
  assert(!JSON.stringify(await da.admin("status")).includes(cb.id));
  await da.admin("start");
  await db.admin("start");
  await da.configure(false);
  assert((await db.admin("status")).running);
  await da.close();
  run(a, "start", "disabled", 5);
  run(b, "start", "unavailable", 5);
  console.log(
    "PASS two desktop controllers, projects, credentials, disable, exclusive owner and callback refusal",
  );
  da = desktop(a);
  await da.configure(true);
  await da.close();
  const collision = createServer().listen(a.port, host);
  await once(collision, "listening");
  try {
    run(a, "start", "unavailable", 5);
  } finally {
    collision.close();
  }
  run(a, "start", "running", 0, true);
  assert.throws(() => claimProfile(a.profile));
  assert((await db.admin("status")).running);
  await db.close();
  run(b, "start", "running");
  run(a, "start", "unavailable", 5);
  console.log(
    "PASS occupied port, implicit primary, mixed and concurrent headless ownership",
  );
  const control = readFileSync(a.file),
    other = readFileSync(b.file);
  assert(!control.equals(other));
  writeFileSync(a.file, other);
  try {
    run(a, "stop", "unavailable", 5);
  } finally {
    writeFileSync(a.file, control);
  }
  run(b, "status", "running");
  run(a, "restart", "running");
  run(b, "status", "running");
  run(a, "stop", "stopped");
  run(a, "status", "stopped");
  run(b, "status", "running");
  da = desktop(a);
  await da.configure(false);
  await da.close();
  run(a, "status", "disabled");
  run(b, "status", "running");
  da = desktop(a);
  await da.configure(true);
  await da.close();
  writeFileSync(a.file, control, { mode: 0o600 });
  run(a, "start", "running");
  assert(!readFileSync(a.file).equals(control));
  assert.deepEqual(readFileSync(b.file), other);
  run(a, "stop", "stopped");
  // Exercise the alternate Linux CLI receipt on synthetic A while direct B stays live.
  const attempt = randomBytes(32).toString("hex");
  const managed = { ...verified, cliManaged: 1, instanceProtocol: 1, attempt };
  for (const name of [".install-key", ".install.json", ".install-lock"])
    unlinkSync(join(a.root, name));
  writeFileSync(a.current, JSON.stringify(managed));
  writeFileSync(
    join(a.profile, ".rc71-owner.json"),
    JSON.stringify({
      ...managed.binding,
      digest: sha(readFileSync(a.current)),
    }),
  );
  run(a, "start", "unavailable", 4);
  writeFileSync(
    join(a.root, "cli-owner.json"),
    JSON.stringify({
      root: a.root,
      channel: "candidate",
      schemaVersion: 1,
      protocol: "siaas.personal.first-party-m2",
      attempt,
    }),
    { flag: "wx", mode: 0o600 },
  );
  run(a, "start", "running");
  run(b, "status", "running");
  run(a, "stop", "stopped");
  run(b, "stop", "stopped");
  console.log(
    "PASS missing CLI owner rejected, managed primary and direct secondary",
  );
  console.log(
    "PASS copied control rejected, targeted restart, stop, disable, abandoned record recovery and key rotation",
  );
} finally {
  for (const s of active) run(s, "stop", "stopped");
  for (const p of created) {
    assert.equal(policy.identity(p.root), p.rootId);
    rmSync(p.root, { recursive: true });
  }
}

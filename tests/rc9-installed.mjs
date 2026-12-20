// Disposable account only. The real controller has no test home override.
import { setDefaultCACertificates } from "node:tls";
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  renameSync,
  readdirSync,
  readlinkSync,
  lstatSync,
  chmodSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join, dirname, resolve } from "node:path";
import { userInfo, tmpdir } from "node:os";
import { createServer, createConnection } from "node:net";
import { once } from "node:events";
import { spawnSync, spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { randomUUID, createHash, createHmac, randomBytes } from "node:crypto";
import {
  generateKeyPair,
  exportJWK,
  calculateJwkThumbprint,
  SignJWT,
} from "jose";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import policy from "../scripts/lib/rc71.cjs";
import { runtimePaths } from "../scripts/lib/managed-runtime.mjs";
import { LocalDatabase } from "../src/lib/local/database.ts";
import { desktopController } from "../src/lib/local/inbound/runtime.ts";
import { claimProfile } from "../src/lib/local/profile-owner.ts";
import { digest, token } from "../src/lib/local/inbound/proof.ts";
import { LOCAL_USER_ID } from "../src/lib/runtime.ts";
import { revision } from "../src/lib/local/application-policy.ts";

assert.equal(process.env.SIAAS_TEST_DISPOSABLE_ACCOUNT, "yes");
const cli = resolve(process.argv[2]),
  home = userInfo().homedir,
  root = join(home, policy.leaf),
  profile = join(root, "profile");
const win = process.platform === "win32",
  directory = win ? "win-unpacked" : "linux-unpacked",
  folder = policy.version + "-1";
const dir = join(root, "versions", folder),
  bin = join(dir, "dist", directory, "resources", "server", "headless.cjs");
const runtime = {
  ...runtimePaths(root, policy.runtimeVersion),
  version: policy.runtimeVersion,
};
const id = randomUUID();
const env = {
  ...process.env,
  SIAAS_RUNTIME: "desktop",
  SIAAS_DESKTOP_KEY: token(),
  NODE_OPTIONS: "--require=not-an-installed-dependency",
};
function run(verb, code, state, extra = {}) {
  const args = [
    verb,
    "personal",
    ...(verb === "start" ? ["--headless"] : []),
    "--json",
  ];
  const result = spawnSync(cli, args, {
    cwd: tmpdir(),
    env: { ...env, ...extra },
    encoding: "utf8",
    timeout: 18000,
  });
  assert.equal(result.status, code, verb + " expected " + state);
  assert.equal(result.stderr, "");
  const body = JSON.parse(result.stdout);
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.ok, code === 0);
  assert.equal(body.headless.state, state);
  assert(
    !result.stdout.includes(env.SIAAS_DESKTOP_KEY) &&
      !result.stdout.includes(root),
  );
}
const bad = (verb = "start") => run(verb, 5, "unavailable");
const available = createServer().listen(0, "127.0.0.1");
await once(available, "listening");
const port = available.address().port,
  base = "https://127.0.0.1:" + port,
  resource = base + "/mcp";
available.close();
await once(available, "close");
const keys = await generateKeyPair("ES256"),
  jwk = await exportJWK(keys.publicKey);
const sign = (url, access) =>
  new SignJWT({
    htu: url,
    htm: "POST",
    jti: randomUUID(),
    iat: Math.floor(Date.now() / 1000),
    ath: access ? digest(access) : undefined,
  })
    .setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk })
    .sign(keys.privateKey);
async function exchange(fields, expected = 200) {
  const response = await fetch(base + "/token", {
    method: "POST",
    headers: { DPoP: await sign(base + "/token") },
    body: new URLSearchParams({ ...fields, resource }),
  });
  assert.equal(response.status, expected);
  return response.json();
}
function owners() {
  return readdirSync("/proc")
    .filter((p) => /^\d+$/.test(p))
    .filter((p) => {
      try {
        return (
          readlinkSync("/proc/" + p + "/exe") === runtime.node &&
          readFileSync("/proc/" + p + "/cmdline", "utf8")
            .split("\0")
            .includes(bin)
        );
      } catch {
        return false;
      }
    })
    .map(Number);
}
// Refuse any existing root, including incomplete installs and broken links.
mkdirSync(root, { mode: 0o700 });
const rootId = policy.identity(root);
try {
  run("start", 4, "unavailable");
  for (const [target, source] of [
    [runtime.node, process.execPath],
    [runtime.npm, resolve(process.argv[3])],
    [bin, join("dist", directory, "resources", "server", "headless.cjs")],
  ]) {
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    copyFileSync(source, target);
    chmodSync(target, 0o700);
  }
  runtime.binarySha256 = createHash("sha256")
    .update(readFileSync(runtime.node))
    .digest("hex");
  const item = {
    profile,
    version: policy.version,
    tag: "v" + policy.version,
    folder,
    runtime,
  };
  const proof = { root, id, rootId, version: policy.version };
  policy.seal(root, item);
  policy.bind(proof, item);
  const current = join(root, "current.json"),
    saved = readFileSync(current);
  const installKey = randomBytes(32);
  const journal = (phase) => {
    const data = {
      schema: 1,
      proof,
      phase,
      receipt: createHash("sha256").update(saved).digest("hex"),
    };
    const mac = createHmac("sha256", installKey)
      .update(JSON.stringify(data))
      .digest("hex");
    writeFileSync(join(root, ".install.json"), JSON.stringify({ data, mac }), {
      mode: 0o600,
    });
  };
  writeFileSync(join(root, ".install-key"), installKey, { mode: 0o600 });
  const lock = join(root, ".install-lock");
  writeFileSync(lock, "", { mode: 0o600 });
  journal("ready");
  run("start", 4, "unavailable");
  journal("done");
  writeFileSync(current, saved.toString().replace("rc.9", "rc.8"));
  run("start", 4, "unavailable");
  writeFileSync(current, saved);
  for (const path of [bin, runtime.node]) {
    renameSync(path, path + ".keep");
    writeFileSync(path, "invalid");
    run("start", 4, "unavailable");
    rmSync(path);
    renameSync(path + ".keep", path);
  }
  run("status", 4, "unavailable", { SIAAS_DATA_DIR: tmpdir() });
  bad();
  console.log(
    "PASS missing receipt, incomplete activation, prior release, corrupt executable and entry, override and uninitialized profile refused",
  );
  process.env.SIAAS_RUNTIME = "desktop";
  process.env.SIAAS_INSTALLATION_ID = id;
  process.env.SIAAS_DESKTOP_KEY = token();
  const origin = (process.env.SIAAS_DESKTOP_ORIGIN = "http://127.0.0.1:18800");
  const db = new LocalDatabase(profile);
  const project = db.put("projects", {
    name: "Synthetic",
    tenant_id: LOCAL_USER_ID,
  }).id;
  const assistant = db.put("assistants", {
    name: "Assistant",
    project_id: project,
    tenant_id: LOCAL_USER_ID,
  }).id;
  const expectedRevision = revision(db, project);
  const desktop = desktopController(db);
  const request = () =>
    new Request(origin, {
      method: "POST",
      headers: {
        origin,
        host: new URL(origin).host,
        "x-siaas-desktop-key": process.env.SIAAS_DESKTOP_KEY,
      },
    });
  const admin = (action, data = {}) =>
    desktop.desktop(request(), { action, ...data });
  const held = new DatabaseSync(lock);
  held.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
  bad();
  held.close();
  if (!win) {
    const attempt = "a".repeat(64),
      ownerFile = join(profile, ".rc71-owner.json");
    const marker = readFileSync(ownerFile);
    const other = JSON.stringify({
      ...item,
      cliManaged: 1,
      instanceProtocol: 1,
      attempt,
    });
    writeFileSync(current, other);
    writeFileSync(
      ownerFile,
      JSON.stringify({
        ...item.binding,
        digest: createHash("sha256").update(other).digest("hex"),
      }),
    );
    run("start", 4, "unavailable");
    const receipt = join(root, "cli-owner.json");
    writeFileSync(
      receipt,
      JSON.stringify({
        root,
        channel: "candidate",
        schemaVersion: 1,
        protocol: "siaas.personal.first-party-m2",
        attempt,
      }),
      { mode: 0o600 },
    );
    run("start", 5, "disabled");
    rmSync(receipt);
    writeFileSync(current, saved);
    writeFileSync(ownerFile, marker);
  }
  console.log(
    "PASS authenticated activation journal, live installer lock and platform-specific receipt checks",
  );
  run("start", 5, "disabled");
  run("status", 0, "disabled");
  const settings = { enabled: true, host: "127.0.0.1", port };
  await assert.rejects(
    admin("configure", { settings: { ...settings, host: "0.0.0.0" } }),
  );
  const { certificate } = await admin("certificate", { previous: null });
  setDefaultCACertificates([certificate.pem]);
  await admin("configure", { settings: { ...settings, enabled: false } });
  await admin("configure", { settings });
  const release = claimProfile(profile);
  bad();
  release();
  await admin("start");
  const redirect_uri = "http://127.0.0.1:5678/rest/oauth2-credential/callback";
  const { id: client_id } = await admin("register", {
    client: {
      name: "Synthetic",
      redirect: redirect_uri,
      expires: Date.now() + 3600000,
      thumb: await calculateJwkThumbprint(jwk),
      rights: [
        { operation: "projects.read", project, decision: "allow" },
        {
          operation: "assistants.execute",
          project,
          assistant,
          decision: "allow",
        },
      ],
    },
  });
  const state = token(),
    code_verifier = token();
  const auth = fetch(
    base +
      "/authorize?" +
      new URLSearchParams({
        response_type: "code",
        client_id,
        redirect_uri,
        resource,
        scope: "projects.read assistants.execute",
        state,
        code_challenge_method: "S256",
        code_challenge: digest(code_verifier),
      }),
    { redirect: "manual", signal: AbortSignal.timeout(10000) },
  );
  for (let i = 0; i < 60; i++) {
    const consent = (await admin("status")).pending[0];
    if (consent) {
      await admin("consent", { id: consent.id, allow: true });
      break;
    }
    await wait(30);
  }
  const reply = new URL((await auth).headers.get("location"));
  assert.equal(reply.origin + reply.pathname, redirect_uri);
  assert.deepEqual(reply.searchParams.getAll("iss"), [base]);
  assert.deepEqual(reply.searchParams.getAll("state"), [state]);
  const code = reply.searchParams.get("code");
  let issued = await exchange({
    grant_type: "authorization_code",
    code,
    client_id,
    code_verifier,
    redirect_uri,
  });
  await desktop.close();
  db.close();
  console.log(
    "PASS disabled, invalid network, desktop lock, authenticated configuration, explicit consent and PKCE",
  );
  const occupied = createServer().listen(port, "127.0.0.1");
  await once(occupied, "listening");
  bad();
  occupied.close();
  await once(occupied, "close");
  run("status", 0, "stopped");
  const interrupted = spawn(
    runtime.node,
    ["--no-addons", "--no-global-search-paths", bin, "start"],
    {
      cwd: dir,
      env: {
        SIAAS_INSTALL_DIR: root,
        SIAAS_INSTALLATION_ID: id,
        SIAAS_DATA_DIR: profile,
      },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const gone = once(interrupted, "exit", {
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(
    (await once(interrupted.stdout, "data"))[0].toString(),
    "ready\n",
  );
  interrupted.stdin.end();
  await gone;
  run("status", 0, "stopped");
  run("start", 0, "running");
  run("status", 0, "running");
  bad();
  const control = join(profile, "rc9-control.key"),
    record = readFileSync(control);
  const sock = createConnection(record.readUInt16BE(), "127.0.0.1");
  await once(sock, "data");
  sock.write("stop " + "0".repeat(64) + " " + "a".repeat(64) + "\n");
  await once(sock, "close", { signal: AbortSignal.timeout(8000) });
  if (!win) {
    chmodSync(control, 0o644);
    bad("stop");
    chmodSync(control, 0o600);
  }
  run("status", 0, "running");
  assert.equal((await fetch(resource, { method: "POST" })).status, 401);
  const refresh = async () =>
    (issued = await exchange({
      grant_type: "refresh_token",
      client_id,
      refresh_token: issued.refresh_token,
    }));
  await refresh();
  const sdk = new Client(
    { name: "installed", version: "1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await sdk.connect(
    new StreamableHTTPClientTransport(new URL(resource), {
      fetch: async (url, init) => {
        const headers = new Headers(init.headers);
        headers.set("Authorization", "DPoP " + issued.access_token);
        headers.set("DPoP", await sign(resource, issued.access_token));
        return fetch(url, { ...init, headers });
      },
    }),
  );
  assert((await sdk.listTools()).tools.some((t) => t.name === "projects.read"));
  const call = async (name, args) =>
    JSON.parse((await sdk.callTool({ name, arguments: args })).content[0].text);
  assert.equal((await call("projects.read", { project })).result.id, project);
  const execute = {
    project,
    assistant,
    expectedRevision,
    question: "21 * 2",
    language: "en",
    requestId: randomUUID(),
  };
  assert.equal((await call("assistants.execute", execute)).result.text, "42");
  assert.ok((await call("assistants.execute", execute)).error);
  await sdk.close();
  console.log(
    "PASS occupied port and interrupted handshake rollback, detached owner, forged stop and duplicate owner denied, proof-bound refresh, read, execution and duplicate refusal",
  );
  if (process.argv[4]) {
    const { probe } = await import("./fixtures/rc9-n8n.mjs");
    await probe({
      pem: certificate.pem,
      client_id,
      resource,
      issued,
      entry: resolve(process.argv[4]),
    });
  }
  run("restart", 0, "running");
  await refresh();
  if (process.platform === "linux") {
    const list = owners();
    assert.equal(list.length, 1);
    const pid = list[0];
    assert.equal(readlinkSync("/proc/" + pid + "/cwd"), dir);
    const vars = readFileSync("/proc/" + pid + "/environ", "utf8");
    assert(
      !vars.includes("SIAAS_DESKTOP_KEY") && !vars.includes("NODE_OPTIONS"),
    );
    process.kill(pid, "SIGKILL");
    await wait(300);
    writeFileSync(join(profile, "ignored.pid"), String(process.pid));
    run("status", 0, "stopped");
    run("start", 0, "running");
    await refresh();
    assert(!readFileSync(control).equals(record));
    console.log(
      "PASS Linux single process, clean environment, SIGKILL, stale state and key rotation",
    );
  }
  run("stop", 0, "stopped");
  run("status", 0, "stopped");
  await assert.rejects(fetch(resource, { method: "POST" }));
  if (!win) assert.equal(owners().length, 0);
  const check = new LocalDatabase(profile, "inspect");
  assert.equal(
    check.sql.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  );
  const ui = desktopController(check);
  await ui.desktop(request(), { action: "revoke", id: client_id });
  await ui.close();
  check.close();
  run("start", 0, "running");
  await exchange(
    {
      grant_type: "refresh_token",
      client_id,
      refresh_token: issued.refresh_token,
    },
    400,
  );
  run("stop", 0, "stopped");
  console.log(
    "PASS restart, graceful shutdown, SQLite integrity, desktop revocation persists on next startup",
  );
} finally {
  if (policy.identity(root) === rootId) {
    spawnSync(cli, ["stop", "personal", "--json"], { timeout: 17000 });
    if (
      lstatSync(join(profile, "rc9-owner.sqlite"), { throwIfNoEntry: false })
    ) {
      const release = claimProfile(profile);
      release();
    }
    rmSync(root, { recursive: true, force: true });
  }
}

import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  chmodSync,
  rmSync,
  renameSync,
  copyFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import policy from "../scripts/lib/rc71.cjs";
import { installation } from "./fixtures/rc91-retirement.mjs";
function home(t) {
  const dir = mkdtempSync(join(tmpdir(), "n1-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("explicit selection, activation changes, simultaneous admission and wrong confirmation", (t) => {
  const dir = home(t),
    a = installation(dir),
    b = installation(dir, true);
  const [v, s, id] = a.args;
  for (const args of [
    [],
    [v, s],
    ["1.1.0-rc.9", s, id],
    [v, "secondary", id],
    [v, "other", id],
    [v, s, randomUUID()],
    [...a.args, "--path", b.root],
  ])
    assert.equal(a.run(args).status, 1);
  const token = a.invoke().confirmation;
  a.invoke("0".repeat(64), 1);
  const lease = policy.admit(a.root, a.item);
  try {
    a.invoke(token, 1);
  } finally {
    lease.close();
  }
  const old = readFileSync(a.current);
  writeFileSync(a.current, JSON.stringify({ ...a.item, folder: v + "-9" }));
  a.invoke(token, 1);
  writeFileSync(a.current, old);
  renameSync(a.current, a.current + ".old");
  copyFileSync(a.current + ".old", a.current);
  a.invoke(token, 1);
  assert.equal(a.invoke().phase, "active");
  assert.equal(b.invoke().phase, "active");
});
for (const [secondary, managed] of [
  [false, false],
  [true, false],
  [false, true],
]) {
  test(
    "crash at each durable phase, restart fencing and survivor " +
      (managed
        ? "managed primary"
        : secondary
          ? "direct secondary"
          : "direct primary"),
    (t) => {
      const dir = home(t),
        a = installation(dir, secondary, managed),
        b = installation(dir, !secondary);
      const backup = join(a.profile, "history.backup");
      writeFileSync(backup, "history");
      const before = [
        a.current,
        b.current,
        b.launcher,
        backup,
        join(a.profile, ".rc71-owner.json"),
        join(a.root, managed ? "cli-owner.json" : ".install.json"),
      ].map((p) => [p, readFileSync(p)]);
      const token = a.invoke().confirmation;
      for (const phase of [
        "intent",
        "disabled",
        "verified",
        "cleared",
        "retired",
      ]) {
        a.invoke(token, 0, phase);
        assert.equal(a.invoke().phase, phase);
        assert.throws(() => policy.verify(a.root, a.profile));
        assert.equal(policy.verify(b.root, b.profile).binding.id, b.id);
        for (const [p, data] of before) assert.deepEqual(readFileSync(p), data);
      }
      assert(!existsSync(a.launcher));
      assert.equal(a.invoke(token).phase, "retired");
      assert.deepEqual(a.invoke(token), a.invoke());
      for (const action of [
        "rollback",
        "status",
        "uninstall",
        "launch",
        "install-cli",
      ]) {
        const r = spawnSync(
          process.execPath,
          ["scripts/source-manager.mjs", action],
          { env: { ...process.env, SIAAS_INSTALL_DIR: a.root } },
        );
        assert.equal(r.status, 1);
      }
      const cold = spawnSync(
        process.execPath,
        ["-e", "require('./scripts/lib/rc71.cjs').service()"],
        { env: { ...process.env, ...a.env } },
      );
      assert.equal(cold.status, 1);
      assert.equal(b.invoke().phase, "active");
    },
  );
}
test("interrupted intent rejects substituted launcher, stale receipt, conflicting ownership and lifecycle replacement", (t) => {
  const dir = home(t),
    a = installation(dir);
  const token = a.invoke().confirmation;
  const cli = join(a.root, "cli-owner.json");
  writeFileSync(cli, "{}");
  a.invoke(token, 1);
  rmSync(cli);
  const lock = join(a.root, ".install-lock");
  const mutex = new DatabaseSync(lock);
  mutex.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
  try {
    a.invoke(token, 1);
  } finally {
    mutex.close();
  }
  a.invoke(token, 0, "intent");
  const old = readFileSync(a.launcher);
  writeFileSync(a.launcher, "foreign");
  a.invoke(token, 1);
  assert.equal(readFileSync(a.launcher, "utf8"), "foreign");
  writeFileSync(a.launcher, old);
  const receipt = join(a.root, ".install.json");
  const original = readFileSync(receipt);
  writeFileSync(receipt, "{}");
  a.invoke(token, 1);
  writeFileSync(receipt, original);
  assert.equal(a.invoke().phase, "intent");
  const life = join(a.root, ".rc91-lifecycle.sqlite");
  renameSync(life, life + ".old");
  copyFileSync(life + ".old", life);
  a.invoke(token, 1);
  assert.throws(() => policy.verify(a.root, a.profile));
  assert(existsSync(a.launcher));
  assert(existsSync(lock));
});
test("F2 shared and packaged entry require completed activation and refuse every fence", (t) => {
  const a = installation(home(t));
  const dist = join(
    a.root,
    "versions",
    a.item.folder,
    "dist",
    "linux-unpacked",
    "resources",
  );
  const runtime = join(dist, "runtime", "node");
  mkdirSync(join(dist, "runtime"));
  copyFileSync(process.execPath, runtime);
  chmodSync(runtime, 0o700);
  for (const name of ["rc71.cjs", "rc71-packaged.cjs"])
    copyFileSync(join("scripts", "lib", name), join(dist, "server", name));
  const entry = join(dist, "server", "server.js");
  writeFileSync(
    entry,
    "require('./rc71-packaged.cjs').start(require('node:url').pathToFileURL(__filename).href)",
  );
  function probe(status) {
    const env = { ...process.env, ...a.env };
    const direct = spawnSync(
      process.execPath,
      ["-e", "require('./scripts/lib/rc71.cjs').service()"],
      { env },
    );
    const packaged = spawnSync(runtime, [entry], { env });
    // Run the desktop entry up to its first setPath. Only the Electron shell
    // and synthetic host identity are substituted in this child.
    const shell = spawnSync(
      runtime,
      [
        "-e",
        `
      const mod=require("node:module"), load=mod._load;
      const fs=require("node:fs"), read=fs.readFileSync;
      fs.readFileSync=(p,...args)=>p==="/etc/os-release"?"ID=ubuntu\\nVERSION_ID=22.04":read(p,...args);
      const os=require("node:os"),info=os.userInfo(),profile=process.env.SIAAS_DATA_DIR;
      os.userInfo=()=>({...info,homedir:require("node:path").dirname(process.env.SIAAS_INSTALL_DIR)});
      delete process.env.SIAAS_DATA_DIR;
      mod._load=function(name,...args){
        if(name==="electron")return {app:{commandLine:{getSwitchValue:()=>profile},
          isPackaged:true,getVersion:()=>"1.1.0-rc.9.1",setPath:()=>process.exit(0)}};
        return load.call(this,name,...args);
      };
      require("./desktop/main.cjs");`,
      ],
      { env },
    );
    assert.equal(shell.status, status, shell.stderr.toString());
    assert.equal(direct.status, status, direct.stderr.toString());
    assert.equal(packaged.status, status, packaged.stderr.toString());
  }
  const file = join(a.root, ".install.json");
  const original = readFileSync(file);
  const key = readFileSync(join(a.root, ".install-key"));
  probe(0);
  renameSync(file, file + ".saved");
  probe(1);
  renameSync(file + ".saved", file);
  for (const change of ["ready", "stale", "wrong-id", "invalid-mac"]) {
    const { data } = JSON.parse(original);
    if (change === "ready") data.phase = "ready";
    if (change === "stale") data.receipt = "0".repeat(64);
    if (change === "wrong-id") data.proof.id = randomUUID();
    const mac =
      change === "invalid-mac"
        ? "0".repeat(64)
        : createHmac("sha256", key).update(JSON.stringify(data)).digest("hex");
    writeFileSync(file, JSON.stringify({ data, mac }));
    probe(1);
  }
  writeFileSync(file, original);
  probe(0);
  const token = a.invoke().confirmation;
  for (const phase of [
    "intent",
    "disabled",
    "verified",
    "cleared",
    "retired",
  ]) {
    a.invoke(token, 0, phase);
    probe(1);
  }
});

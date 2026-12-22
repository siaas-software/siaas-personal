import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  renameSync,
  copyFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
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

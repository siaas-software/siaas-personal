import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fixedRoot, checkOutput, runBuild } from "../scripts/build-policy.mjs";

test("reject brace roots, linked output and unexpected Next arguments", t => {
  const dir = mkdtempSync(join(tmpdir(), "build-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const unsafe = join(dir, "{a,b}");
  mkdirSync(unsafe);
  assert.throws(() => fixedRoot(unsafe), /Unsafe glob root/);
  const out = join(dir, "out");
  mkdirSync(out);
  checkOutput(out);
  symlinkSync(unsafe, join(out, "external"), "junction");
  assert.throws(() => checkOutput(out), /Escaping build output/);
  for (const mode of ["build", "dev", "start"]) {
    const run = spawnSync(process.execPath, ["scripts/run-next.mjs", mode, "../outside"], { encoding: "utf8" });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Unexpected Next argument/);
  }
});

test("timeout kills the build process and its ordinary children", async t => {
  const dir = mkdtempSync(join(tmpdir(), "deadline-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const marker = join(dir, "late");
  const child = 'setTimeout(()=>require("node:fs").writeFileSync(' + JSON.stringify(marker) + ',"late"),2000)';
  const code = 'require("node:child_process").spawn(process.execPath, ["-e",' +
    JSON.stringify(child) + ']);setInterval(()=>{},1000)';
  await assert.rejects(runBuild(["-e", code], process.env, 1000), /terminated/);
  await new Promise(resolve => setTimeout(resolve, 2200));
  assert.equal(existsSync(marker), false);
});

test("all documented Next commands enter the guard and overrides stop startup", async () => {
  const { default: pkg } = await import("../package.json", { with: { type: "json" } });
  for (const mode of ["build", "dev", "start"]) {
    assert(pkg.scripts[mode].startsWith("node scripts/run-next.mjs " + mode));
    const r = spawnSync(process.execPath, ["scripts/run-next.mjs", mode], {
      env: { ...process.env, NEXT_SWC_PATH: "unexpected" }, encoding: "utf8",
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Unreviewed Next compiler override/);
  }
});

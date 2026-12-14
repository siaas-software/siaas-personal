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

test("Next external links are limited to the exact local package and outer build", async t => {
  const { copyFileSync } = await import("node:fs");
  const { pathToFileURL } = await import("node:url");
  const dir = mkdtempSync(join(tmpdir(), "next-external-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "scripts/build-policy.mjs");
  mkdirSync(join(dir, "scripts"));
  copyFileSync("scripts/build-policy.mjs", file);
  const policy = await import(pathToFileURL(file));
  const pkg = join(dir, "node_modules/exceljs");
  const next = join(dir, ".next");
  const link = join(next, "node_modules/exceljs-9798f6f4656d3162");
  mkdirSync(pkg, { recursive: true });
  mkdirSync(join(next, "node_modules"), { recursive: true });
  symlinkSync(pkg, link, "junction");
  policy.checkOutput(next);
  rmSync(link);
  symlinkSync(join(dir, "scripts"), link, "junction");
  assert.throws(() => policy.checkOutput(next), /Escaping build output/);
  const standalone = join(next, "standalone");
  mkdirSync(standalone);
  symlinkSync(pkg, join(standalone, "exceljs-9798f6f4656d3162"), "junction");
  assert.throws(() => policy.checkOutput(standalone), /Escaping build output/);
});

test("desktop packaging uses the fixed wrapper for managed and Windows qualification builds", async () => {
  const { readFileSync } = await import("node:fs");
  const { default: pkg } = await import("../package.json", { with: { type: "json" } });
  assert(pkg.scripts["desktop:package"].endsWith("node scripts/package-desktop.mjs"));
  for (const file of ["scripts/qualify-windows-ui.ps1", "scripts/lib/source-build.mjs"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /package-desktop\.mjs["']\)?,\s*["']--dir/);
    assert(!source.includes("electron-builder/cli.js"));
  }
  const run = spawnSync(process.execPath, ["scripts/package-desktop.mjs", "--publish", "always"], { encoding: "utf8" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Unexpected packaging options/);
});

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fixedRoot, checkOutput, runBuild, assertNoImageRuntime } from "../scripts/build-policy.mjs";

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

test("native launch plans preserve argv, enforce limits and reject unavailable hosts", async () => {
  const { launchPlan } = await import("../scripts/build-policy.mjs");
  const args = ["-e", 'process.stdout.write("untouched $args")', "a b", "a\\", ""];
  const env = { SystemRoot: "C:\\Windows", siaas_build_job: "old" };
  for (const install of [true, false]) {
    const plan = launchPlan("win32", install, args, env, 900000);
    assert(plan.file.endsWith("powershell.exe"));
    assert.deepEqual(plan.args.slice(0, 4), ["-NoLogo", "-NoProfile", "-NonInteractive", "-File"]);
    assert(plan.args[4].endsWith("build-job.ps1"));
    assert.equal(plan.env.siaas_build_job, undefined);
    assert.deepEqual(JSON.parse(plan.env.SIAAS_BUILD_JOB),
      { node: process.execPath, args, install, timeout: 900000, parent: process.pid });
  }
  assert.throws(() => launchPlan("win32", true, args, {}, 900000), /system root/);
  assert.throws(() => launchPlan("unknown", true, args, {}, 900000), /Unsupported/);
  const mac = launchPlan("darwin", true, args,
    { BASH_ENV: "override", ENV: "override", DYLD_LIBRARY_PATH: "override" }, 900000);
  assert.equal(mac.file, "/bin/bash");
  assert.deepEqual(mac.env, {});
  assert.deepEqual(mac.args.slice(6), [process.execPath, ...args]);
  assert.match(mac.args[4], /ulimit -S -H -t 300/);
  assert.match(mac.args[4], /ulimit -S -H -v 4194304/);
  assert.match(mac.args[4], /exec "\$@"$/);
  if (process.platform !== "linux") return;
  // Bash fixtures only. Linux accepts a sub-resident virtual limit. The
  // Darwin launcher must refuse that behavior and never execute its payload.
  const refused = spawnSync(mac.file, mac.args, { env: mac.env, encoding: "utf8" });
  assert.equal(refused.status, 78, refused.stderr);
  assert.equal(refused.stdout, "");
  const broken = [...mac.args];
  broken[4] = "ulimit() { return 1; }\n" + broken[4];
  const failed = spawnSync(mac.file, broken, { env: {}, encoding: "utf8" });
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, "");
});

test("a successful leader cannot leave an ordinary worker behind", async t => {
  const dir = mkdtempSync(join(tmpdir(), "worker-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const marker = join(dir, "late");
  const worker = 'setTimeout(()=>require("node:fs").writeFileSync(' + JSON.stringify(marker) + ',"late"),1500)';
  const code = 'const cp=require("node:child_process").spawn(process.execPath,["-e",' +
    JSON.stringify(worker) + '],{stdio:"ignore"}); cp.unref(); require("node:fs").writeFileSync(' +
    JSON.stringify(join(dir, "started")) + ',"yes")';
  await assert.rejects(runBuild(["-e", code], process.env, 30000), /failed or terminated/);
  assert(existsSync(join(dir, "started")));
  await new Promise(resolve => setTimeout(resolve, 1900));
  assert.equal(existsSync(marker), false);
});

test("build status requires a clean exit and signal listeners are restored", async () => {
  const signals = ["SIGINT", "SIGTERM"];
  const before = signals.map(name => process.listenerCount(name));
  await runBuild(["-e", "process.exit(0)"], process.env, 30000);
  await assert.rejects(runBuild(["-e", "process.exit(17)"], process.env, 30000),
    /failed or terminated/);
  assert.deepEqual(signals.map(name => process.listenerCount(name)), before);
});

test("forbidden bindings or loose native libraries stop desktop staging", t => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-runtime-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  mkdirSync(join(dir, "@next", "swc-win32-x64-msvc"), {recursive:true});
  assertNoImageRuntime(dir);
  for (const name of ["sharp", "@img/sharp-win32-x64", "@img/sharp-libvips-linux-x64", "libvips-42.dll", "libvips-cpp.so.8.18.7"]) {
    const entry = join(dir, name);
    mkdirSync(entry, { recursive:true });
    assert.throws(() => assertNoImageRuntime(dir), /Unexpected image runtime/);
    rmSync(entry, {recursive:true});
  }
});

test("headless requires exact offline text, transitive licenses and a complete manifest", async t => {
  const {cpSync,writeFileSync,readFileSync}=await import("node:fs");
  const {emitHeadlessNotices, verifyHeadlessNotices, supplements,packageRoots}=await import("../scripts/lib/headless-notices.mjs");
  const root=mkdtempSync(join(tmpdir(),"notice-test-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {build} = await import("esbuild");
  const reference=await build({entryPoints:["scripts/installed-headless.ts"],bundle:true,format:"cjs",platform:"node",target:"node24",legalComments:"eof",write:false,metafile:true});
  const inputs=reference.metafile.inputs;
  const paths=packageRoots(inputs);
  assert(paths.includes("node_modules/cross-spawn/node_modules/which"));
  const file=join(root,"headless.cjs");
  writeFileSync(file,reference.outputFiles[0].contents);
  const index=emitHeadlessNotices(root,inputs);
  const check=()=>verifyHeadlessNotices(root);
  const offline="THIRD_PARTY_NOTICES.md";
  cpSync(offline,join(root,offline));
  for (const {file} of Object.values(supplements)) {
    assert.throws(check);
    cpSync(file,join(root,file));
  }
  check();
  for (const {file} of Object.values(supplements)) {
    writeFileSync(join(root,file),"MIT");
    assert.throws(check);
    cpSync(file,join(root,file));
    writeFileSync(join(root,offline),readFileSync(offline,"utf8").replace(readFileSync(file,"utf8"),"MIT"));
    assert.throws(check,/attribution/);
    cpSync(offline,join(root,offline));
  }
  check();
  writeFileSync(join(root,"headless-notices.json"),JSON.stringify({...index,packages:index.packages.slice(1)}));
  assert.throws(check,/Incomplete headless package set/);
  const manifest=join(root,"headless-notices.json");
  writeFileSync(manifest, JSON.stringify(index).slice(0,-16));
  assert.throws(check,SyntaxError);
  rmSync(manifest);
  assert.throws(check,/ENOENT/);
  emitHeadlessNotices(root,inputs);
  rmSync(join(root,"licenses/headless/zod/LICENSE"));
  assert.throws(check);
  emitHeadlessNotices(root,inputs);
  writeFileSync(file,"drift");
  assert.throws(check);
  // Even a freshly recomputed manifest over the substituted bundle must fail.
  emitHeadlessNotices(root,inputs);
  assert.throws(check,/Unexpected headless bundle/);
});

test("stage rebuilds the runtime allowlist and rejects late private files",async t=>{
  const {writeFileSync}=await import("node:fs");
  const {pruneTrace,verifyServerFiles}=await import("../scripts/lib/server-files.mjs");
  const root=mkdtempSync(join(tmpdir(),"trace-test-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for(const name of ["src","scripts","docs",".next/cache"])mkdirSync(join(root,name),{recursive:true});
  for(const name of [".env.local",".npmrc","tsconfig.tsbuildinfo",".next/server.nft.json"])writeFileSync(join(root,name),"fixture");
  pruneTrace(root);
  for(const name of ["src","scripts","docs",".next/cache",".env.local",".npmrc","tsconfig.tsbuildinfo",".next/server.nft.json"])assert(!existsSync(join(root,name)));
  for(const name of ["docs/licensing/notices","scripts/structured-licenses"])mkdirSync(join(root,name),{recursive:true});
  writeFileSync(join(root,"scripts/structured-parser.cjs"),"test");
  verifyServerFiles(root);
  writeFileSync(join(root,".next/private.key"),"fixture");
  assert.throws(()=>verifyServerFiles(root),/Unsafe/);
});

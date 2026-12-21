import test from "node:test";
import assert from "node:assert/strict";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { verifyCompiler } from "../scripts/check-rc7-compiler.mjs";

test("managed compiler refuses unavailable or changed inputs and disables both registry/cache downloaders", async (t) => {
  const valid = await verifyCompiler();
  const root = await mkdtemp(join(tmpdir(), "siaas-compiler-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = [
    "scripts/build-desktop.mjs",
    "scripts/build-policy.mjs",
    "scripts/lib/installer-io.mjs",
    "scripts/lib/server-files.mjs",
    "scripts/lib/headless-notices.mjs",
    "node_modules/next/dist/compiled/glob/glob.js",
    "node_modules/next/dist/compiled/glob/package.json",
    "scripts/build-structured-parser.mjs",
    "node_modules/esbuild/package.json",
    "node_modules/esbuild/lib/main.js",
    "scripts/check-rc7-compiler.mjs",
    "scripts/rc7-compiler-pins.json",
    "package-lock.json",
    "node_modules/next/package.json",
    "node_modules/next/dist/compiled/tar/package.json",
    "node_modules/next/dist/compiled/tar/index.min.js",
    "node_modules/next/dist/lib/download-swc.js",
    "node_modules/next/dist/esm/lib/download-swc.js",
    "node_modules/" + valid.binding + "/package.json",
  ];
  for (const file of files) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await copyFile(file, join(root, file));
  }
  const fixtureBinary = join(
    root,
    "node_modules",
    valid.binding,
    basename(valid.binary),
  );
  const run = (code) =>
    spawnSync(process.execPath, ["--input-type=module", "-e", code], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, SIAAS_SOURCE_NODE: process.execPath },
    });
  const preflight =
    'const guard=await import("./scripts/check-rc7-compiler.mjs"); await guard.disableCompilerDownloads(); await guard.verifyCompiler();';
  const desktopBuild = 'await import("./scripts/build-desktop.mjs")';
  assert.match(run(desktopBuild).stderr, /Cannot find module/);
  await writeFile(fixtureBinary, "invalid binary");
  assert.match(run(desktopBuild).stderr, /Native compiler integrity mismatch/);
  await rm(fixtureBinary);
  await copyFile(valid.binary, fixtureBinary);
  assert.equal(run(preflight).status, 0);
  assert.match(
    run(
      'process.dlopen=()=>{throw Error("OS loader rejected binding")}; ' +
        desktopBuild,
    ).stderr,
    /OS loader rejected binding/,
  );
  const pkg = join(dirname(fixtureBinary), "package.json");
  const metadata = JSON.parse(await readFile(pkg));
  await writeFile(pkg, JSON.stringify({ ...metadata, version: "0.0.0" }));
  assert.match(run(desktopBuild).stderr, /0\.0\.0/);
  // A later subprocess still cannot enter acquisition after a successful preflight.
  await rm(fixtureBinary);
  // Exercise the locked Next loader after a successful check. Route the
  // downloader to the private staged copy while simulating a lost native module.
  const swc = resolve("node_modules/next/dist/build/swc/index.js");
  const afterCheck = run(`
    import { createRequire, registerHooks } from "node:module";
    import { pathToFileURL } from "node:url";
    const require = createRequire(import.meta.url);
    const blocked = pathToFileURL(process.cwd() + "/node_modules/next/dist/lib/download-swc.js").href;
    registerHooks({ resolve(name, context, next) {
      if (name.startsWith("@next/swc")) throw Object.assign(Error("missing test binding"), {code:"MODULE_NOT_FOUND"});
      if (name === "../../lib/download-swc") return {url:blocked,shortCircuit:true};
      return next(name, context);
    } });
    globalThis.fetch = () => { throw Error("Unexpected network access"); };
    process.env.NEXT_DISABLE_SWC_WASM = "1";
    await require(${JSON.stringify(swc)}).loadBindings();
  `);
  assert.notEqual(afterCheck.status, 0);
  assert.match(afterCheck.stderr, /Compiler archive acquisition disabled/);
  for (const file of files.filter((path) => path.endsWith("download-swc.js"))) {
    const result = run(
      'globalThis.fetch=()=>{throw Error("unexpected network")}; await import(' +
        JSON.stringify("./" + file) +
        ")",
    );
    assert.match(result.stderr, /Compiler archive acquisition disabled/);
    assert.notEqual(result.status, 0);
  }
});

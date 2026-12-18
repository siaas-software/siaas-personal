// Dedicated child of the existing Windows build job. Never spawn the
// application or publish a release from this directory target.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { root, checkBuildRoot } from "./build-policy.mjs";
import {
  identity,
  prepareElectron,
  electronConfig,
  version,
} from "./lib/windows-electron.mjs";
import { diagnostic } from "./lib/package-diagnostic.mjs";

const require = createRequire(import.meta.url);
const dist = join(root, "dist");
const work = join(dist, ".rc8-input");
assert(
  process.platform === "win32" &&
    process.arch === "x64" &&
    process.argv.length === 2,
);
checkBuildRoot();
const distId = identity(dist, true);
assert.equal(readdirSync(dist).length, 0, "Fresh packaging output required");
let phase = "setup";
try {
  const { build, Platform, Arch } = require("electron-builder");
  const tools = createRequire(require.resolve("electron-builder"));
  assert.equal(tools("app-builder-lib/package.json").version, "26.15.3");
  assert.equal(require("electron/package.json").version, version);
  const { downloadElectronArtifactZip } = tools(
    "app-builder-lib/out/util/electronGet.js",
  );
  mkdirSync(work);
  const workId = identity(work, true);
  phase = "download";
  const archive = await downloadElectronArtifactZip({
    artifactName: "electron",
    platformName: "win32",
    arch: "x64",
    version,
  });
  assert.equal(identity(work, true), workId);
  phase = "extract";
  const electronDist = await prepareElectron(archive, work);
  phase = "copy";
  const config = electronConfig(dist, electronDist, (name) => {
    phase = name;
  });
  await build({
    targets: Platform.WINDOWS.createTarget("dir", Arch.x64),
    publish: "never",
    config,
  });
  assert.equal(phase, "package");
  phase = "cleanup";
  assert.equal(identity(work, true), workId);
  rmSync(work, { recursive: true, maxRetries: 3, retryDelay: 200 });
} catch (error) {
  const detail = diagnostic(phase, error);
  console.error(detail);
  // CREATE_NO_WINDOW can hide the child console. Return only allowlisted
  // details to the supervising parent, never raw logs, paths or credentials.
  assert.equal(identity(dist, true), distId);
  writeFileSync(join(dist, "rc8-packaging-error.txt"), detail, { flag: "wx" });
  process.exitCode = 1;
}

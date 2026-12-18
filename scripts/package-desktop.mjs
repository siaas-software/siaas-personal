import assert from "node:assert/strict";
import {
  assertNoImageRuntime,
  checkBuildRoot,
  checkOutput,
  runBuild,
} from "./build-policy.mjs";
import { mkdirSync } from "node:fs";
import { readDiagnostic } from "./lib/package-diagnostic.mjs";

const options = process.argv.slice(2);
assert(
  options.length === 0 || (options.length === 1 && options[0] === "--dir"),
  "Unexpected packaging options",
);
checkBuildRoot();
checkOutput(".desktop");
assertNoImageRuntime(".desktop");
if (process.platform === "win32" && options[0] === "--dir") {
  // Require a fresh output. Only the authenticated installation journal may
  // reclaim an interrupted build, never this wrapper.
  mkdirSync("dist");
  try {
    await runBuild(["scripts/windows-package.mjs"], process.env);
  } catch (error) {
    const detail = readDiagnostic("dist");
    if (detail) console.error(detail);
    throw error;
  }
} else {
  await runBuild(
    [
      "node_modules/electron-builder/cli.js",
      "--config",
      "electron-builder.cjs",
      ...options,
      "--publish",
      "never",
    ],
    process.env,
  );
}
checkOutput("dist");

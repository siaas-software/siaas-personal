import assert from "node:assert/strict";
import { assertNoImageRuntime, checkBuildRoot, checkOutput, runBuild } from "./build-policy.mjs";

const options = process.argv.slice(2);
assert(
  options.length === 0 || (options.length === 1 && options[0] === "--dir"),
  "Unexpected packaging options",
);
checkBuildRoot();
checkOutput(".desktop");
assertNoImageRuntime(".desktop");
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
checkOutput("dist");

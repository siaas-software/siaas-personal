import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkBuildRoot, checkOutput, root, runBuild } from "./build-policy.mjs";
import { disableCompilerDownloads, verifyCompiler } from "./check-rc7-compiler.mjs";

const [mode, ...options] = process.argv.slice(2);
assert(["install", "build", "dev", "start"].includes(mode), "Unknown Next command");
for (let i = 0; i < options.length; i += 2) {
  assert(["dev", "start"].includes(mode) &&
    ["-H", "--hostname", "-p", "--port"].includes(options[i]) &&
    options[i + 1] && /^[a-zA-Z0-9.:-]+$/.test(options[i + 1]), "Unexpected Next argument");
}
checkBuildRoot();
await disableCompilerDownloads();
if (mode !== "install") {
  const compiler = await verifyCompiler();
  process.env.NEXT_TEST_NATIVE_DIR = dirname(compiler.binary);
  process.env.NEXT_DISABLE_SWC_WASM = "1";
  const next = join(root, "node_modules/next/dist/bin/next");
  if (mode === "build") {
    await runBuild([next, mode], process.env);
    checkOutput(join(root, ".next"));
  } else {
    // Preserve signal handling and the server's lifetime for dev/start.
    process.argv = [process.execPath, next, mode, ...options];
    await import(pathToFileURL(next));
  }
}

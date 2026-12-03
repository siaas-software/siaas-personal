// Preflight after npm ci. Directly load the native compiler without invoking
// Next's optional compiler/cache acquisition path.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
for (const key of ["NEXT_SWC_PATH","__INTERNAL_CUSTOM_TURBOPACK_BINDINGS",
  "NEXT_TEST_NATIVE_DIR","NEXT_TEST_WASM_DIR","NEXT_TEST_NATIVE_IGNORE_LOCAL_INSTALL","NEXT_TEST_WASM"]) {
  assert(process.env[key] === undefined, "Unreviewed Next compiler override: " + key);
}
const require = createRequire(import.meta.url);
const lock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url)));
const next = require("next/package.json").version;
assert.equal(next, lock.packages["node_modules/next"].version);
const hash = data => createHash("sha256").update(data).digest("hex");
const compiledTar = hash(await readFile(require.resolve("next/dist/compiled/tar")));
assert.equal(compiledTar,"afc929b535e65468c4891a31b2243f3e6a24874707135b8e183ddc4e7cabba77",
  "Reopen compiled-tar disposition");
let abi = "";
if (process.platform === "win32") abi = "-msvc";
if (process.platform === "linux") abi = process.report.getReport().header.glibcVersionRuntime ? "-gnu" : "-musl";
const binding = `@next/swc-${process.platform}-${process.arch}${abi}`;
const locked = lock.packages["node_modules/" + binding];
assert(locked?.integrity?.startsWith("sha512-") && locked.version === next, "Missing locked native compiler");
assert.equal(require(binding + "/package.json").version, next);
const binarySha256 = hash(await readFile(require.resolve(binding)));
console.log(JSON.stringify({next,binding,target:require(binding).getTargetTriple(),binarySha256,compiledTar}));

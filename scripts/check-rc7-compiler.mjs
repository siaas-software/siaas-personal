// Verify the locked platform binary before dlopen. The package lock authenticates
// the npm archive. These inner digests come from those SHA-512 verified archives.
import assert from "node:assert/strict";
import { realpathSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFile, writeFile, realpath, lstat } from "node:fs/promises";
import { move } from "./lib/installer-io.mjs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const hash = (data) => createHash("sha256").update(data).digest("hex");

export async function verifyCompiler() {
  for (const key of [
    "NEXT_SWC_PATH",
    "__INTERNAL_CUSTOM_TURBOPACK_BINDINGS",
    "NEXT_TEST_NATIVE_DIR",
    "NEXT_TEST_WASM_DIR",
    "NEXT_TEST_NATIVE_IGNORE_LOCAL_INSTALL",
    "NEXT_TEST_WASM",
  ]) {
    assert(
      process.env[key] === undefined,
      "Unreviewed Next compiler override: " + key,
    );
  }
  const lock = JSON.parse(
    await readFile(new URL("../package-lock.json", import.meta.url)),
  );
  const next = require("next/package.json").version;
  assert.equal(next, lock.packages["node_modules/next"].version);
  const compiledTar = hash(
    await readFile(require.resolve("next/dist/compiled/tar")),
  );
  assert.equal(
    compiledTar,
    "afc929b535e65468c4891a31b2243f3e6a24874707135b8e183ddc4e7cabba77",
    "Reopen compiled-tar disposition",
  );
  let abi = "";
  if (process.platform === "win32") abi = "-msvc";
  if (process.platform === "linux")
    abi = process.report.getReport().header.glibcVersionRuntime
      ? "-gnu"
      : "-musl";
  const name = `swc-${process.platform}-${process.arch}${abi}`;
  const binding = "@next/" + name;
  const locked = lock.packages["node_modules/" + binding];
  assert(
    locked?.integrity?.startsWith("sha512-") && locked.version === next,
    "Missing locked native compiler",
  );
  const pins = JSON.parse(
    await readFile(new URL("./rc7-compiler-pins.json", import.meta.url)),
  );
  const manifest = require.resolve(binding + "/package.json");
  assert.equal(require(manifest).version, next);
  const binary = join(dirname(manifest), pins[name].file);
  assert.equal(
    require.resolve(binding),
    binary,
    "Unexpected compiler entry point",
  );
  const binarySha256 = hash(await readFile(binary));
  assert.equal(
    binarySha256,
    pins[name].sha256,
    "Native compiler integrity mismatch",
  );
  const target = require(binary).getTargetTriple();
  return { next, binding, target, binarySha256, compiledTar, binary };
}

// Only the project-local installation is eligible. Replace both locked acquisition modules
// before Next starts so subprocesses and the traced server see the same policy.
export async function disableCompilerDownloads(staged = false) {
  const base = fileURLToPath(
    new URL(staged ? "../.install-rc72/" : "../", import.meta.url),
  );
  const require = createRequire(join(base, "package.json"));
  const dist = dirname(require.resolve("next/package.json"));
  assert.equal(
    dist,
    join(base, "node_modules/next"),
    "Non-local Next installation",
  );
  assert.equal(await realpath(dist), dist);
  assert.equal(
    hash(await readFile(require.resolve("next/dist/compiled/glob"))),
    "07bdb1b563a0d855d8fc2062a26b7f03f0a4e8f98e54134ab919d42e8e250316",
    "Reopen compiled-glob disposition",
  );
  for (const [file, digest] of [
    [
      "dist/lib/download-swc.js",
      "1902ebe09e729d43a49eddb618d12876afb848652795df533e600d5d2bdcbcb3",
    ],
    [
      "dist/esm/lib/download-swc.js",
      "0de2f50fdc08b2426981ab531751def58af092f25bb0e747a1e325a9ee2f17ac",
    ],
  ]) {
    const path = join(dist, file);
    assert.equal(await realpath(path), path);
    assert((await lstat(path)).isFile());
    const guard =
      'throw new Error("Compiler archive acquisition disabled in managed installation");\n';
    const current = await readFile(path);
    if (current.equals(Buffer.from(guard))) continue;
    assert.equal(
      hash(current),
      digest,
      "Unexpected Next compiler downloader: " + file,
    );
    await writeFile(path + ".managed", guard, { flag: "wx" });
    move(path + ".managed", path, () => {
      assert.equal(realpathSync(path), path);
      assert.equal(realpathSync(path + ".managed"), path + ".managed");
      assert.equal(hash(readFileSync(path)), digest);
      assert.equal(readFileSync(path + ".managed", "utf8"), guard);
    });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  console.log(JSON.stringify(await verifyCompiler()));
}

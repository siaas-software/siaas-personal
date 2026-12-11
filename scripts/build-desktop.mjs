import { disableCompilerDownloads, verifyCompiler } from "./check-rc7-compiler.mjs";
import { buildStructuredParser } from "./build-structured-parser.mjs";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
const env = {
  ...process.env,
  SIAAS_BUILD_DESKTOP: "1",
  NEXT_TELEMETRY_DISABLED: "1",
};
if (process.env.SIAAS_SOURCE_NODE) {
  await disableCompilerDownloads();
  const compiler = await verifyCompiler();
  console.log(JSON.stringify(compiler));
  env.NEXT_TEST_NATIVE_DIR = dirname(compiler.binary);
  env.NEXT_DISABLE_SWC_WASM = "1";
}
// Build a clean standalone app, without stale web-build output or compiler caches.
rmSync(".next", { recursive: true, force: true });
// Keep local credentials and Vercel OIDC tokens out of the standalone bundle.
const result = spawnSync(
  process.execPath,
  ["node_modules/next/dist/bin/next", "build"],
  { env, stdio: "inherit" },
);
if (result.status !== 0) process.exit(result.status ?? 1);
for (const file of [
  ".env",
  ".env.local",
  ".env.production",
  ".env.production.local",
])
  rmSync(join(".next/standalone", file), { force: true });
// File tracing can collect previous release artifacts on repeated local builds.
// Remove only the generated app-root copies; dependency dist directories are required.
for (const directory of ["dist", "dist-source"])
  rmSync(join(".next/standalone", directory), { recursive: true, force: true });
cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
if (existsSync("public"))
  cpSync("public", ".next/standalone/public", { recursive: true });
console.log("SIAAS Personal desktop pronto. Avvia con npm run desktop.");

// Bundle the isolated parser with its pure-JavaScript dependencies for source installs.
await buildStructuredParser();

// Next bundles these modules into the server without tracing their license files.
for (const [name, license] of [
  ["@modelcontextprotocol/sdk", "LICENSE"],
  ["remark-parse", "license"],
  ["unified", "license"],
]) {
  const destination = join(".next/standalone/licenses", name);
  mkdirSync(destination, { recursive: true });
  cpSync(join("node_modules", name, license), join(destination, license));
}

// Next traces executable files. Preserve the accompanying upstream notices for
// each npm package actually present in this platform's standalone distribution.
const standalone = ".next/standalone";
const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
for (const path of Object.keys(packages)) {
  if (!path.startsWith("node_modules/") || !existsSync(join(standalone, path)) || !existsSync(path)) continue;
  const nativeLibrary = path.startsWith("node_modules/@img/sharp-libvips-");
  for (const entry of readdirSync(path, {withFileTypes:true})) {
    if (!entry.isFile()) continue;
    const upstreamNotice = /^(?:licen[cs]es?|notices?|copying|copyright|authors)(?:[._-]|$)/i.test(entry.name);
    const nativeInventory = nativeLibrary && ["README.md", "versions.json"].includes(entry.name);
    if (upstreamNotice || nativeInventory) cpSync(join(path, entry.name), join(standalone, path, entry.name));
  }
}
cpSync("docs/licensing/notices", join(standalone, "docs/licensing/notices"), {recursive:true});

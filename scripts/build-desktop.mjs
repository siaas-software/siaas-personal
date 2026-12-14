import { disableCompilerDownloads, verifyCompiler } from "./check-rc7-compiler.mjs";
import { buildStructuredParser } from "./build-structured-parser.mjs";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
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
console.log("RC7.1 desktop build prepared for a verified installation.");

// Bundle the isolated parser with its pure-JavaScript dependencies for source installs.
await buildStructuredParser();

// Tracing keeps some packages as directories and inlines others into chunks.
// Preserve upstream notices for installed production dependencies in either form.
const standalone = ".next/standalone";
const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
for (const [path, metadata] of Object.entries(packages)) {
  if (!path.startsWith("node_modules/") || !existsSync(path)) continue;
  const tracedPath = join(standalone, path);
  const traced = existsSync(tracedPath);
  if (!traced && metadata.dev) continue;
  const destination = traced
    ? tracedPath
    : join(standalone, "licenses", path.slice("node_modules/".length));
  const nativeLibrary = path.startsWith("node_modules/@img/sharp-libvips-");
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const upstreamNotice = /^(?:licen[cs]es?|notices?|copying|copyright|authors)(?:[._-]|$)/i.test(entry.name);
    const nativeInventory = nativeLibrary && ["README.md", "versions.json"].includes(entry.name);
    if (upstreamNotice || nativeInventory) {
      mkdirSync(destination, { recursive: true });
      cpSync(join(path, entry.name), join(destination, entry.name));
    }
  }
}
cpSync("docs/licensing/notices", join(standalone, "docs/licensing/notices"), {recursive:true});

// Next vendors dependencies outside the lockfile's package boundaries. Tracing
// can omit their notices even when the code is traced or bundled into a chunk.
const compiledRoot = join("node_modules", "next", "dist", "compiled");
const compiledNotices = join(standalone, "licenses", "next-compiled");
const notices = readdirSync(compiledRoot, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name === "LICENSE");
if (!notices.length) throw new Error("Missing Next.js compiled dependency licenses.");
for (const entry of notices) {
  const source = join(entry.parentPath, entry.name);
  const target = join(compiledNotices, relative(compiledRoot, source));
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target);
}

// Validate the same installation before starting the loopback listener.
const { renameSync, writeFileSync } = await import("node:fs");
cpSync("scripts/lib/rc71.cjs", join(standalone, "rc71.cjs"));
renameSync(join(standalone, "server.js"), join(standalone, "server-bound.js"));
writeFileSync(join(standalone, "server.js"),
  'import("./rc71.cjs").then(({default: policy}) => { policy.service(); return import("./server-bound.js"); });\n');

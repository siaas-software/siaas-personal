import { NODE_VERSION } from "./lib/distribution.mjs";
import {
  cp,
  copyFile,
  mkdir,
  readFile,
  writeFile,
  chmod,
  rm,
  readdir,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { checkBuildRoot, checkOutput, fixedRoot } from "./build-policy.mjs";
checkBuildRoot();
checkOutput(".next/standalone");
const pkg = JSON.parse(await readFile("package.json", "utf8"));
const runtimePin = JSON.parse(await readFile("runtime.json", "utf8"));
if (process.versions.node !== NODE_VERSION || runtimePin.nodeVersion !== NODE_VERSION)
  throw new Error(
    "Packaging requires the exact private Node version in runtime.json.",
  );
await rm(".desktop", { recursive: true, force: true });
await mkdir(".desktop/app", { recursive: true });
await cp("desktop", ".desktop/app/desktop", { recursive: true });
await cp("LICENSE", ".desktop/app/LICENSE");
await cp("THIRD_PARTY_NOTICES.md", ".desktop/app/THIRD_PARTY_NOTICES.md");
await writeFile(
  ".desktop/app/package.json",
  JSON.stringify(
    {
      name: "siaas-personal-rc71",
      productName: "SIAAS Personal RC7.1",
      desktopName: "siaas-rc71.desktop",
      version: pkg.version,
      description: pkg.description,
      author: pkg.author,
      license: pkg.license,
      main: "desktop/main.cjs",
    },
    null,
    2,
  ),
);
await build({
  entryPoints: ["desktop/main.cjs"],
  outfile: ".desktop/app/desktop/main.cjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  external: ["electron", "./ollama-manager.cjs", "./updates.cjs"],
  legalComments: "eof",
});
await mkdir(".desktop/resources/branding", { recursive: true });
for (const icon of [
  "icon.png",
  "icon.ico",
  "icon.icns",
  "icon-provenance.json",
])
  await cp(join("build", icon), join(".desktop/resources/branding", icon));
await mkdir(".desktop/resources/helpers", { recursive: true });
await cp(
  "scripts/backup-desktop.cjs",
  ".desktop/resources/helpers/backup-desktop.cjs",
);
await mkdir(".desktop/resources/runtime", { recursive: true });
await cp(".next/standalone", ".desktop/resources/server", {
  recursive: true,
  dereference: true,
});
const service = ".desktop/resources/server";
// Windows Sharp keeps both imported DLLs in the binding package. Next's file
// trace alone can omit them. Stage only the locked binding and its notices.
if (process.platform === "win32" && process.arch === "x64") {
  const binding = "node_modules/@img/sharp-win32-x64";
  const target = join(service, binding);
  await mkdir(join(target, "lib"), { recursive: true });
  for (const file of [
    "package.json", "index.cjs", "LICENSE", "README.md", "versions.json",
    "lib/sharp-win32-x64-0.35.5.node",
    "lib/libvips-42.dll",
    "lib/libvips-cpp-8.18.7.dll",
  ]) {
    const source = fixedRoot(resolve(binding, file));
    await copyFile(source, join(target, file));
  }
}
// Only one server entry may ship. Do not ship the standalone wrapper separately.
const compiled = join(service, "server-bound.js");
await cp("scripts/lib/rc71-packaged.cjs", join(service, "rc71-packaged.cjs"));
await writeFile(
  join(service, "server.js"),
  'import rc71Guard from "./rc71-packaged.cjs";\nrc71Guard.start(import.meta.url);\n' +
    (await readFile(compiled, "utf8")),
);
await rm(compiled);
const runtime = join(
  ".desktop/resources/runtime",
  process.platform === "win32" ? "node.exe" : "node",
);
await cp(process.execPath, runtime);
await chmod(runtime, 0o755);
await writeFile(
  ".desktop/resources/runtime/version.json",
  JSON.stringify({
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
  }),
);
// Node's official license also contains third-party notices for the bundled binary.
const license = await fetch(
  `https://raw.githubusercontent.com/nodejs/node/v${process.versions.node}/LICENSE`,
);
if (!license.ok)
  throw new Error("Unable to include the Node.js license; packaging stopped.");
await writeFile(".desktop/resources/runtime/LICENSE", await license.text());
const helperBuild = await build({
  metafile: true,
  entryPoints: ["desktop/install-ollama.cjs"],
  outfile: ".desktop/resources/helpers/install-ollama.cjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  legalComments: "eof",
});
// Inventory the actual bundled dependency inputs, not merely production npm edges.
const tarInputs = Object.keys(helperBuild.metafile.inputs).filter(path => path.startsWith("node_modules/tar/"));
if (!tarInputs.length) throw new Error("Missing bundled tar dependency evidence.");
await cp("node_modules/tar/LICENSE.md", ".desktop/resources/helpers/tar-LICENSE.md");
const tarPackage = JSON.parse(await readFile("node_modules/tar/package.json", "utf8"));
await writeFile(".desktop/resources/helpers/dependencies.json", JSON.stringify({
  tar: { version: tarPackage.version, inputs: tarInputs.sort() },
}, null, 2));
// Never ship credentials, source maps containing local paths, or machine databases.
async function check(path) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const p = join(path, entry.name);
    if (
      /^\.env(?:\.|$)/.test(entry.name) ||
      /\.(sqlite|sqlite-wal|sqlite-shm)$/.test(entry.name)
    )
      throw new Error(`Private file in package: ${p}`);
    if (entry.isDirectory()) await check(p);
  }
}
await check(".desktop");
console.log(
  `Packaged private Node ${process.versions.node} (${process.platform}/${process.arch}), compiled server, and Ollama setup helper.`,
);

import {
  readdirSync,
  rmSync,
  realpathSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const traced = [
  ".next",
  "node_modules",
  "package.json",
  "server.js",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
];
// Next can trace the whole workspace. Recreate public assets, the parser
// and notices explicitly, never merge them with arbitrary traced siblings.
export function pruneTrace(root) {
  for (const file of readdirSync(root)) {
    if (!traced.includes(file))
      rmSync(join(root, file), { recursive: true, force: true });
  }
  rmSync(join(root, ".next/cache"), { recursive: true, force: true });
  for (const ent of readdirSync(join(root, ".next"), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (ent.isFile() && /(?:\.tsbuildinfo|\.nft\.json|\.map)$/.test(ent.name))
      rmSync(join(ent.parentPath, ent.name));
  }
}
// Next starts in the standalone directory. Keep its two generated config
// copies relative to that directory, without editing dependency code.
export function relocateServer(root) {
  for (const name of ["server.js", ".next/required-server-files.json"]) {
    const file = join(root, name);
    const original = readFileSync(file, "utf8");
    const relocated = original.replaceAll(JSON.stringify(process.cwd()), '"."');
    if (name.endsWith(".json")) JSON.parse(relocated);
    writeFileSync(file, relocated);
  }
}
export function verifyServerFiles(root, packaged = false) {
  const allowed = [
    ...traced,
    "docs",
    "public",
    "scripts",
    "licenses",
    "headless.cjs",
    "headless-notices.json",
    "rc71.cjs",
    packaged ? "rc71-packaged.cjs" : "server-bound.js",
  ];
  for (const file of readdirSync(root))
    assert(allowed.includes(file), "Unexpected server file " + file);
  assert.deepEqual(readdirSync(join(root, "scripts")).sort(), [
    "structured-licenses",
    "structured-parser.cjs",
  ]);
  assert.deepEqual(readdirSync(join(root, "docs")), ["licensing"]);
  assert.deepEqual(readdirSync(join(root, "docs/licensing")), ["notices"]);
  for (const ent of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (ent.isSymbolicLink()) {
      const match =
        /^(exceljs|mammoth|papaparse|unpdf|yauzl)-[a-f0-9]{16}$/.exec(ent.name);
      assert(
        !packaged &&
          match &&
          resolve(ent.parentPath) === resolve(root, ".next/node_modules") &&
          realpathSync(join(ent.parentPath, ent.name)) ===
            resolve(root, "node_modules", match[1]),
        "Unexpected server link",
      );
      continue;
    }
    assert(ent.isFile() || ent.isDirectory());
    assert(
      !/^(?:\.env(?:\..*)?|\.git|\.npmrc|\.netrc|\.ssh|\.vercel|id_rsa)$|\.(?:tsbuildinfo|key|pfx|p12|sqlite(?:-wal|-shm)?|nft\.json)$/i.test(
        ent.name,
      ),
      "Unsafe server entry " + ent.name,
    );
  }
}

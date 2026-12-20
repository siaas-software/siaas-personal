import { buildSync } from "esbuild";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const supplements = {
  "@cfworker/json-schema@4.1.1": {
    file: "docs/licensing/notices/cfworker-json-schema-4.1.1-LICENSE",
    source:
      "https://github.com/cfworker/cfworker/blob/5409fdc2bd144f68e8b28c61c71fcb16600000a6/LICENSE.md",
    sha256: "376944252ab78ca6b41aee44ddea8894927ee67891e77e61eb9d59af63e35094",
    integrity:
      "sha512-gAmrUZSGtKc3AiBL71iNWxDsyUC5uMaKKGdvzYsBoTW/xi42JQHl7eKV2OYzCUqvc+D2RCcf7EXY2iCyFIk6og==",
  },
  "js-tiktoken@1.0.21": {
    file: "docs/licensing/notices/js-tiktoken-1.0.21-LICENSE",
    source:
      "https://github.com/dqbd/tiktoken/blob/4c8b748e07992c00386f3180af5c574b27b65139/LICENSE",
    sha256: "418cb499b436128d653d79941333a5437b7be2ea9213dcc2f04d15d5d2c51d86",
    integrity:
      "sha512-biOj/6M5qdgx5TKjDnFT1ymSpM5tbd3ylwDtrQvFQSu0Z7bBYko2dF+W/aUkXUPuk6IVpRxk/3Q2sHOzGlS36g==",
  },
};
export function checkSupplements(root, lock) {
  const offline = readFileSync(join(root, "THIRD_PARTY_NOTICES.md"));
  for (const [id, pin] of Object.entries(supplements)) {
    const pkg =
      lock.packages["node_modules/" + id.slice(0, id.lastIndexOf("@"))];
    assert.equal(pkg.integrity, pin.integrity, id);
    assert(id.endsWith("@" + pkg.version), id);
    const bytes = readFileSync(join(root, pin.file));
    assert.equal(sha(bytes), pin.sha256, pin.file);
    assert(
      offline.includes(bytes) && offline.includes(pin.source),
      "Missing offline attribution for " + id,
    );
  }
}

const index = "headless-notices.json";
export function packageRoots(inputs) {
  const paths = new Set();
  for (const input of Object.keys(inputs)) {
    if (!input.includes("node_modules/")) continue;
    const match = input.match(
      /^(node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+)\//,
    );
    assert(match && !match[1].split("/").includes(".."), input);
    paths.add(match[1]);
  }
  return [...paths].sort();
}

// Derive required files from the build inputs and installed sources, never
// from a list of notice paths supplied by the staged directory.
function inventory(root, paths, emit) {
  const lock = JSON.parse(readFileSync("package-lock.json"));
  checkSupplements(".", lock);
  assert(
    paths.length &&
      paths.every(
        (p) =>
          typeof p === "string" &&
          Object.hasOwn(lock.packages, p) &&
          p.startsWith("node_modules/"),
      ),
  );
  const packages = paths.map((path) => {
    const { name, version } = JSON.parse(
      readFileSync(join(path, "package.json")),
    );
    const meta = lock.packages[path];
    assert.equal(version, meta.version, path);
    assert.equal(name, meta.name ?? path.split("node_modules/").at(-1), path);
    const extra = supplements[name + "@" + version];
    const files = readdirSync(path, { withFileTypes: true })
      .filter(
        (e) =>
          e.isFile() &&
          /^(?:licen[cs]es?|notices?|copying|copyright|authors)(?:[._-]|$)/i.test(
            e.name,
          ),
      )
      .map((e) => e.name)
      .sort();
    assert(
      extra ||
        files.some((f) => /^(?:licen[cs]es?|copying)(?:[._-]|$)/i.test(f)),
      "Missing license for " + path,
    );
    const notices = files.map((file) => {
      const bytes = readFileSync(join(path, file));
      assert(bytes.toString().trim(), path);
      const target = join(root, "licenses/headless", path.slice(13), file);
      if (emit) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes);
      } else assert.equal(sha(readFileSync(target)), sha(bytes), path);
      return { file, sha256: sha(bytes) };
    });
    if (extra) notices.push(extra);
    return { path, name, version, notices };
  });
  return { sha256: sha(readFileSync(join(root, "headless.cjs"))), packages };
}
export function emitHeadlessNotices(root, inputs) {
  const manifest = inventory(root, packageRoots(inputs), true);
  writeFileSync(join(root, index), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}
export function verifyHeadlessNotices(root) {
  const actual = JSON.parse(readFileSync(join(root, index)));
  checkSupplements(root, JSON.parse(readFileSync("package-lock.json")));
  // Neither the submitted path list nor its bundle digest is authoritative.
  const reference = buildSync({
    entryPoints: ["scripts/installed-headless.ts"],
    bundle: true,
    platform: "node",
    target: "node24",
    format: "cjs",
    legalComments: "eof",
    metafile: true,
    write: false,
  });
  const paths = packageRoots(reference.metafile.inputs);
  assert.equal(
    actual.sha256,
    sha(reference.outputFiles[0].contents),
    "Unexpected headless bundle",
  );
  assert.deepEqual(
    actual.packages.map((p) => p.path),
    paths,
    "Incomplete headless package set",
  );
  assert.deepEqual(actual, inventory(root, paths, false));
  return actual;
}

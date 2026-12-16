import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { managedPackages, prepareArchives } from "../scripts/verified-ci.mjs";

test("locked semver copies meet the GHSA-rfgr-cjwv-66j6 fixes, including nested tools", async () => {
  const { packages } = JSON.parse(
    await readFile(new URL("../package-lock.json", import.meta.url), "utf8"),
  );
  const minimum = new Map([[5, [7, 3]], [6, [3, 2]], [7, [8, 6]]]);
  for (const [path, entry] of Object.entries(packages)) {
    if (!path.endsWith("node_modules/semver") && entry.name !== "semver") continue;
    assert.match(entry.version, /^\d+\.\d+\.\d+$/, path);
    const [major, minor, patch] = entry.version.split(".").map(Number);
    const floor = minimum.get(major);
    assert.ok(floor, `Review semver major at ${path}`);
    assert.ok(
      minor > floor[0] || (minor === floor[0] && patch >= floor[1]),
      `${path} still uses semver ${entry.version}`,
    );
  }
});

test("verified input acquisition retains authenticated bytes across cache replacement", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "verified-deps-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = join(root, "cache");
  const url = "https://registry.npmjs.org/example/-/example-1.tgz";
  const bytes = Buffer.from("bounded archive fixture");
  const digest = createHash("sha512").update(bytes).digest();
  const entry = {
    resolved: url,
    integrity: "sha512-" + digest.toString("base64"),
  };
  await writeFile(
    join(root, "package-lock.json"),
    JSON.stringify({
      lockfileVersion: 3,
      packages: { "": {}, "node_modules/example": entry },
    }),
  );
  const offline = async () => {
    throw Error("offline");
  };
  await assert.rejects(
    prepareArchives(root, cache, { download: offline }),
    /offline/,
  );
  await assert.rejects(
    prepareArchives(root, cache, {
      download: async () => Buffer.from("incorrect"),
    }),
    /integrity mismatch/,
  );
  await prepareArchives(root, cache, { download: async () => bytes });
  const prepared = await prepareArchives(root, cache, { download: offline });
  await writeFile(
    join(cache, digest.toString("hex")),
    "changed after verification",
  );
  assert.deepEqual(prepared.get(url).bytes, bytes);
  await assert.rejects(
    prepareArchives(root, cache, { download: offline }),
    /integrity mismatch/,
  );
});

test("managed installation preserves upstream pins and all other optional natives", async () => {
  const { readFile } = await import("node:fs/promises");
  const { packages } = JSON.parse(await readFile("package-lock.json"));
  const before = structuredClone(packages);
  const selected = managedPackages(packages);
  assert.deepEqual(packages, before);
  const next = "node_modules/next";
  assert.equal(packages[next].optionalDependencies.sharp, "^0.35.5");
  assert(!("sharp" in selected[next].optionalDependencies));
  for (const [path, entry] of Object.entries(packages)) {
    if (/^node_modules\/(sharp|@img\/(colour|sharp-.+)|detect-libc|@emnapi\/runtime)$/.test(path)) {
      assert(!Object.hasOwn(selected, path), path);
    } else if (path !== next) assert.deepEqual(selected[path], entry, path);
  }
  for (const binary of ["linux-x64-gnu", "win32-x64-msvc"]) {
    const name = "@next/swc-" + binary;
    assert.equal(selected[next].optionalDependencies[name], selected[next].version);
    assert.equal(selected["node_modules/" + name].integrity, packages["node_modules/" + name].integrity);
  }
  packages[""].dependencies["detect-libc"] = "2.1.2";
  assert.throws(() => managedPackages(packages), /Unexpected dependency/);
});

test("managed selection rejects aliases, nested bindings and new vendor paths", () => {
  for (const [path, entry] of [
    ["alias", { name: "@img/sharp-win32-x64" }],
    ["alias", { resolved: "https://registry.npmjs.org/@img%2fsharp-linux-x64/-/alias.tgz" }],
    ["libvips", {}],
    ["a/node_modules/@img/sharp-another", { optional: true }],
  ]) {
    assert.throws(() => managedPackages({ ["node_modules/" + path]: entry }),
      /Unexpected image runtime/);
  }
});

test("cold acquisition never requests the optional optimizer or its native payloads", async t => {
  const root = await mkdtemp(join(tmpdir(), "verified-optimizer-"));
  t.after(() => rm(root, {recursive:true, force:true}));
  const bytes = Buffer.from("pinned compiler");
  const entry = name => ({
    optional: true,
    resolved: "https://registry.npmjs.org/" + name + "/-/fixture.tgz",
    integrity: "sha512-" + createHash("sha512").update(bytes).digest("base64"),
  });
  const swc = "@next/swc-linux-x64-gnu";
  const names = [swc, "sharp", "@img/colour", "@img/sharp-linux-x64",
    "@img/sharp-libvips-linux-x64", "@img/sharp-win32-x64"];
  const packages = Object.fromEntries(names.map(name => ["node_modules/" + name, entry(name)]));
  await writeFile(join(root,"package-lock.json"), JSON.stringify({lockfileVersion:3,packages}));
  const downloads = [];
  const inputs = await prepareArchives(root, join(root,"cache"), {
    download: async url => { downloads.push(url); return bytes; },
  });
  assert.deepEqual(downloads, [entry(swc).resolved]);
  assert.deepEqual([...inputs.keys()], downloads);
});

// Run after prepare-package on an isolated checkout. No installed profile required.
import { verifyHeadlessNotices } from "../scripts/lib/headless-notices.mjs";
import { verifyServerFiles } from "../scripts/lib/server-files.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
const sha = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const lock = json("package-lock.json").packages;
const pathsFor = (name) =>
  Object.keys(lock).filter(
    (p) => p.endsWith("/node_modules/" + name) || p === "node_modules/" + name,
  );
for (const [name, version] of Object.entries({
  papaparse: "5.7.2",
  plist: "3.1.0",
  glob: "7.2.3",
})) {
  const root = "node_modules/" + name;
  assert.deepEqual(pathsFor(name), [root]);
  assert.equal(lock[root].version, version);
  assert.equal(json(root + "/package.json").version, version);
}
// Reassess the binary parser advisory on any package or API drift.
const plist = createRequire(import.meta.url)("plist");
assert.deepEqual(Object.keys(plist).sort(), ["build", "parse"]);
assert.deepEqual(readdirSync("node_modules/plist/lib").sort(), [
  "build.js",
  "parse.js",
]);
for (const name of ["index.js", "lib/parse.js", "lib/build.js"]) {
  const path = "node_modules/plist/" + name;
  const source = readFileSync(path, "utf8");
  assert.doesNotMatch(source, /parseBinary|bplist/i);
  if (name === "lib/parse.js") assert.match(source, /new DOMParser/);
  console.log("PASS XML plist", name, sha(path));
}
assert.equal(plist.parse(plist.build({ label: "test" })).label, "test");
const roots = [
  ".next/standalone",
  ".desktop/resources/server",
  ...process.argv.slice(2),
];
const parser = (root) => join(root, "scripts/structured-parser.cjs");
const staged = parser(roots[1]);
assert.equal(sha(parser(roots[0])), sha(staged));
for (const root of roots) {
  verifyServerFiles(root, root !== roots[0]);
  verifyHeadlessNotices(root);
  if (root !== roots[0]) {
    assert.equal(
      sha(join(root, "rc71-packaged.cjs")),
      sha("scripts/lib/rc71-packaged.cjs"),
    );
    assert.equal(
      readFileSync(join(root, "server.js"), "utf8"),
      'import rc71Guard from "./rc71-packaged.cjs";\nrc71Guard.start(import.meta.url);\n' +
        readFileSync(join(roots[0], "server-bound.js"), "utf8"),
    );
  }
  assert.equal(sha(parser(root)), sha(staged));
  const scripts = join(root, "scripts");
  const inventory = json(join(scripts, "structured-licenses/manifest.json"));
  const rows = inventory.filter((x) => x.name === "papaparse");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].version, "5.7.2");
  assert.equal(rows[0].license, "MIT");
  assert.deepEqual(rows[0].notices, ["LICENSE"]);
  assert.equal(
    sha(join(scripts, "structured-licenses/node_modules_papaparse/LICENSE")),
    sha("node_modules/papaparse/LICENSE"),
  );
  assert(!inventory.some((x) => x.name === "plist"));
  assert(
    !json(join(root, "headless-notices.json")).packages.some(
      (x) => x.name === "plist",
    ),
  );
  const source = readFileSync(parser(root), "utf8");
  assert.match(source, /Papa Parse\s+v5\.7\.2/);
  assert.doesNotMatch(source, /Papa Parse\s+v5\.5\.3/);
  console.log("PASS parser", root, inventory.length, sha(parser(root)));
}
for (const root of [roots[0], ".desktop", ...process.argv.slice(2)]) {
  let files = 0;
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isSymbolicLink()) {
      // Only pre-package aliases with exact targets checked by verifyServerFiles.
      assert.equal(root, roots[0]);
      continue;
    }
    if (entry.name === "package.json" && json(path).name === "papaparse") {
      assert.equal(json(path).version, "5.7.2");
      for (const file of ["papaparse.js", "LICENSE"])
        assert.equal(
          sha(join(entry.parentPath, file)),
          sha(join("node_modules/papaparse", file)),
        );
      console.log("PASS traced parser and license", path);
    }
    assert.doesNotMatch(
      path.replaceAll("\\", "/"),
      /node_modules\/plist(?:\/|$)/,
    );
    if (!entry.isFile()) continue;
    files++;
    if (entry.name === "package.json")
      assert.notEqual(json(path).name, "plist");
    if (/\.[cm]?js$/.test(path))
      assert.doesNotMatch(
        readFileSync(path, "utf8"),
        /\bparseBinary\b|bplist00/,
        path,
      );
  }
  console.log(
    "PASS plist package and binary parser marker absent",
    root,
    files,
  );
}
async function parse(text) {
  const w = new Worker(resolve(parser(roots.at(-1))), {
    workerData: { kind: "csv", bytes: Buffer.from(text) },
    resourceLimits: {
      maxOldGenerationSizeMb: 192,
      maxYoungGenerationSizeMb: 32,
    },
  });
  try {
    return await new Promise((ok, fail) => {
      const timer = setTimeout(
        () => fail(Error("Worker exceeded product deadline")),
        20000,
      );
      w.once("message", (m) => {
        clearTimeout(timer);
        ok(m);
      });
      w.once("error", (e) => {
        clearTimeout(timer);
        fail(e);
      });
    });
  } finally {
    await w.terminate();
  }
}
const sample = await parse(
  'id,name,amount\r\n"001","Rome, IT","4.00"\r\n002,"a ""quote""",\r\n',
);
assert.deepEqual(
  sample.sheets[0].rows.map((row) => row.map((cell) => cell.value)),
  [
    ["id", "name", "amount"],
    ["001", "Rome, IT", "4.00"],
    ["002", 'a "quote"', null],
  ],
);
assert.match((await parse('name\n"unfinished')).error, /Malformed CSV/);
assert.match((await parse("x".repeat(8001))).error, /8000/);
const single = await parse('"value"\n'.repeat(12000));
assert.equal(single.sheets[0].rows.length, 12000);
assert(
  single.sheets[0].rows.every(
    (row) => row.length === 1 && row[0].value === "value",
  ),
);
console.log(
  "PASS bundled CSV quoting, text types, empty cell, malformed input, size guard and 12000 quoted single-column records",
);

// Optional unpacked server roots must be the same build as the local stage.
for (const server of roots.slice(2)) {
  const resources = resolve(server, "..");
  const archive = join(resources, "app.asar");
  const asar = createRequire(import.meta.url)("@electron/asar");
  const files = (root) =>
    readdirSync(root, { recursive: true })
      .filter((n) => lstatSync(join(root, n)).isFile())
      .map((n) => n.replaceAll("\\", "/"))
      .sort();
  const expected = files(".desktop/app").filter(
    (n) => n !== "desktop/install-ollama.cjs",
  );
  const actual = asar
    .listPackage(archive)
    .map((n) => n.replaceAll("\\", "/").slice(1))
    .filter((n) => n !== "desktop")
    .sort();
  assert.deepEqual(actual, expected);
  for (const name of expected)
    assert.deepEqual(
      asar.extractFile(archive, name),
      readFileSync(join(".desktop/app", name)),
    );
  const stagedFiles = files(".desktop/resources");
  assert.deepEqual(
    files(resources),
    [...stagedFiles, "app.asar", "app-update.yml"].sort(),
  );
  for (const name of stagedFiles)
    assert.equal(
      sha(join(resources, name)),
      sha(join(".desktop/resources", name)),
      name,
    );
  console.log(
    "PASS exact ASAR files",
    expected.length,
    "and staged resources",
    stagedFiles.length,
    "ASAR",
    sha(archive),
  );
}

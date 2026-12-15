import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { create } from "tar";

test(
  "pinned npm installs authenticated bytes and rejects bad inputs before ci",
  {
    skip: process.versions.node !== "24.24.0" && "requires the release runtime",
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "rc7-npm-ci-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const project = join(dir, "project");
    const cache = join(dir, "cache");
    const payload = join(dir, "package");
    await Promise.all([mkdir(project), mkdir(payload)]);
    await writeFile(
      join(payload, "package.json"),
      JSON.stringify({
        name: "receipt",
        version: "1.0.0",
        scripts: { install: 'node -e "process.exit(41)"' },
      }),
    );
    const archive = join(dir, "receipt.tgz");
    await create({ cwd: dir, gzip: true, file: archive }, ["package"]);
    const bytes = await readFile(archive);
    const digest = createHash("sha512").update(bytes).digest();
    const cached = join(cache, digest.toString("hex"));
    const manifest = {
      name: "fixture",
      version: "1.0.0",
      dependencies: { receipt: "1.0.0" },
    };
    await writeFile(join(project, "package.json"), JSON.stringify(manifest));
    await writeFile(
      join(project, "package-lock.json"),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": manifest,
          "node_modules/receipt": {
            version: "1.0.0",
            resolved: "https://registry.npmjs.org/receipt/-/receipt-1.0.0.tgz",
            integrity: "sha512-" + digest.toString("base64"),
            hasInstallScript: true,
          },
        },
      }),
    );
    const monitor = join(dir, "monitor.mjs");
    await writeFile(
      monitor,
      `import fs from 'node:fs';
    if (process.permission && process.platform === "linux") {
      // Exercise V8 enforcement inside the real installer process.
      const memory = new WebAssembly.Memory({initial: 1, maximum: 1025});
      memory.grow(1023);
      try {
        memory.grow(1);
        throw Error("Missing installer Wasm memory bound");
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
      const limits = fs.readFileSync("/proc/self/limits", "utf8");
      for (const [label, value] of [["Max cpu time", "300"], ["Max address space", "4294967296"]]) {
        if (!limits.split("\\n").some(l => l.startsWith(label) && l.includes(value)))
          throw Error("Missing kernel limit " + label);
      }
    }
    globalThis.fetch=async () => {
      if(process.env.INPUT_CASE==='missing') throw Error('missing test archive');
      if(process.env.INPUT_CASE!=='fresh') throw Error('unexpected network fallback');
      return new Response(fs.readFileSync(${JSON.stringify(archive)}));
    };
    const log=console.log;
    console.log=(...args)=>{
      if(process.env.INPUT_CASE==='replace' && String(args[0]).startsWith('Authenticated '))
        fs.writeFileSync(${JSON.stringify(cached)}, 'substituted bytes');
      log(...args);
    };`,
    );
    const npm = [
      join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
      resolve(
        dirname(process.execPath),
        "../lib/node_modules/npm/bin/npm-cli.js",
      ),
    ].find(existsSync);
    assert(npm, "Missing release npm");
    const install = (mode) =>
      spawnSync(
        process.execPath,
        [
          "--import",
          pathToFileURL(monitor).href,
          resolve("scripts/verified-ci.mjs"),
          npm,
          project,
          cache,
        ],
        { encoding: "utf8", env: { ...process.env, INPUT_CASE: mode } },
      );
    const sentinel = join(project, "node_modules/retain");
    await mkdir(dirname(sentinel));
    await writeFile(sentinel, "old");
    assert.match(install("missing").stderr, /missing test archive/);
    assert.equal(await readFile(sentinel, "utf8"), "old");
    for (const mode of ["fresh", "warm", "replace"]) {
      const run = install(mode);
      assert.equal(run.status, 0, run.stderr);
      assert.equal(
        await readFile(
          join(project, "node_modules/receipt/package.json"),
          "utf8",
        ),
        await readFile(join(payload, "package.json"), "utf8"),
      );
    }
    await writeFile(sentinel, "old");
    const damaged = install("warm");
    assert.notEqual(damaged.status, 0);
    assert.match(damaged.stderr, /Archive integrity mismatch/);
    assert.equal(await readFile(sentinel, "utf8"), "old");
    assert.equal((await readdir(cache)).length, 1);
    await writeFile(cached, bytes);
    await writeFile(
      join(project, "package.json"),
      JSON.stringify({ ...manifest, workspaces: ["*"] }),
    );
    assert.match(install("warm").stderr, /No npm workspaces permitted/);
    assert.equal(await readFile(sentinel, "utf8"), "old");
    assert.deepEqual(
      (await readdir(project)).filter((name) => name.startsWith(".install-")),
      [],
    );
  },
);

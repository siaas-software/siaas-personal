// Feed npm's pinned extractor only complete, lock-authenticated buffers. The
// on-disk cache is an acquisition optimization and is never an extraction input.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { constants, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { budgetInputs } from "./archive-budget.mjs";
import {
  fixedRoot,
  checkOutput,
  runInstaller,
  assertNoImageRuntime,
} from "./build-policy.mjs";
import {
  chmod,
  symlink,
  lstat,
  mkdir,
  open,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve, relative, sep } from "node:path";
import { homedir } from "node:os";
import { mkdtemp } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { move } from "./lib/installer-io.mjs";

const maxArchive = 96 * 1024 * 1024;
const maxTotal = 512 * 1024 * 1024;
const sha512 = (bytes) => createHash("sha512").update(bytes).digest("base64");

async function cachedBytes(path) {
  let file;
  try {
    const stat = await lstat(path);
    assert(
      stat.isFile() && stat.size <= maxArchive,
      "Invalid archive cache entry",
    );
    file = await open(
      path,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW || 0) |
        (constants.O_NONBLOCK || 0),
    );
    const actual = await file.stat();
    assert(
      actual.isFile() && actual.size === stat.size,
      "Archive cache entry changed",
    );
    const buffer = Buffer.alloc(actual.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(
        buffer,
        offset,
        buffer.length - offset,
      );
      assert(bytesRead, "Truncated archive cache entry");
      offset += bytesRead;
    }
    assert.equal(
      (await file.read(Buffer.alloc(1), 0, 1)).bytesRead,
      0,
      "Archive cache entry grew",
    );
    return buffer;
  } catch (error) {
    if (error.code === "ENOENT" && !file) return null;
    throw error;
  } finally {
    await file?.close();
  }
}

async function downloadArchive(url) {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok || !response.body)
    throw Error("Missing locked archive: " + url);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    assert(size <= maxArchive, "Archive exceeds acquisition limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function supported(values, platform) {
  if (!values) return true;
  return (
    !values.includes("!" + platform) &&
    (!values.some((value) => !value.startsWith("!")) ||
      values.includes(platform))
  );
}

// The public lock and the extracted Next manifest keep upstream metadata.
// Only npm ci's private staging copy omits the optional optimizer subtree.
// Fail on changed ownership rather than losing a shared or required dependency.
export function managedPackages(packages) {
  const next = "node_modules/next";
  const excluded = new Set([
    "sharp",
    "@img/colour",
    "detect-libc",
    "@emnapi/runtime",
  ]);
  for (const path of Object.keys(packages)) {
    if (path.startsWith("node_modules/@img/sharp-"))
      excluded.add(path.slice("node_modules/".length));
  }
  const selected = {};
  for (const [path, pkg] of Object.entries(packages)) {
    const name = path.split("node_modules/").at(-1);
    if (excluded.has(name)) {
      assert(
        pkg.optional && path === "node_modules/" + name,
        "Unexpected native dependency: " + path,
      );
      continue;
    }
    // Reject new nested variants and aliases before any archive is requested.
    const native = /(?:^|\/)(?:sharp|libvips)(?:$|[-./])/i;
    for (const id of [path, pkg.name, pkg.resolved]) {
      if (id)
        assert(
          !native.test(decodeURIComponent(id)),
          "Unexpected image runtime in lock: " + path,
        );
    }
    const entry = { ...pkg };
    if (path === next && pkg.optionalDependencies?.sharp) {
      const { sharp, ...rest } = pkg.optionalDependencies;
      assert.equal(sharp, "^0.35.5", "Review changed Next optimizer");
      entry.optionalDependencies = rest;
    }
    for (const edges of [
      entry.dependencies,
      entry.optionalDependencies,
      entry.peerDependencies,
      !path && entry.devDependencies,
    ]) {
      for (const dep of Object.keys(edges || {}))
        assert(
          !excluded.has(dep),
          "Unexpected dependency on " + dep + " from " + path,
        );
    }
    selected[path] = entry;
  }
  return selected;
}

export async function prepareArchives(
  project,
  cache,
  { download = downloadArchive } = {},
) {
  const lock = JSON.parse(
    await readFile(join(project, "package-lock.json"), "utf8"),
  );
  assert.equal(lock.lockfileVersion, 3);
  assert(Object.keys(lock.packages).length <= 2048, "Unexpected lockfile size");
  const selected = managedPackages(lock.packages);
  const required = new Map();
  for (const [name, pkg] of Object.entries(lock.packages)) {
    if (!name) continue;
    assert(
      !pkg.link &&
        !pkg.inBundle &&
        /^https:\/\/registry\.npmjs\.org\/[^?#]+\.tgz$/.test(pkg.resolved) &&
        /^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity),
      "Unsupported locked dependency: " + name,
    );
    if (
      !Object.hasOwn(selected, name) ||
      (pkg.optional &&
        (!supported(pkg.os, process.platform) ||
          !supported(pkg.cpu, process.arch)))
    )
      continue;
    assert(
      !required.has(pkg.resolved) ||
        required.get(pkg.resolved) === pkg.integrity,
      "Conflicting archive pins",
    );
    required.set(pkg.resolved, pkg.integrity);
  }
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const dir = await lstat(cache);
  assert(dir.isDirectory(), "Expected a private cache directory");
  if (process.getuid)
    assert(
      dir.uid === process.getuid() && !(dir.mode & 0o077),
      "Unsafe cache ownership or permissions",
    );
  const inputs = new Map();
  let total = 0;
  const jobs = required.entries();
  async function prepare() {
    for (const [url, integrity] of jobs) {
      const path = join(
        cache,
        Buffer.from(integrity.slice(7), "base64").toString("hex"),
      );
      const prior = await cachedBytes(path);
      const bytes = prior ?? (await download(url));
      assert(
        bytes.length <= maxArchive && "sha512-" + sha512(bytes) === integrity,
        "Archive integrity mismatch: " + url,
      );
      total += bytes.length;
      assert(total <= maxTotal, "Dependency inputs exceed installation limit");
      if (!prior) {
        const temp = path + "." + randomUUID();
        try {
          await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
          move(temp, path, () => {
            fixedRoot(cache);
            assert(lstatSync(temp).isFile());
            const entry = lstatSync(path, { throwIfNoEntry: false });
            assert(
              !entry || entry.isFile(),
              "Invalid archive cache destination",
            );
          });
        } finally {
          await rm(temp, { force: true });
        }
      }
      inputs.set(url, { integrity, bytes });
    }
  }
  await Promise.all(Array.from({ length: 4 }, prepare));
  return inputs;
}

export async function install(npmCli, project, cache) {
  assert(
    process.permission &&
      !process.permission.has("child") &&
      !process.permission.has("fs.write", resolve(project, "..")),
    "The dependency worker requires isolated writes and disabled child processes",
  );
  const lockPath = join(project, "package-lock.json");
  const lock = JSON.parse(await readFile(lockPath));
  const { packages } = lock;
  for (const name of Object.keys(packages)) {
    if (name)
      assert(
        /^(?:node_modules\/(?:@[\w.-]+\/)?[\w.-]+\/)*node_modules\/(?:@[\w.-]+\/)?[\w.-]+$/.test(
          name,
        ) && !name.split("/").some((part) => part === "." || part === ".."),
        "Invalid dependency path",
      );
  }
  assert(
    !packages[""].workspaces &&
      !JSON.parse(await readFile(join(project, "package.json"))).workspaces,
    "No npm workspaces permitted",
  );
  assert.equal(process.versions.node, "24.24.0", "Unreviewed Node runtime");
  const npmRequire = createRequire(resolve(npmCli));
  assert.equal(
    npmRequire("../package.json").version,
    "11.21.3",
    "Unreviewed npm implementation",
  );
  assert.equal(
    npmRequire("@npmcli/arborist/package.json").version,
    "9.9.4",
    "Unreviewed dependency installer",
  );
  const arborist = createRequire(npmRequire.resolve("@npmcli/arborist"));
  assert.equal(arborist.resolve("pacote"), npmRequire.resolve("pacote"));
  assert.equal(
    arborist("pacote/package.json").version,
    "21.5.2",
    "Unreviewed archive reader",
  );
  const inputs = await prepareArchives(project, cache);
  console.log(
    "Authenticated " + inputs.size + " locked package archives before npm ci",
  );
  const selected = managedPackages(packages);
  console.log("Installation budget", budgetInputs(inputs, selected));
  await writeFile(lockPath, JSON.stringify({ ...lock, packages: selected }));
  const pacote = arborist("pacote");
  const base = Object.getPrototypeOf(pacote.RemoteFetcher.prototype);
  assert(
    Object.hasOwn(base, "tarballStream"),
    "Unexpected pacote fetcher layout",
  );
  let denied = false;
  base.tarballStream = async function (handler) {
    const input = inputs.get(this.resolved);
    if (
      !(this instanceof pacote.RemoteFetcher) ||
      !input ||
      --input.remaining < 0 ||
      String(this.integrity) !== input.integrity
    ) {
      denied = true;
      throw Error("npm requested an unverified archive");
    }
    return handler(Readable.from([input.bytes]));
  };
  // npm may tolerate some optional dependency errors. A denied archive is fatal.
  process.on("exit", () => {
    if (denied) process.exitCode = 1;
  });
  const scratch = join(project, "npm-cache");
  process.chdir(project);
  process.argv = [
    process.execPath,
    resolve(npmCli),
    "ci",
    "--offline",
    ...(process.platform === "win32" ? [] : ["--no-bin-links"]),
    "--workspaces=false",
    "--userconfig=" + join(project, "empty.npmrc"),
    "--globalconfig=" + join(project, "global.npmrc"),
    "--ignore-scripts",
    "--include=dev",
    "--include=optional",
    "--no-audit",
    "--no-fund",
    "--no-update-notifier",
    "--global=false",
    "--replace-registry-host=never",
    "--cache=" + scratch,
    "--prefix=" + project,
  ];
  try {
    await npmRequire("../lib/cli.js")(process);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

// Node restricts fs.symlink under scoped write permissions. On POSIX, create
// only the lock-declared command links after the extractor has exited, before
// admitting the tree. Windows uses npm's native command shims.
async function linkCommands(stage) {
  const { packages } = JSON.parse(
    await readFile(join(stage, "package-lock.json")),
  );
  for (const [name, pkg] of Object.entries(packages)) {
    if (!name || !pkg.bin) continue;
    const location = join(stage, name);
    if (!lstatSync(location, { throwIfNoEntry: false })) continue;
    assert.equal(fixedRoot(location), location);
    const bin = join(
      stage,
      name.slice(0, name.lastIndexOf("node_modules/")),
      "node_modules",
      ".bin",
    );
    await mkdir(bin, { recursive: true });
    fixedRoot(bin);
    for (const [command, file] of Object.entries(pkg.bin)) {
      const target = resolve(location, file);
      assert(
        /^[a-zA-Z0-9_-]+$/.test(command) && target.startsWith(location + sep),
      );
      assert((await lstat(target)).isFile() && fixedRoot(target) === target);
      await chmod(target, 0o755);
      await symlink(relative(bin, target), join(bin, command));
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [npmCli = process.env.npm_execpath, project = ".", cache] =
    process.argv.slice(2);
  const source = fixedRoot(resolve(project));
  const store = resolve(cache || join(homedir(), ".siaas-verified-archives"));
  await mkdir(store, { recursive: true, mode: 0o700 });
  fixedRoot(store);
  const direct = process.argv[5] === "--stage-only";
  const stage = direct
    ? join(source, ".install-rc72")
    : await mkdtemp(join(source, ".install-"));
  if (direct) mkdirSync(stage, { mode: 0o700 });
  const stageId = lstatSync(stage, { bigint: true });
  const checkStage = () => {
    fixedRoot(stage);
    const now = lstatSync(stage, { bigint: true });
    assert(
      now.isDirectory() && now.dev === stageId.dev && now.ino === stageId.ino,
      "Dependency staging directory changed",
    );
  };
  const target = join(source, "node_modules");
  let retainStage = false;
  try {
    for (const file of ["package.json", "package-lock.json"])
      await writeFile(join(stage, file), await readFile(join(source, file)), {
        flag: "wx",
      });
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          !/^(?:npm_config_|NODE_OPTIONS$|NODE_PATH$|NODE_COMPILE_CACHE$)/i.test(
            key,
          ),
      ),
    );
    const args = [
      "--max-old-space-size=1024",
      "--disable-wasm-trap-handler",
      // On a cold cache, Node fetch initializes the Wasm HTTP parser. Cap its
      // linear memory at 1024 × 64 KiB so it fits alongside extraction under
      // Linux's existing 4 GiB address-space limit.
      ...(process.platform === "linux" ? ["--wasm-max-mem-pages=1024"] : []),
      "--permission",
      "--allow-fs-read=*",
      "--allow-fs-write=" + stage,
      "--allow-fs-write=" + store,
      ...(process.env.SIAAS_SOURCE_NODE ? [] : process.execArgv),
      "--input-type=module",
      "-e",
      "const {install}=await import(process.argv[1]);await install(...process.argv.slice(2))",
      import.meta.url,
      resolve(npmCli),
      stage,
      store,
    ];
    await runInstaller(args, env, stage);
    const modules = join(stage, "node_modules");
    if (process.platform !== "win32") await linkCommands(stage);
    checkOutput(modules);
    // Verify actual extraction before replacing any existing installation.
    assertNoImageRuntime(modules);
    const inspect = (path) =>
      lstatSync(path, { throwIfNoEntry: false, bigint: true });
    const old = inspect(target);
    checkStage();
    if (direct) {
      // Only the authenticated direct manager owns the final move. Keep npm's
      // write permissions confined to the private extraction as before.
      assert(!old, "Unexpected dependency destination");
      for (const file of ["package.json", "package-lock.json"])
        await rm(join(stage, file));
      // npm may recreate its log directory during worker shutdown.
      const logs = join(stage, "npm-cache");
      if (inspect(logs)) {
        assert(inspect(logs).isDirectory());
        fixedRoot(logs);
        await rm(logs, { recursive: true, maxRetries: 4, retryDelay: 200 });
      }
      assert.deepEqual(readdirSync(stage), ["node_modules"]);
      retainStage = true;
    } else {
      const transfer = (from, to, expected) =>
        move(from, to, () => {
          checkStage();
          const current = inspect(from);
          assert(
            current?.isDirectory() &&
              current.dev === expected.dev &&
              current.ino === expected.ino &&
              !inspect(to),
            "Unsafe dependency move",
          );
        });
      const previous = join(stage, "previous");
      const extracted = inspect(modules);
      if (old) transfer(target, previous, old);
      try {
        transfer(modules, target, extracted);
      } catch (error) {
        if (old) {
          retainStage = true;
          try {
            transfer(previous, target, old);
          } catch (rollback) {
            throw Error(
              "Cannot restore dependencies. Preserve " +
                stage +
                " for manual recovery.",
              { cause: rollback },
            );
          }
          retainStage = false;
        }
        throw error;
      }
    }
  } finally {
    if (!retainStage) {
      checkStage();
      await rm(stage, {
        recursive: true,
        force: true,
        maxRetries: 4,
        retryDelay: 200,
      });
    }
  }
}

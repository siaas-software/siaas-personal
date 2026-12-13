// Feed npm's pinned extractor only complete, lock-authenticated buffers. The
// on-disk cache is an acquisition optimization and is never an extraction input.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { constants, rmSync } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { mkdtemp } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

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
      pkg.optional &&
      (!supported(pkg.os, process.platform) ||
        !supported(pkg.cpu, process.arch))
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
          await rename(temp, path);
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

async function install(npmCli, project, cache) {
  assert.equal(process.versions.node, "24.24.0", "Unreviewed Node runtime");
  const npmRequire = createRequire(resolve(npmCli));
  assert.equal(
    npmRequire("../package.json").version,
    "11.21.3",
    "Unreviewed npm implementation",
  );
  assert.equal(npmRequire("@npmcli/arborist/package.json").version, "9.9.4", "Unreviewed dependency installer");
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
  const scratch = await mkdtemp(join(tmpdir(), "siaas-npm-"));
  process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
  process.chdir(project);
  process.argv = [
    process.execPath,
    resolve(npmCli),
    "ci",
    "--offline",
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

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [npmCli, project, cache] = process.argv.slice(2);
  await install(
    resolve(npmCli),
    resolve(project),
    resolve(cache || join(homedir(), ".siaas-verified-archives")),
  );
}

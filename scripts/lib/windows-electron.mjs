// Fixed Windows x64 runtime for the RC8 directory build. The tree hash covers
// sorted UTF-8 "relative/path UPPERCASE_SHA256" rows joined by LF.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createReadStream,
  lstatSync,
  realpathSync,
  readdirSync,
} from "node:fs";
import { copyFile, mkdir, readdir, unlink, constants } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { extractZip } from "../../desktop/safe-zip.cjs";

export const version = "44.12.2";
const zipHash =
  "32068f41ef9675b08358d9a0e90566eea3fdd5046ce259db0d7cce22fe83c821";
const treeHash =
  "c1cd57b5f44a1433f2d12e54c3e02d3660fb937aff604766a11b93203a5d2dda";

function requireInput(condition) {
  if (!condition)
    throw Object.assign(new Error("Unexpected Electron input"), {
      code: "EINTEGRITY",
    });
}

export function identity(path, directory) {
  const stat = lstatSync(path, { bigint: true });
  requireInput(
    directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n,
  );
  requireInput(realpathSync.native(path) === resolve(path));
  return stat.dev + ":" + stat.ino;
}

// Only callers that can revalidate the same object on each attempt may retry.
// Never retry a whole extraction, build, download or ambiguous mutation.
export async function lockedFileOperation(operation, revalidate, sleep = wait) {
  for (let attempt = 0; ; attempt++) {
    revalidate();
    try {
      return await operation();
    } catch (error) {
      if (attempt === 5 || !["EPERM", "EACCES", "EBUSY"].includes(error.code))
        throw error;
      await sleep(100 * 2 ** attempt);
    }
  }
}

async function hashFile(path) {
  const id = identity(path, false);
  const check = () => requireInput(identity(path, false) === id);
  return lockedFileOperation(async () => {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    check();
    return hash.digest("hex");
  }, check);
}

export async function verifyTree(dir, copied = false) {
  const rows = [];
  const placeholders = new Map();
  let bytes = 0;
  async function visit(prefix) {
    const path = join(dir, prefix);
    const id = identity(path, true);
    const names = await lockedFileOperation(
      () => readdir(path),
      () => requireInput(identity(path, true) === id),
    );
    requireInput(names.length <= 73);
    for (const name of names) {
      const file = join(path, name);
      if (!prefix && (name === "resources" || name === "locales")) {
        await visit(name + "/");
        continue;
      }
      const stat = lstatSync(file);
      if (
        prefix + name === "resources/default_app.asar" ||
        prefix + name === "version"
      )
        placeholders.set(prefix + name, identity(file, false));
      requireInput(
        stat.isFile() && rows.length < 73 && (bytes += stat.size) <= 386713647,
      );
      const key =
        copied && !prefix && name === "LICENSE.electron.txt"
          ? "LICENSE"
          : prefix + name;
      rows.push(key + " " + (await hashFile(file)).toUpperCase());
    }
    requireInput(identity(path, true) === id);
  }
  await visit("");
  if (copied) identity(join(dir, "LICENSE.electron.txt"), false);
  requireInput(
    rows.length === 73 &&
      bytes === 386713647 &&
      createHash("sha256").update(rows.sort().join("\n")).digest("hex") ===
        treeHash,
  );
  return placeholders;
}

// Use Electron Builder's unpacked electronDist input. The original bulk
// win-unpacked.tmp -> win-unpacked rename is no longer needed.
export async function prepareElectron(archive, work) {
  const zip = join(work, "runtime.zip");
  const runtime = join(work, "electron");
  requireInput(
    lstatSync(archive).isFile() && lstatSync(archive).size === 158717608,
  );
  await copyFile(archive, zip, constants.COPYFILE_EXCL);
  requireInput((await hashFile(zip)) === zipHash);
  await mkdir(runtime);
  await extractZip(zip, runtime);
  await verifyTree(runtime);
  return runtime;
}

export async function checkCopiedElectron(dir) {
  // Electron Builder renames LICENSE even for custom distributions. Its
  // default removal of version/default_app.asar is skipped for electronDist.
  const id = identity(dir, true);
  const verified = await verifyTree(dir, true);
  for (const name of ["resources/default_app.asar", "version"]) {
    const path = join(dir, name);
    const file = verified.get(name);
    await lockedFileOperation(
      () => unlink(path),
      () =>
        requireInput(
          identity(dir, true) === id && identity(path, false) === file,
        ),
    );
  }
  assert.equal(identity(dir, true), id);
}

// Pass only overrides. Builder loads the project's electron-builder.cjs.
export function electronConfig(dist, electronDist, phase) {
  const distId = identity(dist, true);
  const inputId = identity(electronDist, true);
  const out = join(dist, "win-unpacked");
  return {
    electronDist,
    beforePack: ({ appOutDir }) => {
      assert.equal(appOutDir, out);
      requireInput(
        identity(dist, true) === distId &&
          identity(electronDist, true) === inputId,
      );
      requireInput(
        !readdirSync(dist).some(
          (name) => name.toLowerCase() === "win-unpacked",
        ),
      );
    },
    afterExtract: async ({ appOutDir }) => {
      phase("verify-copy");
      assert.equal(appOutDir, out);
      requireInput(identity(dist, true) === distId);
      await checkCopiedElectron(out);
      phase("package");
    },
  };
}

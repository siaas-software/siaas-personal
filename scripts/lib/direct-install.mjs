// Direct RC installs only. Trust the freshly verified bootstrap, never a path
// or a command from a prior attempt. The local seal assumes a private account.
import {
  closeSync,
  openSync,
  readSync,
  copyFileSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import policy from "./rc71.cjs";
import {
  provisionRuntime,
  runtimePaths,
  sha256,
  verifyRuntime,
} from "./managed-runtime.mjs";
import { createSourceDesktop, executable } from "./source-desktop.mjs";
import { buildSource } from "./source-build.mjs";
import { move } from "./installer-io.mjs";

const { identity, present, record, version } = policy;
const win = process.platform === "win32";
const scratch = [".next", ".desktop", "node_modules"];
const output = {
  dependencies: ".next",
  compiled: ".desktop",
  prepared: "dist",
};
const hex = /^[a-f0-9]{64}$/;
function requireSafe(ok) {
  if (!ok)
    throw Error(
      "RC9.1 checkpoint or files do not match. Stop, preserve the directory and logs, and request manual review. Do not remove locks or profiles.",
    );
}

// Hash names, modes, link targets and regular file bytes without following
// directory links. Only the next phase's disposable output may be incomplete.
function fileHash(path) {
  const hash = createHash("sha256");
  const size = lstatSync(path).size;
  if (size < 1024 * 1024) return hash.update(readFileSync(path)).digest();
  const fd = openSync(path, "r"),
    buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0;)
      hash.update(buf.subarray(0, n));
    return hash.digest();
  } finally {
    closeSync(fd);
  }
}
export function fingerprint(base, skip) {
  identity(base);
  const h = createHash("sha256");
  function visit(path) {
    for (const name of readdirSync(path).sort()) {
      if (
        path === base &&
        (Array.isArray(skip) ? skip.includes(name) : name === skip)
      )
        continue;
      const file = join(path, name);
      const st = lstatSync(file);
      h.update(JSON.stringify([file.slice(base.length), st.mode]));
      if (st.isDirectory()) visit(file);
      else if (st.isSymbolicLink()) {
        requireSafe(realpathSync.native(file).startsWith(base + sep));
        h.update(JSON.stringify(readlinkSync(file)));
      } else {
        requireSafe(st.isFile() && st.nlink === 1);
        h.update(fileHash(file));
      }
    }
  }
  visit(base);
  return h.digest("hex");
}

function privateFile(file) {
  identity(file, true);
  requireSafe(!process.getuid || !(lstatSync(file).mode & 0o077));
}

// SQLite provides a kernel-backed, crash-released cross-platform mutex. No
// SQL, PID or stale-lock deletion is needed from another installer's state.
function acquire(root, fresh) {
  const file = join(root, ".install-lock");
  if (fresh) writeFileSync(file, "", { mode: 0o600, flag: "wx" });
  privateFile(file);
  requireSafe(
    lstatSync(file).size === 0 &&
      ["-wal", "-shm", "-journal"].every((s) => !present(file + s)),
  );
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
    return db;
  } catch (error) {
    db.close();
    throw Error(
      "Another installation is running or the lock is unavailable. Wait for it to finish and retry.",
      { cause: error },
    );
  }
}

function journal(root, manifest, fresh) {
  const keyFile = join(root, ".install-key"),
    file = join(root, ".install.json");
  if (fresh)
    writeFileSync(keyFile, randomBytes(32), { flag: "wx", mode: 0o600 });
  privateFile(keyFile);
  const key = readFileSync(keyFile);
  requireSafe(key.length === 32);
  const seal = (data) =>
    createHmac("sha256", key).update(JSON.stringify(data)).digest("hex");
  const release = seal([
    1,
    root,
    identity(root),
    process.platform,
    process.arch,
    version,
    manifest.sha256,
    manifest.size,
    manifest.runtime.version,
    manifest.runtime.sha256,
  ]);
  let data;
  function save(changes) {
    data = { ...data, ...changes };
    const tmp = file + ".new";
    if (present(tmp)) {
      privateFile(tmp);
      rmSync(tmp);
    }
    writeFileSync(tmp, JSON.stringify({ data, mac: seal(data) }), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    move(tmp, file, () => {
      requireSafe(identity(root) === data.proof.rootId);
      privateFile(tmp);
    });
  }
  if (fresh)
    save({
      schema: 1,
      release,
      proof: fresh,
      created: Date.now(),
      phase: "start",
    });
  else {
    privateFile(file);
    let saved;
    try {
      saved = record(file);
    } catch {
      requireSafe(false);
    }
    requireSafe(
      saved?.data && typeof saved.data === "object" && saved.data.proof,
    );
    data = saved.data;
    requireSafe(
      saved.mac === seal(data) &&
        data.schema === 1 &&
        data.release === release &&
        data.proof.root === root &&
        data.proof.rootId === identity(root) &&
        data.proof.version === version &&
        Number.isSafeInteger(data.created) &&
        data.created <= Date.now() &&
        [
          "start",
          "building",
          "extracted",
          ...Object.keys(output),
          "packaged",
          "ready",
          "done",
        ].includes(data.phase) &&
        (data.phase === "done" || Date.now() - data.created < 30 * 86400000),
    );
  }
  return {
    get data() {
      return data;
    },
    save,
  };
}

export async function installDirect(state, manifest, prepared, emit) {
  const { root, versions, current, lock } = state;
  policy.directRoot(root);
  if (present(root) && !present(join(root, ".install.json")))
    throw Error(
      "Another installation may be initializing or the root is unrecognized. Wait and retry. Preserve unrecognized files for review.",
    );
  const fresh = present(root) ? null : policy.claim(root, false);
  const rootId = identity(root);
  requireSafe(!process.getuid || !(lstatSync(root).mode & 0o077));
  const db = acquire(root, fresh);
  try {
    const lockId = identity(join(root, ".install-lock"), true);
    if (present(current)) policy.verify(root, join(root, "profile"));
    const j = journal(root, manifest, fresh);
    const { proof, created } = j.data;
    const id = version + "-" + created,
      stage = join(root, "stage-" + id),
      source = join(stage, "source"),
      dest = join(versions, id),
      profile = join(root, "profile");
    const { launcher, launch } = createSourceDesktop(state);
    const launcherPath = join(root, win ? "launch-rc.cmd" : "launch-rc.sh");
    const guard = () => {
      policy.directRoot(root);
      requireSafe(
        identity(root) === rootId &&
          rootId === proof.rootId &&
          !present(lock) &&
          identity(join(root, ".install-lock"), true) === lockId,
      );
      for (const name of [
        "cli-owner.json",
        ".cli-lock",
        "source-manager.mjs",
        "instance.json",
      ])
        requireSafe(!present(join(root, name)));
      if (!["ready", "done"].includes(j.data.phase)) policy.pending(proof);
      for (const name of ["build-home", "runtimes"])
        if (present(join(root, name))) identity(join(root, name));
      if (j.data.stageId && j.data.phase !== "done")
        requireSafe(identity(stage) === j.data.stageId);
    };
    guard();
    if (j.data.child) {
      try {
        process.kill(j.data.child, 0);
        throw Error(
          "A previous build process is still running. Wait until it exits before retrying.",
        );
      } catch (e) {
        if (e.code !== "ESRCH") throw e;
      }
      j.save({ child: null });
    }
    const cache = join(root, ".downloads");
    if (!present(cache)) mkdirSync(cache, { mode: 0o700 });
    identity(cache);
    for (const [name, sha] of [
      ["source.zip", manifest.sha256],
      [win ? "node.zip" : "node.tar.gz", manifest.runtime.sha256],
    ]) {
      const file = join(prepared, name);
      identity(file, true);
      requireSafe((await sha256(file)) === sha);
      const cached = join(cache, name);
      if (!present(cached)) {
        const part = cached + ".part";
        if (present(part)) {
          identity(part, true);
          rmSync(part);
        }
        copyFileSync(file, part, constants.COPYFILE_EXCL);
        move(part, cached, guard, emit);
      }
      identity(cached, true);
      requireSafe((await sha256(cached)) === sha);
    }
    const spec = manifest.runtime,
      paths = runtimePaths(root, spec.version);
    // Compare the entire managed toolchain to the fresh bootstrap extraction,
    // independently of the local checkpoint, before reusing Node or npm.
    const expected = fingerprint(
      join(prepared, spec.name.replace(/\.(zip|tar\.gz)$/, "")),
    );
    if (!present(paths.folder)) {
      requireSafe(j.data.phase === "start");
      await provisionRuntime(root, spec, prepared, {
        seal(folder) {
          guard();
          j.save({ runtimeHash: fingerprint(folder) });
        },
        guard,
        emit,
      });
    } else emit("runtime", "Rechecking existing managed runtime");
    const verify = async () => {
      guard();
      requireSafe(
        hex.test(j.data.runtimeHash) &&
          fingerprint(paths.folder) === j.data.runtimeHash &&
          fingerprint(paths.folder, "runtime.json") === expected,
      );
      const runtime = record(join(paths.folder, "runtime.json"));
      policy.runtime(root, { runtime });
      await verifyRuntime(runtime, spec.version);
      return runtime;
    };
    const runtime = await verify();
    emit("runtime", "Verified managed runtime and npm");
    if (j.data.phase === "done") {
      const active = policy.verify(root, profile);
      requireSafe(j.data.receipt === fileHash(current).toString("hex"));
      requireSafe(JSON.stringify(active.runtime) === JSON.stringify(runtime));
      requireSafe(
        identity(versions) === j.data.versionsId &&
          identity(profile) === j.data.profileId,
      );
      requireSafe(
        active.binding.id === proof.id &&
          active.folder === id &&
          identity(dest) === j.data.sourceId,
      );
      validate(dest);
      requireSafe(fingerprint(dest) === j.data.digest);
      checkRegistration(active);
      clean();
      emit(
        "completed",
        `SIAAS Personal ${version} (${policy.slot(root)}) is already installed. Use the existing launcher.`,
      );
      return;
    }
    if (!j.data.stageId) {
      if (!present(stage)) mkdirSync(stage, { mode: 0o700 });
      requireSafe(!readdirSync(stage).length);
      j.save({ stageId: identity(stage) });
    }
    if (!["ready", "packaged"].includes(j.data.phase)) {
      guard();
      if (j.data.phase === "building") {
        if (present(source)) requireSafe(identity(source) === j.data.sourceId);
        // No dependency set was committed. Re-extract only this owned attempt.
        if (present(source)) rmSync(source, { recursive: true });
        j.save({ phase: "start" });
      }
      if (j.data.phase === "start") {
        if (!present(source)) mkdirSync(source, { mode: 0o700 });
        requireSafe(!readdirSync(source).length);
        j.save({ phase: "building", sourceId: identity(source) });
      } else if (j.data.phase !== "extracted") {
        const disposable = output[j.data.phase];
        requireSafe(
          identity(source) === j.data.sourceId &&
            fingerprint(source, disposable) === j.data.digest,
        );
        const dir = join(source, disposable);
        if (present(dir)) {
          identity(dir);
          rmSync(dir, { recursive: true });
        }
        emit("resume", "Verified " + j.data.phase + " checkpoint");
      }
      const pending = join(source, ".install-rc72");
      const modules = join(pending, "node_modules");
      const target = join(source, "node_modules");
      const sourceHash = () =>
        fingerprint(source, [".install-rc72", "node_modules"]);
      const resume = {
        stageDependencies() {
          guard();
          requireSafe(identity(source) === j.data.sourceId && !present(target));
          const pendingId = identity(pending);
          const modulesId = identity(modules);
          requireSafe(readdirSync(pending).length === 1);
          j.save({
            phase: "extracted",
            pendingId,
            modulesId,
            sourceHash: sourceHash(),
            modulesHash: fingerprint(modules),
          });
          emit("checkpoint", "extracted");
        },
        installDependencies() {
          // A crash can leave the authenticated tree on either side of the
          // rename. Never replace or merge with an unrelated destination.
          const check = (moved) => {
            guard();
            requireSafe(identity(source) === j.data.sourceId);
            if (present(pending)) {
              requireSafe(
                identity(pending) === j.data.pendingId &&
                  readdirSync(pending).length === (moved ? 0 : 1),
              );
            } else requireSafe(moved);
            requireSafe(
              !present(moved ? modules : target) &&
                identity(moved ? target : modules) === j.data.modulesId,
            );
          };
          const moved = present(target);
          check(moved);
          requireSafe(
            sourceHash() === j.data.sourceHash &&
              fingerprint(moved ? target : modules) === j.data.modulesHash,
          );
          emit("resume", "Verified extracted dependencies");
          if (!moved) move(modules, target, () => check(false), emit);
          check(true);
          requireSafe(
            fingerprint(target) === j.data.modulesHash &&
              sourceHash() === j.data.sourceHash,
          );
          if (present(pending)) rmdirSync(pending);
          this.seal("dependencies");
        },
        get phase() {
          return j.data.phase === "building" ? null : j.data.phase;
        },
        child(pid) {
          guard();
          j.save({ child: pid });
        },
        seal(phase) {
          guard();
          requireSafe(identity(source) === j.data.sourceId);
          emit("verifying", "Recording verified " + phase + " files");
          j.save({ phase, digest: fingerprint(source) });
          emit("checkpoint", phase);
        },
      };
      await buildSource({
        manifest,
        prepared,
        stage,
        source,
        runtime,
        emit,
        guard,
        resume,
      });
      guard();
      validate(source);
      // Do not relocate build-only trees, which can include absolute Windows junctions.
      const ids = scratch.map((name) => identity(join(source, name)));
      j.save({ phase: "packaged", ids, digest: fingerprint(source, scratch) });
    }
    if (j.data.phase === "packaged") {
      requireSafe(
        identity(source) === j.data.sourceId &&
          fingerprint(source, scratch) === j.data.digest,
      );
      for (const [index, name] of scratch.entries()) {
        const folder = join(source, name);
        if (present(folder)) {
          guard();
          requireSafe(identity(folder) === j.data.ids[index]);
          rmSync(folder, { recursive: true, maxRetries: 4, retryDelay: 200 });
        }
      }
      requireSafe(fingerprint(source) === j.data.digest);
      j.save({ phase: "ready" });
      emit("checkpoint", "ready");
    } else emit("resume", "Verifying completed build before activation");

    function validate(base) {
      requireSafe(identity(base) === j.data.sourceId);
      const exe = executable(base);
      const resources = join(dirname(exe), "resources");
      for (const path of [
        exe,
        join(base, "scripts", "source-manager.mjs"),
        join(resources, "app.asar"),
        join(resources, "server", "server.js"),
        join(resources, "runtime", win ? "node.exe" : "node"),
      ]) {
        identity(path, true);
        requireSafe(lstatSync(path).size > 0);
      }
      requireSafe(
        fileHash(
          join(resources, "runtime", win ? "node.exe" : "node"),
        ).toString("hex") === runtime.binarySha256,
      );
      requireSafe(
        record(join(base, "package.json")).version === version &&
          record(join(base, "runtime.json")).nodeVersion === runtime.version,
      );
    }

    function checkRegistration(item) {
      for (const [path, bytes] of [
        [launcherPath, launcher(item, true)],
        [join(root, "runtime-path"), runtime.node + "\n"],
      ]) {
        identity(path, true);
        requireSafe(readFileSync(path, "utf8") === bytes);
      }
    }

    function clean() {
      // Never glob stage-* or remove an ambiguous/nonempty directory.
      if (
        present(stage) &&
        identity(stage) === j.data.stageId &&
        !readdirSync(stage).length
      )
        rmdirSync(stage);
    }

    guard();
    function directory(path, field) {
      const tmp = join(stage, field);
      if (!j.data[field]) {
        requireSafe(!present(path) && !present(current));
        if (!present(tmp)) mkdirSync(tmp, { mode: 0o700 });
        requireSafe(!readdirSync(tmp).length);
        j.save({ [field]: identity(tmp) });
      }
      if (!present(path))
        move(
          tmp,
          path,
          () => {
            guard();
            requireSafe(
              !present(path) &&
                !present(current) &&
                identity(tmp) === j.data[field] &&
                !readdirSync(tmp).length,
            );
          },
          emit,
        );
      requireSafe(identity(path) === j.data[field]);
    }
    directory(versions, "versionsId");
    function checkMove() {
      guard();
      requireSafe(
        identity(versions) === j.data.versionsId &&
          !readdirSync(versions).length &&
          !present(profile) &&
          !present(current) &&
          identity(source) === j.data.sourceId,
      );
    }
    if (present(source)) {
      checkMove();
      validate(source);
      requireSafe(fingerprint(source) === j.data.digest);
      move(source, dest, checkMove, emit);
    }
    requireSafe(
      identity(versions) === j.data.versionsId &&
        readdirSync(versions).length === 1,
    );
    validate(dest);
    requireSafe(fingerprint(dest) === j.data.digest);
    await verify();

    // Publish the binding last. Recovery only accepts exact, already written
    // transaction bytes. No existing profile or launcher is ever replaced.
    function publish(path, bytes, mode = 0o600) {
      const check = () => {
        guard();
        requireSafe(
          identity(dest) === j.data.sourceId &&
            identity(profile) === j.data.profileId &&
            !present(path) &&
            !present(current),
        );
      };
      if (present(path)) {
        identity(path, true);
        requireSafe(readFileSync(path, "utf8") === bytes);
        return;
      }
      check();
      const tmp = join(stage, "register.new");
      if (present(tmp)) {
        privateFile(tmp);
        rmSync(tmp);
      }
      writeFileSync(tmp, bytes, { flag: "wx", mode, flush: true });
      move(tmp, path, check, emit);
    }
    if (!present(current)) {
      const item = {
        version,
        profile,
        tag: "v" + version,
        folder: id,
        runtime,
        previous: null,
      };
      directory(profile, "profileId");
      policy.seal(root, item);
      const { owner, bytes } = policy.bind(proof, item, {
        profile(profileId) {
          requireSafe(
            j.data.profileId === profileId &&
              readdirSync(profile).every((n) => n === ".rc71-owner.json"),
          );
        },
      });
      publish(owner, bytes);
      publish(join(root, "runtime-path"), runtime.node + "\n");
      publish(launcherPath, launcher(item, true), 0o700);
      checkRegistration(item);
      requireSafe(
        readdirSync(profile).length === 1 &&
          readFileSync(owner, "utf8") === bytes,
      );
      publish(current, JSON.stringify(item));
    }
    const item = policy.verify(root, profile);
    requireSafe(JSON.stringify(item.runtime) === JSON.stringify(runtime));
    requireSafe(
      item.binding.id === proof.id &&
        item.folder === id &&
        identity(profile) === j.data.profileId,
    );
    checkRegistration(item);
    j.save({ phase: "done", receipt: fileHash(current).toString("hex") });
    clean();
    emit("completed", `Activated SIAAS Personal ${policy.version} (${policy.slot(root)})`);
    await launch(item);
  } finally {
    db.close();
  }
}

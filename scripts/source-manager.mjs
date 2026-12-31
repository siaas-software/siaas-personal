// Source distribution manager. Renderer access remains behind the native update confirmation.
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  rmdirSync,
} from "node:fs";
import { join, basename } from "node:path";
import {
  releaseTargets,
  resolveManifest,
  validateManifest,
  compareVersions,
} from "./lib/distribution.mjs";
import { provisionRuntime, verifyRuntime } from "./lib/managed-runtime.mjs";
import { createSourceState } from "./lib/source-state.mjs";
import { createSourceDesktop, executable } from "./lib/source-desktop.mjs";
import { buildSource } from "./lib/source-build.mjs";
import policy from "./lib/rc71.cjs";
let proof, lockId;
const action = process.argv[2];
// Explicit CLI-managed entry point; legacy install/update still launch the app.
const cliInstallOnly = action === "install-cli" || action === "update-cli";
const cliManaged = cliInstallOnly || action === "uninstall-cli";
const state = createSourceState();
const {
  root,
  versions,
  current,
  lock,
  managerFile,
  installed,
  folder,
  atomicWrite,
  snapshot,
  cleanup,
} = state;
const { launcherFile, launcher, launch } = createSourceDesktop(state);
const emit = (phase, message) =>
  console.log("SIAAS_PROGRESS " + JSON.stringify({ phase, message }));
const newer = (a, b) => compareVersions(a, b) > 0;
async function install() {
  emit(
    "checking",
    proof ? `Checking SIAAS Personal ${policy.version} (${policy.slot(root)}). Ensure at least 10 GB free disk space.` : "Checking the public stable release. Ensure at least 10 GB free disk space.",
  );
  const args = process.argv;
  const manifestFile = args.includes("--manifest")
    ? args[args.indexOf("--manifest") + 1]
    : null;
  const prepared = args.includes("--prepared")
    ? args[args.indexOf("--prepared") + 1]
    : null;
  const manifest = validateManifest(
    manifestFile
      ? JSON.parse(readFileSync(manifestFile, "utf8"))
      : await resolveManifest(process.platform, process.arch),
  );
  if ((manifest.version === policy.version) !== Boolean(proof)) policy.reject();
  if (proof) policy.pending(proof);
  const old = installed();
  if (cliInstallOnly && old && old.cliManaged !== 1)
    throw Error("Unmanaged installation; adoption refused.");
  if (
    cliInstallOnly &&
    old &&
    old.version.includes("-rc.") !== manifest.version.includes("-rc.")
  )
    throw Error("Channel switch refused.");
  if (old && newer(old.version, manifest.version))
    throw Error(
      "The public release is older than the installed version. Use rollback explicitly; automatic downgrade is refused.",
    );
  if (old?.runtime && !newer(manifest.version, old.version)) {
    await verifyRuntime(old.runtime, old.runtime?.version);
    launcher(old);
    console.log("Already installed: " + old.version);
    return;
  }
  emit("runtime", "Verifying the application-managed Node.js runtime");
  if (proof && cliInstallOnly)
    policy.runtime(root, {
      runtime: policy.record(
        join(root, "runtimes", `node-v${policy.runtimeVersion}-linux-x64`, "runtime.json"),
      ),
    });
  const runtime = await provisionRuntime(
    root,
    manifest.runtime,
    proof && !cliInstallOnly ? prepared : null,
  );
  const guard = () => {
    if (!proof) return;
    if (policy.identity(lock) !== lockId) policy.reject();
    policy.pending(proof);
    policy.runtime(root, { runtime });
  };
  guard();
  const id = manifest.version + "-" + Date.now(),
    stage = join(root, "stage-" + id),
    source = join(stage, "source"),
    dest = join(versions, id);
  if (proof) mkdirSync(stage, { mode: 0o700 });
  mkdirSync(source, { recursive: !proof });
  try {
    await buildSource({
      manifest,
      prepared,
      stage,
      source,
      runtime,
      emit,
      guard,
    });
    guard();
    mkdirSync(versions, { recursive: !proof });
    renameSync(source, dest);
    const next = {
      version: manifest.version,
      ...(cliInstallOnly ? { cliManaged: 1, instanceProtocol: 1 } : {}),
      ...(cliInstallOnly || old?.profile || manifest.version.includes("-rc.")
        ? { profile: old?.profile || join(root, "profile") }
        : {}),
      tag: "v" + manifest.version,
      folder: id,
      runtime,
      previous: snapshot(old),
    };
    if (proof) {
      if (policy.identity(lock) !== lockId) policy.reject();
      await verifyRuntime(runtime, policy.runtimeVersion);
      if (policy.identity(lock) !== lockId) policy.reject();
      if (cliInstallOnly)
        next.attempt = policy.record(join(root, "cli-owner.json")).attempt;
      policy.seal(root, next);
      policy.bind(proof, next);
      policy.verify(root, next.profile);
      launcher(next);
      emit("completed", `Activated SIAAS Personal ${policy.version} (${policy.slot(root)})`);
      if (!cliInstallOnly) await launch(next);
      else
        console.log(
          JSON.stringify({
            schemaVersion: 1,
            operation: action,
            version: manifest.version,
            launched: false,
          }),
        );
      return;
    }
    // Each release retains its own manager so rollback selects matching app, manager and runtime.
    writeFileSync(
      managerFile,
      `// Stable dispatcher: select the active release's own source manager.
import {readFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
try {
 const root=dirname(fileURLToPath(import.meta.url));
 const item=JSON.parse(readFileSync(join(root,'current.json'),'utf8'));
 if(typeof item.folder!=='string'||item.folder.includes('/')||item.folder.includes(String.fromCharCode(92))||item.folder==='..')throw Error('Invalid active installation.');
 process.env.SIAAS_INSTALL_DIR=root;
 await import(pathToFileURL(join(root,'versions',item.folder,'scripts','source-manager.mjs')).href);
} catch(error) {console.error('SIAAS: '+error.message);process.exitCode=1;}
`,
    );
    atomicWrite(next);
    try {
      launcher(next);
    } catch (error) {
      if (old) {
        atomicWrite(old);
        if (old.runtime) launcher(old);
      } else rmSync(current, { force: true });
      throw error;
    }
    cleanup(next);
    emit("completed", "Activated SIAAS Personal " + manifest.version);
    if (!cliInstallOnly) await launch(next);
    else
      console.log(
        JSON.stringify({
          schemaVersion: 1,
          operation: action,
          version: manifest.version,
          launched: false,
        }),
      );
  } finally {
    if (!proof) rmSync(stage, { recursive: true, force: true });
    else if (
      policy.identity(root) === proof.rootId &&
      policy.present(current)
    ) {
      // Only a successful activation may remove its own empty staging directory.
      try {
        rmdirSync(stage);
      } catch {
        /* Leave ambiguous contents untouched. */
      }
    }
  }
}
async function main() {
  const argv = process.argv.slice(3);
  if (action === "retire") {
    try {
      const { retire } = await import("./lib/retirement.mjs");
      const result = await retire(argv);
      console.log(JSON.stringify(result));
      if (result.phase !== "retired" && argv.length > 3) process.exitCode = 2;
      return;
    } catch {
      throw Error("Retirement unavailable. Preserve both installations. Check identity, ownership, shutdown and destination revocation before resuming.");
    }
  }
  const index = argv.indexOf("--manifest");
  const input =
    index < 0
      ? null
      : validateManifest(JSON.parse(readFileSync(argv[index + 1], "utf8")));
  if (cliManaged && (process.platform !== "linux" || process.arch !== "x64"))
    throw Error("CLI lifecycle native acceptance unavailable on this target.");
  const active = installed();
  if (
    import.meta.filename.split(/[\\\/]/).some(part => part === policy.leaf || part === policy.secondaryLeaf) &&
    !import.meta.filename.startsWith(
      join(root, "versions") + (process.platform === "win32" ? "\\" : "/"),
    ) &&
    action !== "install-cli"
  )
    policy.reject();
  // Earlier isolated installations, including interrupted roots without a
  // binding, must never enter the legacy shared-profile lifecycle.
  const isolated = ["1.1.0-rc.7.1", "1.1.0-rc.7.2", "1.1.0-rc.7.2.1", "1.1.0-rc.8", "1.1.0-rc.9", "1.1.0-rc.9.1", policy.version];
  const reserved =
    root.split(/[\\/]/).some((part) =>
      isolated.some((v) => part.toLowerCase() === ".siaas-personal-" + v)) ||
    root.split(/[\\/]/).some(part => [".siaas-personal-1.1.0-rc.9.1-secondary", policy.secondaryLeaf].includes(part.toLowerCase())) ||
    isolated.includes(active?.version) ||
    isolated.includes(input?.version) ||
    active?.binding;
  if (reserved) {
    // Includes recovery from an existing RC9.5 installation without a new manifest.
    if (["install", "install-cli", "update", "launch"].includes(action) &&
        (input?.version === policy.version || active?.version === policy.version) &&
        !releaseTargets(policy.version).includes(process.platform + "-" + process.arch))
      throw Error("This Personal release is unavailable on this platform.");
    if (["install", "install-cli", "launch"].includes(action))
      policy.requireLinuxDesktop();
    if (action === "rollback")
      throw Error(
        "RC7 rollback requires a separate verified pre-upgrade profile. The active profile was left unchanged.",
      );
    if (process.env.SIAAS_INSTALL_DIR !== root || process.env.SIAAS_DATA_DIR)
      policy.reject();
    if (action === "status" || action === "launch")
      policy.verify(root, active?.profile);
    else {
      if (
        !["install", "install-cli"].includes(action) ||
        (active && cliInstallOnly) ||
        input?.version !== policy.version ||
        input.runtime.version !== policy.runtimeVersion ||
        argv.length !== 4 ||
        argv[0] !== "--prepared" ||
        index !== 2 ||
        process.versions.node !== policy.runtimeVersion
      )
        policy.reject();
      if (!cliInstallOnly) {
        const { installDirect } = await import("./lib/direct-install.mjs");
        return installDirect(state, input, argv[1], emit);
      }
      proof = policy.claim(root, cliInstallOnly);
    }
  }
  if (cliManaged) {
    if (action === "uninstall-cli") {
      if (process.argv.length !== 3)
        throw Error("Unexpected uninstall arguments.");
      const item = installed();
      if (item && item.cliManaged !== 1)
        throw Error("Unmanaged installation; adoption refused.");
    }
  }
  if (cliInstallOnly) {
    const argv = process.argv.slice(3);
    if (
      argv.length !== 4 ||
      argv[0] !== "--prepared" ||
      argv[2] !== "--manifest" ||
      !argv[1] ||
      !argv[3]
    )
      throw Error(
        "CLI-managed installation requires explicit prepared source and manifest.",
      );
    if (action === "update-cli" && !installed())
      throw Error("No existing installation to update.");
  }
  if (!reserved) mkdirSync(root, { recursive: true });
  if (action === "status") {
    console.log(JSON.stringify(installed()));
    return;
  }
  if (action === "launch") {
    if (reserved) {
      policy.directRoot(root);
      if (argv.length) policy.reject();
    }
    await launch(installed());
    return;
  }
  if (action === "check") {
    const m = await resolveManifest(process.platform, process.arch),
      i = installed();
    console.log(
      JSON.stringify({
        installed: i?.version || null,
        latest: m.version,
        available: !i || newer(m.version, i.version),
      }),
    );
    return;
  }
  if (
    ![
      "install",
      "update",
      "install-cli",
      "update-cli",
      "uninstall-cli",
      "update-detached",
      "rollback",
      "uninstall",
    ].includes(action)
  )
    throw Error(
      "Expected install, update, check, launch, rollback, status or uninstall.",
    );
  try {
    mkdirSync(lock);
    if (proof) {
      lockId = policy.identity(lock);
      policy.pending(proof);
    }
  } catch {
    throw Error(
      "Another operation is running. Inspect " +
        lock +
        " before removing a stale lock.",
    );
  }
  try {
    if (cliManaged) {
      const { requireStopped } = await import("./lib/cli-quiescence.mjs");
      requireStopped(root, installed());
      if (action === "update-cli") {
        const { coldBackup } = await import("./lib/cli-profile.mjs");
        coldBackup(root);
      }
    }
    if (action === "rollback") {
      const i = installed();
      if (!i?.previous) throw Error("No previous version is available.");
      // RC7 cannot enforce a newer profile's linked-folder exclusions.
      // Never hand it the shared live profile through the legacy dispatcher.
      if (i.version === "1.1.0-rc.7.1" && i.previous.version === "1.1.0-rc.7")
        throw Error(
          "RC7 rollback requires a separate verified pre-upgrade profile. The active profile was left unchanged.",
        );
      executable(folder(i.previous));
      await verifyRuntime(i.previous.runtime, i.previous.runtime?.version);
      const next = { ...i.previous, previous: snapshot(i) };
      atomicWrite(next);
      try {
        launcher(next);
      } catch (error) {
        atomicWrite(i);
        throw error;
      }
      console.log(
        "Rolled back application and runtime. Data migrations are NOT reversed.",
      );
      return;
    }
    if (action === "uninstall-cli") {
      // Linux permits unlinking this running private Node image. No profile or
      // backup directory is in this explicit software-removal list.
      if (installed()) {
        rmSync(launcherFile(), { force: true });
        for (const name of ["versions", "runtimes", "build-home"])
          rmSync(join(root, name), { recursive: true, force: true });
        for (const name of [
          "source-manager.mjs",
          "runtime-path",
          "instance.json",
        ])
          rmSync(join(root, name), { force: true });
        rmSync(current, { force: true });
      }
      console.log(
        "Owned Personal software removed; profiles and backups preserved.",
      );
      return;
    }
    if (action === "uninstall") {
      // Without an active record, launcherFile would select the global stable
      // launcher even for an already-unregistered RC root. Do not infer ownership.
      if (installed()) rmSync(launcherFile(), { force: true });
      rmSync(current, { force: true });
      console.log(
        "Launcher unregistered. Application versions and all user data are preserved.",
      );
      return;
    }
    if (action === "update-detached") {
      const pid = Number(process.argv[3]);
      if (!Number.isSafeInteger(pid) || pid <= 0)
        throw Error("Invalid process ID.");
      let alive = true;
      for (let attempt = 0; attempt < 120; attempt++) {
        try {
          process.kill(pid, 0);
        } catch {
          alive = false;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (alive) throw Error("SIAAS Personal did not exit before the update.");
    }
    await install();
  } finally {
    if (!proof) rmSync(lock, { recursive: true, force: true });
    else if (
      policy.identity(root) === proof.rootId &&
      policy.identity(lock) === lockId
    )
      rmdirSync(lock);
  }
}
main().catch((error) => {
  console.error("SIAAS: " + error.message);
  process.exitCode = 1;
});

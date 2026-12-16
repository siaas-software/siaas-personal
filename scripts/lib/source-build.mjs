// Internal legacy preparation/build sequence; this is not a contained executor.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { runtimeEnv, download, sha256 } from "./managed-runtime.mjs";
import { executable } from "./source-desktop.mjs";

async function execute(resume, command, args, cwd, runtime) {
  const options = {
    cwd,
    stdio: "inherit",
    shell: false,
    windowsHide: true,
    env: runtimeEnv(runtime.node),
  };
  let r;
  if (!resume) r = spawnSync(command, args, options);
  else {
    const child = spawn(command, args, options);
    const finished = new Promise((resolve) => {
      child.once("error", (error) => resolve({ error }));
      child.once("exit", (status) => resolve({ status }));
    });
    try {
      if (child.pid) resume.child(child.pid);
    } catch (error) {
      child.kill();
      await finished;
      throw error;
    }
    r = await finished;
    resume.child(null);
  }
  if (r.error || r.status !== 0)
    throw Error(
      `Installation command failed: ${r.error?.message || r.status}. The previous installation remains available.`,
    );
}

export async function buildSource({
  manifest,
  prepared,
  stage,
  source,
  runtime,
  emit,
  guard = () => {},
  resume,
}) {
  const run = (...args) => execute(resume, ...args);
  const archive = prepared
    ? join(resolve(prepared), "source.zip")
    : join(stage, "source.zip");
  emit("downloading", "Downloading and verifying the release source");
  if (!prepared)
    await download(
      manifest.downloadUrl,
      archive,
      manifest.sha256,
      manifest.size,
    );
  const { statSync } = await import("node:fs");
  if (
    statSync(archive).size !== manifest.size ||
    (await sha256(archive)) !== manifest.sha256
  )
    throw Error("Source archive integrity verification failed.");
  if (!resume?.phase) {
    if (process.platform === "win32")
      await run(
        join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"),
        ["-xf", archive, "-C", source],
        stage,
        runtime,
      );
    else await run("unzip", ["-q", archive, "-d", source], stage, runtime);
  }
  // Authenticate the resumed source before opening even its metadata.
  if (resume?.phase === "extracted") resume.installDependencies();
  const pkg = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
  const required = JSON.parse(
    readFileSync(join(source, "runtime.json"), "utf8"),
  );
  if (
    pkg.version !== manifest.version ||
    required.nodeVersion !== runtime.version
  )
    throw Error("Release source and installation manifest disagree.");
  const npm = async (args) => {
    guard();
    await run(
      runtime.node,
      [runtime.npm, "--prefix", source, "--global=false", ...args],
      source,
      runtime,
    );
  };
  if (!resume?.phase) {
    emit(
      "installing",
      "Installing application dependencies with the managed runtime",
    );
    guard();
    await run(
      runtime.node,
      [
        join(source, "scripts", "verified-ci.mjs"),
        runtime.npm,
        source,
        join(dirname(stage), "build-home", "verified-archives"),
        ...(resume ? ["--stage-only"] : []),
      ],
      source,
      runtime,
    );
    if (resume) {
      // Seal the locked compiler guard before the build can modify its inputs.
      await run(
        runtime.node,
        [
          "--input-type=module",
          "-e",
          'import {disableCompilerDownloads} from "./scripts/check-rc7-compiler.mjs";await disableCompilerDownloads(true)',
        ],
        source,
        runtime,
      );
      resume.stageDependencies();
      resume.installDependencies();
    }
  }
  if (!resume || resume.phase === "dependencies") {
    emit("building", "Building SIAAS Personal");
    await npm(["run", "desktop:build"]);
    resume?.seal("compiled");
  }
  if (!resume || resume.phase === "compiled") {
    await npm(["run", "desktop:prepare"]);
    resume?.seal("prepared");
  }
  guard();
  await run(
    runtime.node,
    [join(source, "scripts", "package-desktop.mjs"), "--dir"],
    source,
    runtime,
  );
  executable(source);
}

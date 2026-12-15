import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { lstatSync, realpathSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const root = dirname(dirname(fileURLToPath(import.meta.url)));

export function fixedRoot(path) {
  const actual = realpathSync(path);
  assert.equal(actual, resolve(path), "Aliased build root");
  assert(!/[{}*?\[\]\r\n]/.test(actual), "Unsafe glob root");
  return actual;
}

export function assertNoImageRuntime(root) {
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (/^(?:sharp|libvips)(?:$|[-.])/i.test(entry.name)) {
      throw Error("Unexpected image runtime: " + join(entry.parentPath, entry.name));
    }
  }
}

export function checkBuildRoot() {
  assert.equal(fixedRoot(process.cwd()), root, "Unexpected build directory");
  for (const name of ["node_modules", ".next", ".desktop", "dist", "public"]) {
    const path = join(root, name);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat) {
      assert(stat.isDirectory(), "Linked or invalid build directory: " + name);
      fixedRoot(path);
    }
  }
}

// The outer Next build uses hashed links for the five serverExternalPackages
// in next.config.ts. Accept only the matching local package itself. The traced
// standalone tree and the packaged application must be self-contained.
export function checkOutput(path) {
  const base = fixedRoot(path);
  for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      const file = realpathSync(join(entry.parentPath, entry.name));
      if (base === join(root, ".next") && entry.parentPath === join(base, "node_modules")) {
        const match = /^(exceljs|mammoth|papaparse|unpdf|yauzl)-[a-f0-9]{16}$/.exec(entry.name);
        if (match && file === join(root, "node_modules", match[1])) continue;
      }
      assert(file.startsWith(base + sep), "Escaping build output: " + relative(base, file));
    } else assert(entry.isFile() || entry.isDirectory(), "Special build output");
  }
}

// Fixed script, positional argv only. A 1 KiB soft limit must be refused by
// Mach for the already-running shell. A successful no-op is not a guard.
const darwinLimits = [
  "set -eu",
  "ulimit -S -H -t 300",
  "ulimit -S -H -v 4194304",
  'test "$(ulimit -St)" = 300 && test "$(ulimit -Ht)" = 300 || exit 78',
  'test "$(ulimit -Sv)" = 4194304 && test "$(ulimit -Hv)" = 4194304 || exit 78',
  'if (ulimit -Sv 1) 2>/dev/null; then echo "Unverified address-space limit" >&2; exit 78; fi',
  'exec "$@"',
].join("\n");

// Export the pure plan for cross-host tests. Execution always selects the real OS.
export function launchPlan(platform, install, args, env, timeout) {
  const node = process.execPath;
  if (platform === "win32") {
    const system = Object.entries(env).find(([key]) => key.toLowerCase() === "systemroot")?.[1];
    assert(system && /^[A-Za-z]:\\[^\\]/.test(system), "Missing Windows system root");
    const file = join(root, "scripts", "build-job.ps1");
    for (const helper of [file, join(root, "scripts", "build-job.cs")]) {
      assert(lstatSync(helper).isFile() && fixedRoot(helper) === helper, "Invalid Windows supervisor");
    }
    const spec = JSON.stringify({ node, args, install, timeout, parent: process.pid });
    const clean = Object.fromEntries(Object.entries(env).filter(([k]) =>
      !/^SIAAS_BUILD_JOB$/i.test(k)));
    return {
      file: join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", file],
      env: { ...clean, SIAAS_BUILD_JOB: spec },
    };
  }
  assert(["linux", "darwin"].includes(platform), "Unsupported build host");
  if (!install) return { file: node, args, env };
  if (platform === "linux") {
    return {
      file: "/usr/bin/prlimit",
      args: ["--as=4294967296:4294967296", "--cpu=300:300", "--", node, ...args],
      env,
    };
  }
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) =>
    !/^(?:BASH_ENV|ENV|SHELLOPTS|BASHOPTS|BASH_FUNC_.*|DYLD_.*)$/.test(k)));
  return {
    file: "/bin/bash",
    args: ["--noprofile", "--norc", "-p", "-c", darwinLimits, "siaas-install", node, ...args],
    env: clean,
  };
}

async function supervise(args, env, cwd, timeout, install) {
  const windows = process.platform === "win32";
  const plan = launchPlan(process.platform, install, args, env, timeout);
  const child = spawn(plan.file, plan.args, {
    cwd, env: plan.env, stdio: "inherit", detached: !windows, windowsHide: true,
  });
  let stopped = false;
  function stop() {
    if (stopped || !child.pid) return;
    stopped = true;
    // The Windows supervisor exclusively owns the kill-on-close job handle.
    if (windows) child.kill("SIGKILL");
    else {
      try { process.kill(-child.pid, "SIGKILL"); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    }
  }
  const timer = setTimeout(stop, timeout);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const code = await new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("exit", ok);
    });
    if (!windows && !stopped && code === 0) {
      // A successful group leader must not leave ordinary workers running.
      try { process.kill(-child.pid, 0); stop(); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    }
    if (stopped || code !== 0) {
      if (!windows) stop();
      throw Error((install ? "Isolated npm installation" : "Build") + " failed or terminated: " + code);
    }
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

export function runBuild(args, env, timeout = 1200000) {
  return supervise(args, env, root, timeout, false);
}

export function runInstaller(args, env, stage) {
  return supervise(args, env, fixedRoot(stage), 900000, true);
}

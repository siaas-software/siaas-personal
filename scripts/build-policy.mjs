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

// Use an OS process group for short-lived build commands. Cancellation of a
// glob iterator is neither required nor sufficient to terminate a failed job.
export async function runBuild(args, env, timeout = 1200000) {
  const windows = process.platform === "win32";
  const child = spawn(process.execPath, args, {
    cwd: root, env, stdio: "inherit", detached: !windows, windowsHide: true,
  });
  let stopped = false;
  function stop() {
    if (stopped || !child.pid) return;
    stopped = true;
    if (windows) {
      const killer = spawn(join(process.env.SystemRoot, "System32", "taskkill.exe"),
        ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
      killer.on("error", () => child.kill());
      killer.on("exit", code => { if (code) child.kill(); });
    } else {
      try { process.kill(-child.pid, "SIGKILL"); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    }
  }
  const timer = setTimeout(stop, timeout);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const code = await new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("exit", ok);
    });
    if (stopped || code !== 0) {
      if (!windows) stop();
      throw Error("Build failed or terminated: " + code);
    }
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

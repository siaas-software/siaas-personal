// Offline fixture entry point. Production executeMedia continues to deny generate-video.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claimMediaStaging, guardedWorker, workerArgs } from "../../src/lib/local/media/worker.ts";
import { runNativeOperation } from "../../src/lib/local/native-permissions.ts";
import { settings } from "../../src/lib/local/media/service.ts";
import { verifyVideo } from "../verify-rc7-video.mjs";
import profile from "./profile.json" with { type: "json" };

const confiner = fileURLToPath(new URL("./process.py", import.meta.url));

// Only the freshly linked test driver accepts these verbs. In particular the
// video backend's private launch switch is never forwarded by this runner.
const fixtureModes = new Set(["frames", "count", "foreign-output", "size", "file-quota", "fork",
  "memory", "wait", "log-limit", "exact", "single", "overflow", "recycle", "concurrent",
  "plan/Vulkan0", "plan/Vulkan1", "plan/CPU", "graph/Vulkan0", "graph/Vulkan1", "graph/CPU"]);

export async function runFixture(db, binary, mode, signal) {
  if (!fixtureModes.has(mode)) throw new Error("Unqualified video operation");
  if (process.platform !== "linux" || process.arch !== "x64") throw new Error("Unsupported fixture host");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90000)]);
  deadline.throwIfAborted();
  const cwd = claimMediaStaging(db);
  try {
    const child = spawn(guardedWorker,
      workerArgs("sdxsCpu", "/usr/bin/python3", ["-IS", confiner, String(process.pid), binary, mode]),
      { cwd, env: { LANG: "C" }, stdio: ["ignore", "pipe", "pipe"] });
    const closed = once(child, "close");
    const kill = () => child.kill("SIGKILL");
    let received = 0;
    const count = chunk => {
      received += chunk.length;
      if (received > 65536) kill();
    };
    child.stdout.on("data", count);
    child.stderr.on("data", count);
    deadline.addEventListener("abort", kill, { once: true });
    if (deadline.aborted) kill();
    try {
      const [code] = await closed;
      deadline.throwIfAborted();
      if (received > 65536) throw new Error("Worker output limit");
      if (code !== 0) throw Object.assign(new Error("Fixture process failed"), { code });
    } finally { deadline.removeEventListener("abort", kill); }
    if (mode === "frames") return await verifyVideo(join(cwd, "result.avi"), deadline);
  } finally { await rm(cwd, { force: true, recursive: true }); }
}

export function approvedFixture(db, assistant, trace, binary, signal) {
  const revision = settings(db).revision;
  const allowed = () => {
    const current = settings(db);
    const rules = db.get("projects", trace.projectId)?.permissions?.rules ?? [];
    return current.enabled && current.generation && current.threads === 1 && current.revision === revision &&
      rules.some(rule => rule.capability === "media.generate" && rule.decision === "ask");
  };
  return runNativeOperation(db, assistant, trace, signal, "media_generate", { ...profile, fixture: true, revision },
    async (revalidate, operationSignal) => {
      revalidate();
      const receipt = await runFixture(db, binary, "frames", operationSignal);
      revalidate();
      return receipt;
    }, undefined, allowed);
}

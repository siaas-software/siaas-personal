import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { guardedWorker, workerArgs } from "../src/lib/local/media/worker.ts";

// Verify the OS parent-death guard after exec, independently of JS timeout cleanup.
export async function checkMediaWorkerExit() {
  const code =
    'const {spawn}=require("node:child_process");const child=spawn(process.argv[1],process.argv.slice(2),{stdio:"ignore"});process.send(child.pid);';
  const parent = spawn(
    process.execPath,
    ["-e", code, guardedWorker, ...workerArgs("ffmpeg", "/usr/bin/sleep", ["20"])],
    { stdio: ["ignore", "ignore", "ignore", "ipc"] },
  );
  const controller = AbortSignal.timeout(5000);
  try {
    const [pid] = await once(parent, "message", { signal: controller });
    assert(Number.isSafeInteger(pid) && pid > 1);
    const stat = () =>
      readFile("/proc/" + pid + "/stat", "utf8").catch((e) => {
        if (e.code === "ENOENT" || e.code === "ESRCH") return "";
        throw e;
      });
    while (!(await stat()).includes("(sleep)"))
      await delay(10, undefined, { signal: controller });
    const closed = once(parent, "exit", { signal: controller });
    parent.kill("SIGKILL");
    await closed;
    for (;;) {
      const status = await stat();
      if (!status || status.includes("(sleep) Z ")) break;
      await delay(10, undefined, { signal: controller });
    }
    console.log(
      "PASS Linux worker exited when its controlling process was killed.",
    );
  } finally {
    if (parent.exitCode === null && parent.signalCode === null)
      parent.kill("SIGKILL");
  }
}

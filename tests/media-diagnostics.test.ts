import test from "node:test";
import assert from "node:assert/strict";
import { classifyWorker, mediaPhase } from "../src/lib/media-diagnostics";

test("worker diagnostics retain bounded status without including backend text", () => {
  for (const [status, line, expected] of [
    [124, "private local path", "media-timeout"],
    [1, "private prompt\nSIAAS worker: backend failed", "media-backend"],
    [1, "SIAAS worker: invalid PNG dimensions", "media-decode"],
    [1, "SIAAS worker: unexpected Vulkan adapter or API revision", "media-admission"],
    [1, "SIAAS worker: job membership unavailable", "media-containment"],
    [1, "SIAAS worker: private local path", "media-worker"],
  ] as const) {
    const failure = classifyWorker(status, line);
    assert.equal(failure.reason, expected);
    assert.equal(failure.workerExit, status);
    assert.equal(failure.message, expected);
  }
});

test("phase diagnostics discard private filesystem errors", async () => {
  await assert.rejects(mediaPhase("media-model-copy", async () => { throw new Error("secret path"); }), {message:"media-model-copy"});
});

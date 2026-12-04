import test from "node:test";
import assert from "node:assert/strict";
import { classifyWorker, mediaPhase, MediaFailure } from "../src/lib/media-diagnostics";

test("worker diagnostics retain bounded status without including backend text", () => {
  for (const [status, line, expected] of [
    [124, "private local path", "media-timeout"],
    [14, "private prompt\nSIAAS worker: backend exit 73", "media-backend"],
    [17, "SIAAS worker: invalid PNG dimensions", "media-decode"],
    [11, "SIAAS worker: unexpected Vulkan adapter or API revision", "media-admission"],
    [12, "SIAAS worker: job membership unavailable", "media-containment"],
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

test("backend status requires matching worker exit and a bounded uint32 receipt", () => {
  assert.equal(classifyWorker(14, "SIAAS worker: backend exit 3221225477").backendExit, 3221225477);
  for (const [status,line] of [[1,"73"],[14,"4294967296"],[14,"private"],[14,"0"]] as const)
    assert.equal(classifyWorker(status, "SIAAS worker: backend exit " + line).backendExit, undefined);
});

test('revocation preserves an available numeric backend receipt through phase classification',async()=>{
 const controller=new AbortController();controller.abort(new MediaFailure('media-revoked'));
 await assert.rejects(mediaPhase('media-launch',async()=>{throw new MediaFailure('media-backend',14,3221225477);},controller.signal),(e:any)=>e.reason==='media-revoked'&&e.workerExit===14&&e.backendExit===3221225477);
});

test("Vulkan admission exit codes survive trace classification without stderr", () => {
  for (let code = 30; code <= 41; code++) {
    const failure = classifyWorker(code, "private driver path");
    assert.equal(failure.reason, "media-admission");
    assert.equal(failure.workerExit, code);
  }
  assert.equal(classifyWorker(42, "VK_PROFILE_UNQUALIFIED").reason, "media-worker");
});

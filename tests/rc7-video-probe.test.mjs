import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyVideo } from "../scripts/verify-rc7-video.mjs";

test("proposed video output gate decodes five changing frames and rejects substitutes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rc7-video-"));
  try {
    for (const [name, source, frames, expected] of [
      ["valid", "testsrc2=s=256x256:r=4", 5, null],
      ["repeated", "smptebars=s=256x256:r=4", 5, /identical frames/],
      ["short", "testsrc2=s=256x256:r=4", 4, /five decoded frames/],
      ["long", "testsrc2=s=256x256:r=4", 6, /five decoded frames/],
      ["uniform", "color=black:s=256x256:r=4", 5, /uniform frame/],
      ["wrong-rate", "testsrc2=s=256x256:r=8", 5, /4 fps/],
    ]) {
      const path = join(dir, name + ".avi");
      execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", source,
        "-frames:v", String(frames), "-c:v", "ffv1", "-threads", "1", path], {timeout: 10000});
      if (expected) await assert.rejects(verifyVideo(path), expected);
      else assert.equal((await verifyVideo(path)).frames, 5);
    }
  } finally { await rm(dir, {recursive:true, force:true}); }
});

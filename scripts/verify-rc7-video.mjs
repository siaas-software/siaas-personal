// Offline acceptance of the proposed Wan probe. Model provenance and GPU
// placement come from the approved operation and worker, outside this decoder.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { promisify } from "node:util";

const exec = promisify(execFile);

export async function verifyVideo(path, signal) {
  const maxBytes = 4 * 1024 * 1024;
  const file = await open(path, "r");
  let bytes;
  try {
    const stat = await file.stat();
    assert(stat.isFile() && stat.size > 0 && stat.size <= maxBytes, "invalid AVI size");
    bytes = Buffer.alloc(stat.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      assert(bytesRead > 0, "short AVI");
      offset += bytesRead;
    }
  } finally { await file.close(); }

  const size = 256 * 256 * 3;
  async function decode(binary, args) {
    signal?.throwIfAborted();
    const result = exec(binary, args, { timeout: 10000, maxBuffer: 6 * size,
      windowsHide: true, encoding: "buffer", signal, killSignal: "SIGKILL" });
    result.child.stdin.on("error", () => {}); // Decoder may exit before reading the entire snapshot.
    result.child.stdin.end(bytes);
    return (await result).stdout;
  }
  const input = ["-v", "error", "-protocol_whitelist", "pipe", "-f", "avi", "-i", "pipe:0"];
  const { streams } = JSON.parse(await decode("ffprobe", [...input, "-show_streams", "-of", "json"]));
  assert.equal(streams.length, 1, "expected one stream");
  const [s] = streams;
  assert(s.codec_type === "video" && s.width === 256 && s.height === 256, "unexpected stream");
  const [num, den] = s.avg_frame_rate.split("/").map(Number);
  assert(den > 0 && num === 4 * den, "expected 4 fps");
  const raw = await decode("ffmpeg", ["-xerror", ...input, "-map", "0:v:0", "-frames:v", "6",
    "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-threads", "1", "-f", "rawvideo", "pipe:1"]);
  assert.equal(raw.length, 5 * size, "expected five decoded frames");
  const hashes = [];
  for (let offset = 0; offset < raw.length; offset += size) {
    const frame = raw.subarray(offset, offset + size);
    assert(frame.some((v, i) => v !== frame[i % 3]), "uniform frame");
    hashes.push(createHash("sha256").update(frame).digest("hex"));
  }
  assert(new Set(hashes).size > 1, "identical frames");
  return { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), frames: 5, fps: 4, width: 256, height: 256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, "supply one local AVI");
  console.log(JSON.stringify(await verifyVideo(process.argv[2])));
}

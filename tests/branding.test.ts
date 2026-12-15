import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
function pngSize(data: Buffer) {
  assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(data.toString("ascii", 12, 16), "IHDR");
  assert.equal(data[25], 6, "Expected RGBA");
  assert.equal(data.readUInt32BE(16), data.readUInt32BE(20));
  return data.readUInt32BE(16);
}
const source = readFileSync(new URL("../src/app/icon.svg", import.meta.url));
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const artifact = (name: string) =>
  readFileSync(new URL("../build/" + name, import.meta.url));
test("desktop icon provenance binds every platform artifact to the original hand-and-stars SVG", () => {
  const provenance = JSON.parse(artifact("icon-provenance.json").toString());
  assert.equal(provenance.sourceSha256, digest(source));
  assert.equal(provenance.source, "src/app/icon.svg");
  assert.deepEqual(Object.keys(provenance.icons).sort(), ["icon.icns", "icon.ico", "icon.png"]);
  for (const [name, metadata] of Object.entries(provenance.icons) as [
    string,
    { sha256: string; bytes: number },
  ][]) {
    const bytes = artifact(name);
    assert.equal(digest(bytes), metadata.sha256);
    assert.equal(bytes.length, metadata.bytes);
  }
});
test("Windows ICO contains seven correctly sized RGBA images", () => {
  const ico = artifact("icon.ico");
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 7);
  for (let i = 0; i < 7; i++) {
    const at = 6 + i * 16,
      size = ico[at] || 256,
      length = ico.readUInt32LE(at + 8),
      offset = ico.readUInt32LE(at + 12);
    assert(offset >= 118 && offset + length <= ico.length);
    assert.equal(size, [16, 24, 32, 48, 64, 128, 256][i]);
    assert.equal(ico[at + 1] || 256, size);
    assert.equal(pngSize(ico.subarray(offset, offset + length)), size);
  }
});
test("macOS ICNS and Linux PNG contain full-size valid raster images", () => {
  assert.equal(pngSize(artifact("icon.png")), 1024);
  const icns = artifact("icon.icns");
  assert.equal(icns.subarray(0, 4).toString(), "icns");
  assert.equal(icns.readUInt32BE(4), icns.length);
  let offset = 8;
  const sizes = [];
  while (offset < icns.length) {
    const length = icns.readUInt32BE(offset + 4);
    assert(length > 8 && offset + length <= icns.length);
    sizes.push(pngSize(icns.subarray(offset + 8, offset + length)));
    offset += length;
  }
  assert.deepEqual(sizes, [16, 32, 64, 128, 256, 512, 1024]);
});

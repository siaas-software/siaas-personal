import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";

// A narrow admission check for authenticated npm inputs, never an extractor.
// Reject metadata that could change the next header's meaning. Charge the
// complete padded stream again for every installation of the same archive.
const MiB = 1024 * 1024;
const zero = Buffer.alloc(512);
const field = (bytes) => bytes.toString("utf8").replace(/\0+$/, "");

export function measureArchive(bytes, limit = 256 * MiB) {
  const tar = gunzipSync(bytes, { maxOutputLength: limit });
  let entries = 0,
    depth = 0,
    offset = 0;
  assert(tar.length % 512 === 0, "Partial tar block");
  while (offset < tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.equals(zero)) break;
    assert(++entries <= 60000, "Archive entry limit");
    const directory = header[156] === 53;
    assert(
      directory || header[156] === 48 || header[156] === 0,
      "Unsupported tar entry",
    );
    assert(!header.subarray(157, 257).some(Boolean), "Unexpected tar link");
    // Old npm headers reserve the last 24 bytes for atime and ctime.
    const prefix = field(header.subarray(345, header[475] ? 500 : 475));
    const name = (prefix ? prefix + "/" : "") + field(header.subarray(0, 100));
    const parts = name.replace(/\/$/, "").split("/");
    assert(
      !/[\\:\0\r\n]/.test(name) && parts.every((p) => p && p !== ".."),
      "Unsafe tar path",
    );
    depth = Math.max(depth, parts.length);
    assert(depth <= 24, "Archive depth limit");
    const size = field(header.subarray(124, 136)).trim();
    assert(/^[0-7]+$/.test(size), "Unsupported tar size");
    const length = parseInt(size, 8);
    assert(!directory || length === 0, "Nonempty tar directory");
    offset += 512 + Math.ceil(length / 512) * 512;
  }
  assert(
    entries &&
      offset + 1024 <= tar.length &&
      !tar.subarray(offset).some(Boolean),
    "Truncated or trailing tar data",
  );
  return { expanded: tar.length, entries, depth };
}

export function budgetInputs(inputs, packages) {
  const counts = new Map();
  for (const pkg of Object.values(packages)) {
    if (inputs.has(pkg.resolved))
      counts.set(pkg.resolved, (counts.get(pkg.resolved) || 0) + 1);
  }
  let expanded = 0,
    entries = 0,
    depth = 0;
  for (const [url, input] of inputs) {
    const m = measureArchive(input.bytes);
    input.remaining = counts.get(url);
    expanded += m.expanded * input.remaining;
    entries += m.entries * input.remaining;
    depth = Math.max(depth, m.depth);
    assert(
      expanded <= 1536 * MiB && entries <= 150000,
      "Installation expansion budget",
    );
  }
  return { expanded, entries, depth };
}

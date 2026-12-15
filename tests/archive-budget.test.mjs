import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { measureArchive, budgetInputs } from "../scripts/archive-budget.mjs";

function fixture(path = "package/index.js", type = "0", count = 1) {
  const block = Buffer.alloc(512);
  block.write(path);
  block.write("00000000000", 124);
  block.write(type, 156);
  return gzipSync(
    Buffer.concat([...Array(count).fill(block), Buffer.alloc(1024)]),
  );
}

test("gzip output, path components, entries and aggregate copies are bounded", () => {
  const bytes = fixture();
  assert.deepEqual(measureArchive(bytes), {
    entries: 1,
    depth: 2,
    expanded: 1536,
  });
  assert.throws(() => measureArchive(bytes, 1024), /larger than/);
  assert.throws(
    () => measureArchive(fixture("p/".repeat(25) + "f")),
    /depth limit/,
  );
  assert.throws(
    () => measureArchive(fixture("package/f", "0", 60001)),
    /entry limit/,
  );
  const archives = new Map([["a", { bytes: fixture("package/f", "0", 1000) }]]);
  assert.throws(
    () => budgetInputs(archives, Array(151).fill({ resolved: "a" })),
    /expansion budget/,
  );
});

test("extended records, links and traversal never reach npm", () => {
  for (const type of ["x", "g", "L", "K", "1", "2"])
    assert.throws(
      () => measureArchive(fixture("package/f", type)),
      /Unsupported tar entry/,
    );
  for (const name of ["package/../f", "/abs", "package/a\\b", "package/a\nb"])
    assert.throws(() => measureArchive(fixture(name)), /Unsafe tar path/);
});

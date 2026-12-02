const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  realpath,
} = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { zstdCompressSync } = require("node:zlib");
const helper = require(
  process.env.SIAAS_TEST_INSTALL_HELPER
    ? resolve(process.env.SIAAS_TEST_INSTALL_HELPER)
    : "../desktop/install-ollama.cjs",
);
function entry(name, body = "", type = "0", link = "", size) {
  const b = Buffer.from(body),
    h = Buffer.alloc(512);
  h.write(name, 0, 100);
  h.write("0000755\0", 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write((size ?? b.length).toString(8).padStart(11, "0") + "\0", 124);
  h.write("00000000000\0", 136);
  h.fill(32, 148, 156);
  h.write(type, 156);
  h.write(link, 157, 100);
  h.write("ustar\0", 257);
  h.write("00", 263);
  h.write(
    [...h]
      .reduce((a, v) => a + v, 0)
      .toString(8)
      .padStart(6, "0") + "\0 ",
    148,
  );
  return Buffer.concat([h, b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
}
async function fixture(t, parts) {
  const root = await mkdtemp(join(tmpdir(), "siaas-tar-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dest = join(root, "out");
  await mkdir(dest);
  const archive = join(root, "archive.zst");
  await writeFile(
    archive,
    zstdCompressSync(Buffer.concat([...parts, Buffer.alloc(1024)])),
  );
  return { root, dest, archive };
}
test("tar 8 known-good zstd archive, relative symlink and hard link preserve content", async (t) => {
  const f = await fixture(t, [
    entry("bin/", "", "5"),
    entry("bin/ollama", "fixture"),
    ...(process.platform === "win32"
      ? []
      : [entry("bin/alias", "", "2", "ollama")]),
    entry("bin/copy", "", "1", "bin/ollama"),
  ]);
  await helper.extractArchive(f.archive, f.dest, "fixture.tar.zst");
  assert.equal(await readFile(join(f.dest, "bin/ollama"), "utf8"), "fixture");
  assert.equal(await readFile(join(f.dest, "bin/copy"), "utf8"), "fixture");
  if (process.platform !== "win32")
    assert.equal(
      await realpath(join(f.dest, "bin/alias")),
      join(f.dest, "bin/ollama"),
    );
});
for (const [name, parts] of [
  ["traversal", [entry("../outside", "bad")]],
  ["absolute", [entry("/outside", "bad")]],
  ["backslash", [entry("x\\..\\outside", "bad")]],
  ["symlink", [entry("link", "", "2", "../outside")]],
  ["hardlink", [entry("link", "", "1", "../outside")]],
  [
    "nested symlink",
    [entry("s1", "", "2", "."), entry("s2", "", "2", "s1/../outside")],
  ],
  ["directory-dot symlink", [entry("s/.", "", "2", "../outside")]],
  ["oversized declared body", [entry("large", "", "0", "", 1024 * 1024)]],
])
  test("reject " + name, { timeout: 3000 }, async (t) => {
    const f = await fixture(t, parts);
    await assert.rejects(
      helper.extractArchive(f.archive, f.dest, "fixture.tar.zst", {
        bytes: 32768,
      }),
    );
    await assert.rejects(readFile(join(f.root, "outside")), { code: "ENOENT" });
  });
test(
  "bounded decompression and entry-count exhaustion reject promptly",
  { timeout: 3000 },
  async (t) => {
    const f = await fixture(t, [entry("big", "x".repeat(65536))]);
    await assert.rejects(
      helper.extractArchive(f.archive, f.dest, "x.tar.zst", { bytes: 4096 }),
    );
    const g = await fixture(t, [entry("a"), entry("b"), entry("c")]);
    await assert.rejects(
      helper.extractArchive(g.archive, g.dest, "x.tar.zst", { entries: 2 }),
    );
  },
);
test(
  "corrupt/truncated headers and compressed input are rejected",
  { timeout: 3000 },
  async (t) => {
    const bad = entry("bad", "value");
    bad[0] ^= 1;
    const f = await fixture(t, [bad]);
    await assert.rejects(helper.extractArchive(f.archive, f.dest, "x.tar.zst"));
    await writeFile(f.archive, Buffer.from([0x28, 0xb5, 0x2f, 0xfd]));
    await assert.rejects(helper.extractArchive(f.archive, f.dest, "x.tar.zst"));
  },
);

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join, dirname } = require("node:path");
const { tmpdir } = require("node:os");
const { verifyPackage } = require("../scripts/lib/rc71-packaged.cjs");

test("RC7.2.1 packaged service requires its own distribution and private Node", () => {
  const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "rc71-pair-")));
  const item = { folder: "1.1.0-rc.7.2.1-100" };
  function make(name) {
    const root = join(base, name, ".siaas-personal-1.1.0-rc.7.2.1");
    const dir = join(root, "versions", item.folder, "dist", "unpacked");
    const resources =
      process.platform === "darwin"
        ? join(dir, "SIAAS Personal RC7.2.1.app", "Contents", "Resources")
        : join(dir, "resources");
    const entry = join(resources, "server", "server.js");
    const node = join(
      resources,
      "runtime",
      process.platform === "win32" ? "node.exe" : "node",
    );
    for (const path of [entry, node]) {
      fs.mkdirSync(dirname(path), { recursive: true });
      fs.writeFileSync(path, "fixture", { mode: 0o600 });
    }
    return { root, entry, node };
  }
  try {
    const a = make("a"),
      b = make("b");
    for (const [own, other] of [
      [a, b],
      [b, a],
    ]) {
      verifyPackage(own.root, item, own.entry, own.node);
      for (const [entry, runtime] of [
        [other.entry, other.node],
        [own.entry, other.node],
        [other.entry, own.node],
        [own.entry, process.execPath],
        [own.entry.replace("server.js", "server-bound.js"), own.node],
      ])
        assert.throws(() => verifyPackage(own.root, item, entry, runtime));
      assert.throws(() =>
        verifyPackage(
          own.root,
          { folder: item.folder + "1" },
          own.entry,
          own.node,
        ),
      );
    }
    if (process.platform !== "win32") {
      fs.unlinkSync(a.node);
      fs.symlinkSync(b.node, a.node);
      assert.throws(() => verifyPackage(a.root, item, a.entry, a.node));
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

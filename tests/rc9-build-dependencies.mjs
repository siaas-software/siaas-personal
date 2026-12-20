// Exercise the actual Electron rebuild worker with disposable Node headers.
// No registry access or native compilation.
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { create } from "tar";
import assert from "node:assert/strict";
const worker = resolve(
  "node_modules/@electron/rebuild/lib/module-type/node-gyp/worker.js",
);
const require = createRequire(import.meta.url);
const tools = createRequire(createRequire(worker).resolve("node-gyp"));
assert.equal(tools("node-gyp/package.json").version, "13.2.0");
assert.equal(tools.resolve("tar"), require.resolve("tar"));
const tmp = mkdtempSync(join(tmpdir(), "rc9-rebuild-")),
  version = "24.24.0",
  tarball = "node-v" + version + "-headers.tar.gz",
  file = join(tmp, tarball);
let invalid = false;
const server = createServer((req, res) => {
  if (req.url === "/v" + version + "/" + tarball) res.end(readFileSync(file));
  else if (req.url === "/v" + version + "/SHASUMS256.txt") {
    const digest = createHash("sha256")
      .update(readFileSync(file))
      .digest("hex");
    res.end((invalid ? "0".repeat(64) : digest) + "  " + tarball + "\n");
  } else res.writeHead(404).end();
});
try {
  mkdirSync(join(tmp, "headers"));
  for (const name of ["node.h", "ignored.txt"])
    writeFileSync(join(tmp, "headers", name), "fixture");
  await create({ file, cwd: tmp, gzip: true }, ["headers"]);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  for (const phase of ["file", "stream", "wrong-checksum"]) {
    invalid = phase === "wrong-checksum";
    const devDir = join(tmp, phase);
    const child = fork(worker, [], {
      cwd: tmp,
      env: { HOME: tmp, PATH: process.env.PATH },
      silent: true,
      timeout: 20000,
    });
    let error = "";
    child.stderr.on("data", (b) => {
      error += b;
    });
    const exit = once(child, "exit");
    child.send({
      nodeGypArgs: [
        "node",
        "node-gyp",
        "install",
        version,
        "--dist-url=http://127.0.0.1:" + server.address().port,
        ...(phase === "file" ? ["--tarball=" + file] : []),
      ],
      devDir,
      extraNodeGypArgs: [],
    });
    const [code] = await exit;
    assert.equal(code, invalid ? 1 : 0, error.replaceAll(tmp, "<temp>"));
    if (invalid) {
      assert.match(error, /checksum/);
      assert(!existsSync(join(devDir, version, "node.h")));
    } else
      assert.equal(
        readFileSync(join(devDir, version, "node.h"), "utf8"),
        "fixture",
      );
    assert(!existsSync(join(devDir, version, "ignored.txt")));
    console.log(
      "PASS @electron/rebuild worker, node-gyp 13.2.0, shared tar",
      phase,
    );
  }
} finally {
  server.close();
  rmSync(tmp, { force: true, recursive: true });
}

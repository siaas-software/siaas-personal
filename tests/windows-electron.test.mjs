import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  linkSync,
  existsSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  lockedFileOperation,
  verifyTree,
  prepareElectron,
  electronConfig,
} from "../scripts/lib/windows-electron.mjs";
import {
  diagnostic,
  readDiagnostic,
} from "../scripts/lib/package-diagnostic.mjs";

function scratch(t) {
  const temp = mkdtempSync(join(tmpdir(), "rc8-package-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  return temp;
}
const fail = (code) =>
  Object.assign(new Error("sensitive path"), { code, syscall: "scandir" });

test("Windows package retries only a transient operation with fresh validation", async () => {
  const waits = [];
  let attempts = 0,
    checks = 0;
  const value = await lockedFileOperation(
    () => {
      if (++attempts < 4)
        throw fail(["EPERM", "EBUSY", "EACCES"][attempts - 1]);
      return 42;
    },
    () => checks++,
    (n) => waits.push(n),
  );
  assert.equal(value, 42);
  assert.equal(checks, 4);
  assert.deepEqual(waits, [100, 200, 400]);
});
test("persistent contention stops, retains the native error and never retries a failed guard", async () => {
  const waits = [];
  const error = fail("EPERM");
  await assert.rejects(
    lockedFileOperation(
      () => {
        throw error;
      },
      () => {},
      (ms) => waits.push(ms),
    ),
    (e) => e === error,
  );
  assert.deepEqual(waits, [100, 200, 400, 800, 1600]);
  let attempts = 0;
  await assert.rejects(
    lockedFileOperation(
      () => {
        attempts++;
        throw error;
      },
      () => {
        if (attempts) throw fail("EBUSY");
      },
      () => {},
    ),
    { code: "EBUSY" },
  );
  assert.equal(attempts, 1);
  for (const code of ["EINTEGRITY", "EIO", "ENOENT", "ENOSPC", "EXDEV"]) {
    await assert.rejects(
      lockedFileOperation(
        () => {
          throw fail(code);
        },
        () => {},
        () => assert.fail(),
      ),
      { code },
    );
  }
});
test("integrity failures refuse unexpected files, hard links and incomplete copies", async (t) => {
  const dir = scratch(t);
  const f = join(dir, "file");
  writeFileSync(f, "fixture");
  await assert.rejects(verifyTree(dir), { code: "EINTEGRITY" });
  linkSync(f, join(dir, "alias"));
  await assert.rejects(verifyTree(dir), { code: "EINTEGRITY" });
  await assert.rejects(prepareElectron(f, dir), { code: "EINTEGRITY" });
  assert(!existsSync(join(dir, "runtime.zip")));
});
test("output alias, stale destination or replaced input must stop before copy", (t) => {
  const dist = scratch(t),
    input = join(dist, "input"),
    appOutDir = join(dist, "win-unpacked");
  mkdirSync(input);
  const { beforePack } = electronConfig(dist, input, () => {});
  beforePack({ appOutDir });
  assert.throws(() => beforePack({ appOutDir: input }));
  mkdirSync(appOutDir);
  assert.throws(() => beforePack({ appOutDir }), { code: "EINTEGRITY" });
  renameSync(appOutDir, join(dist, "old"));
  renameSync(input, join(dist, "other"));
  mkdirSync(input);
  assert.throws(() => beforePack({ appOutDir }), { code: "EINTEGRITY" });
});
test("only fixed fields cross the job boundary, never arbitrary error content or linked receipts", (t) => {
  const dir = scratch(t),
    f = join(dir, "rc8-packaging-error.txt");
  const msg = diagnostic("verify-copy", fail("EPERM"));
  assert.equal(msg, "RC8_PACKAGE verify-copy EPERM scandir");
  assert.equal(
    diagnostic("secret", { code: "secret", syscall: "secret" }),
    "RC8_PACKAGE unknown UNKNOWN unknown",
  );
  writeFileSync(f, msg);
  assert.equal(readDiagnostic(dir), msg);
  for (const bad of [
    msg + "\nsecret",
    "x".repeat(129),
    "RC8_PACKAGE copy EIO secret",
  ]) {
    writeFileSync(f, bad);
    assert.equal(readDiagnostic(dir), null);
  }
  writeFileSync(f, msg);
  linkSync(f, join(dir, "alias"));
  assert.equal(readDiagnostic(dir), null);
});

// Optional local preflight with the actual Windows distribution, no Windows
// executable launched. Stop deliberately before building application files.
test(
  "pinned Electron ZIP and real Builder directory copy, then reject a one-byte change",
  {
    skip: !process.env.RC8_WINDOWS_ELECTRON_ZIP,
  },
  async (t) => {
    const { build, Platform, Arch } = await import("electron-builder");
    const dir = scratch(t),
      dist = join(dir, "dist");
    mkdirSync(dist);
    const source = await prepareElectron(
      process.env.RC8_WINDOWS_ELECTRON_ZIP,
      dir,
    );
    const phases = [];
    const options = electronConfig(dist, source, (s) => phases.push(s));
    const stop = "verified Electron copy, stop fixture";
    await assert.rejects(
      build({
        publish: "never",
        targets: Platform.WINDOWS.createTarget("dir", Arch.x64),
        config: {
          ...options,
          directories: { output: dist },
          afterExtract: async (ctx) => {
            await options.afterExtract(ctx);
            throw Error(stop);
          },
        },
      }),
      (e) => e.message === stop,
    );
    assert.deepEqual(phases, ["verify-copy", "package"]);
    const out = join(dist, "win-unpacked");
    for (const name of ["version", "resources/default_app.asar"])
      assert(!existsSync(join(out, name)));
    for (const name of [
      "electron.exe",
      "LICENSE.electron.txt",
      "LICENSES.chromium.html",
      "ffmpeg.dll",
    ])
      assert(existsSync(join(out, name)));
    const value = readFileSync(join(source, "version"));
    value[0] ^= 1;
    writeFileSync(join(source, "version"), value);
    await assert.rejects(verifyTree(source), { code: "EINTEGRITY" });
  },
);

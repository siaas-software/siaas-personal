// Explicit isolated fixture. Run with the pinned Node on the intended native host.
// No npm, Electron, network, user installation, policy override or release assets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, machine } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node:child_process";
import { runInstaller, runBuild } from "../scripts/build-policy.mjs";

const windows = process.platform === "win32";
assert(windows || process.platform === "linux");
assert(process.arch === "x64" && /^(x86_64|amd64)$/i.test(machine()));
assert.equal(process.versions.node, "24.24.0");
const env = { ...process.env };
delete env.PYTHONOPTIMIZE;
delete env.NODE_OPTIONS;
delete env.NODE_PATH;
const fixture = (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "job probe ")));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
};
const install = (dir, code) =>
  runInstaller(["--disable-wasm-trap-handler", "-e", code], env, dir);
const success = (dir) =>
  install(dir, 'require("node:fs").writeFileSync("ready", "ok")');

test("actual install supervision, failed child and clean subsequent job", async (t) => {
  const dir = fixture(t);
  await assert.rejects(
    install(dir, "process.exit(17)"),
    /failed or terminated/,
  );
  await success(dir);
  assert(existsSync(join(dir, "ready")));
});

test(
  "inherited Linux limits and bounded enforcement probes",
  { skip: windows },
  async (t) => {
    const dir = fixture(t);
    // Lower only the disposable subprocess limits. Never allocate 4 GiB or burn 300 CPU seconds.
    await install(
      dir,
      `
    const assert = require("node:assert/strict");
    const { spawnSync } = require("node:child_process");
    const python = (code) => spawnSync("/usr/bin/python3", ["-I", "-c", "import resource as r, mmap\\n" + code], { timeout: 8000 });
    const check = python("assert r.getrlimit(r.RLIMIT_AS) == (2**32, 2**32) and r.getrlimit(r.RLIMIT_CPU) == (300, 300)");
    assert.equal(check.status, 0, String(check.stderr));
    const mem = python("r.setrlimit(r.RLIMIT_AS, (2**26, 2**26))\\ntry: mmap.mmap(-1, 2**27)\\nexcept OSError as e: assert e.errno == 12\\nelse: raise AssertionError()");
    assert.equal(mem.status, 0, String(mem.stderr));
    const cpu = python("r.setrlimit(r.RLIMIT_CPU, (1, 1))\\nwhile True: pass");
    assert(!cpu.error);
    assert.equal(cpu.signal, "SIGKILL");
  `,
    );
    await success(dir);
  },
);

test(
  "Windows one-process job denies a worker",
  { skip: !windows },
  async (t) => {
    const dir = fixture(t);
    const marker = join(dir, "child");
    await success(dir);
    await assert.rejects(
      install(
        dir,
        `
    require("node:fs").writeFileSync("attempt", "1");
    const child = require("node:child_process").spawnSync(process.execPath, ["-e", 'require("node:fs").writeFileSync("child", "1")']);
    if (child.status !== 0) process.exit(71);
  `,
      ),
      /failed or terminated/,
    );
    assert(existsSync(join(dir, "attempt")));
    assert(!existsSync(marker));
    await success(dir);
  },
);

test("unfinished worker after leader exit is refused and reaped", async (t) => {
  const dir = fixture(t);
  const ready = join(dir, "started"),
    late = join(dir, "late");
  const child = `const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(ready)},"1");
    setTimeout(()=>fs.writeFileSync(${JSON.stringify(late)},"1"),1500)`;
  await assert.rejects(
    runBuild(
      [
        "-e",
        `
    // Windows libuv owns ordinary children in a separate kill-on-close job.
    // Use a detached worker only on Windows to exercise the outer SIAAS job.
    require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(child)}],{stdio:"ignore",detached:${windows}}).unref();
    setInterval(()=>{if(require("node:fs").existsSync(${JSON.stringify(ready)}))process.exit(0)},10)
  `,
      ],
      env,
      15000,
    ),
    /failed or terminated/,
  );
  assert(existsSync(ready));
  await delay(1900);
  assert(!existsSync(late));
  await success(dir);
});

test("Windows job cleans up on parent loss", { skip: !windows }, async (t) => {
  const dir = fixture(t);
  const ready = join(dir, "started"),
    late = join(dir, "late");
  const code =
    'const fs=require("node:fs");fs.writeFileSync("started","1");setTimeout(()=>fs.writeFileSync("late","1"),3000)';
  const parent = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import {runInstaller} from "./scripts/build-policy.mjs";
    await runInstaller(["-e",${JSON.stringify(code)}], process.env, ${JSON.stringify(dir)});
  `,
    ],
    { env, stdio: "inherit" },
  );
  try {
    for (
      let i = 0;
      i < 300 && !existsSync(ready) && parent.exitCode === null;
      i++
    )
      await delay(50);
    assert(existsSync(ready));
  } finally {
    parent.kill();
  }
  await delay(3500);
  assert(!existsSync(late));
  await success(dir);
});

test("build timeout stops a running process and permits a fresh job", async (t) => {
  const dir = fixture(t);
  const started = join(dir, "started"),
    late = join(dir, "late");
  const timeout = windows ? 10000 : 1000;
  await assert.rejects(
    runBuild(
      [
        "-e",
        `
    const fs = require("node:fs");
    fs.writeFileSync(${JSON.stringify(started)},"1");
    setTimeout(()=>fs.writeFileSync(${JSON.stringify(late)},"1"),${timeout + 500});
  `,
      ],
      env,
      timeout,
    ),
    /failed or terminated/,
  );
  assert(existsSync(started));
  await delay(timeout + 800);
  assert(!existsSync(late));
  await success(dir);
});

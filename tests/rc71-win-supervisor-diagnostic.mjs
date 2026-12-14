// Diagnostic only. Do not substitute for the original failing fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { runBuild } from "../scripts/build-policy.mjs";
assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");
assert.equal(process.versions.node, "24.24.0");
for (const detached of [false, true]) {
  test("diagnostic: worker with detached=" + detached, async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "job diagnosis ")));
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    const ready = join(dir, "started"), late = join(dir, "late");
    const worker = `const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(ready)},"1");
      setTimeout(()=>fs.writeFileSync(${JSON.stringify(late)},"1"),3000)`;
    const leader = `const fs=require("node:fs");
      const child=require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(worker)}],{stdio:"ignore",detached:${detached}});
      child.on("error",()=>process.exit(72));child.unref();
      setInterval(()=>{if(fs.existsSync(${JSON.stringify(ready)}))process.exit(0)},10)`;
    let rejection;
    try { await runBuild(["-e",leader],process.env,15000); }
    catch (e) { rejection=String(e); }
    const started=existsSync(ready);
    await delay(3500);
    const lateWrite=existsSync(late);
    console.log(JSON.stringify({detached,started,rejection:rejection??null,lateWrite}));
    assert(started,"Worker never started; cannot diagnose");
    assert(!lateWrite,"Worker wrote after supervisor returned");
    if (detached) assert.match(rejection??"",/failed or terminated/);
  });
}

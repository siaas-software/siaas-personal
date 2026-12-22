import { createHash, createHmac, randomBytes } from "node:crypto";
import {
  copyFileSync,
  chmodSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fixtureEnv } from "../rc71-profile.mjs";
import { createSourceDesktop } from "../../scripts/lib/source-desktop.mjs";
import policy from "../../scripts/lib/rc71.cjs";
const sha = (x) => createHash("sha256").update(x).digest("hex");
export function installation(
  home,
  secondary = false,
  managed = false,
  compiled = false,
) {
  const env = fixtureEnv(home, secondary);
  const root = env.SIAAS_INSTALL_DIR;
  const current = join(root, "current.json");
  const item = policy.record(current);
  const put = (name, data) =>
    writeFileSync(join(root, name), data, { mode: 0o600 });
  if (compiled) {
    copyFileSync(process.execPath, item.runtime.node);
    chmodSync(item.runtime.node, 0o700);
    item.binding.runtimeId = policy.identity(item.runtime.node, true);
  }
  item.runtime.binarySha256 = sha(readFileSync(item.runtime.node));
  if (managed) {
    const attempt = "a".repeat(64);
    Object.assign(item, { attempt, instanceProtocol: 1, cliManaged: 1 });
    put(
      "cli-owner.json",
      JSON.stringify({
        root,
        channel: "candidate",
        schemaVersion: 1,
        protocol: "siaas.personal.first-party-m2",
        attempt,
      }),
    );
  }
  const server = join(
    root,
    "versions",
    item.folder,
    "dist",
    "linux-unpacked",
    "resources",
    "server",
  );
  mkdirSync(server, { recursive: true });
  const entry = join(server, "headless.cjs");
  if (compiled) copyFileSync(".next/standalone/headless.cjs", entry);
  else writeFileSync(entry, "fixture");
  function control(action, expected) {
    const preload = join(home, "os.cjs");
    writeFileSync(
      preload,
      `const os=require("node:os"),info=os.userInfo();os.userInfo=()=>({...info,homedir:${JSON.stringify(home)}})`,
    );
    const r = spawnSync(
      item.runtime.node,
      ["--require", preload, entry, action],
      {
        env: { ...process.env, ...env },
        cwd: join(root, "versions", item.folder),
        encoding: "utf8",
        timeout: 10000,
      },
    );
    assert.equal(r.stdout.trim(), expected, r.stderr);
    assert.equal(r.status, expected === "unavailable" ? 1 : 0);
  }
  policy.seal(root, item);
  const digest = sha(JSON.stringify(item));
  put("current.json", JSON.stringify(item));
  put("profile/.rc71-owner.json", JSON.stringify({ ...item.binding, digest }));
  if (!managed) {
    const key = randomBytes(32);
    const data = {
      schema: 1,
      proof: item.binding,
      phase: "done",
      receipt: digest,
    };
    put(
      ".install.json",
      JSON.stringify({
        data,
        mac: createHmac("sha256", key)
          .update(JSON.stringify(data))
          .digest("hex"),
      }),
    );
    put(".install-key", key);
    put(".install-lock", "");
  }
  const desktop = createSourceDesktop({
    root,
    installed: () => item,
    folder: () => join(root, "versions", item.folder),
  });
  desktop.launcher(item);
  const { id, instance } = item.binding;
  const args = [policy.version, instance, id];
  function run(argv = args, crash) {
    // Redirect OS home and inject process termination only in the test child.
    const code = `
 import os from 'node:os';
 import {syncBuiltinESMExports} from 'node:module';
 import {DatabaseSync} from 'node:sqlite';
 const info=os.userInfo();
 os.userInfo=()=>({...info,homedir:${JSON.stringify(home)}});
 syncBuiltinESMExports();
 const exec=DatabaseSync.prototype.exec;
 DatabaseSync.prototype.exec=function(s){
 const result=exec.call(this,s);
 if(s==="COMMIT") {
 const table=this.prepare("SELECT name FROM sqlite_schema WHERE name IN ('lifecycle','clients','peer')").get()?.name;
 const phase=table==="lifecycle"?this.prepare("SELECT phase FROM lifecycle").get().phase:table;
 if(phase && phase===${JSON.stringify(crash)})process.kill(process.pid,'SIGKILL');
 }
 return result;
 };
 await import("./scripts/source-manager.mjs");`;
    return spawnSync(
      process.execPath,
      ["--input-type=module", "-e", code, "manager", "retire", ...argv],
      { encoding: "utf8", timeout: 20000 },
    );
  }
  function invoke(token, expected = 0, crash) {
    const r = run(token ? [...args, "--confirm", token] : args, crash);
    if (crash) {
      assert.equal(r.signal, "SIGKILL", r.stderr);
      return;
    }
    assert.equal(r.status, expected, r.stderr);
    return expected === 1 ? null : JSON.parse(r.stdout);
  }
  return {
    control,
    id,
    args,
    env,
    profile: item.profile,
    root,
    item,
    run,
    invoke,
    current,
    launcher: desktop.launcherFile(),
  };
}

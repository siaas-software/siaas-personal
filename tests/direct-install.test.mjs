import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { runtimeAsset } from "../scripts/lib/distribution.mjs";
import policy from "../scripts/lib/rc71.cjs";

const { version, leaf, runtimeVersion } = policy;
const sum = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const cases = (name, fn, target = leaf) =>
  test(
    name,
    { skip: process.platform !== "linux" || process.arch !== "x64" },
    (t) => {
      const home = mkdtempSync(join(tmpdir(), "install test-"));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      const root = join(home, target),
        prepared = join(home, "input"),
        src = join(home, "app"),
        log = join(home, "calls"),
        previous = join(
          home,
          ".siaas-personal-1.1.0-rc.7.1",
          "profile",
          "sentinel",
        ),
        current = join(root, "current.json"),
        journal = join(root, ".install.json");
      function put(path, data) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, data, { mode: 0o700 });
      }
      put(previous, "keep");
      mkdirSync(prepared);
      const spec = runtimeAsset(runtimeVersion, "linux", "x64");
      const folder = spec.name.slice(0, -7),
        node = join(home, folder, "bin/node");
      put(node, '#!/bin/sh\nexec "' + process.execPath + '" "$@"\n');
      const helpers = `import fs from "node:fs";
 const step=s=>{fs.appendFileSync(process.env.LOG,s+"\\n");if(process.env.FAIL===s)process.exit(29)};`;
      put(
        join(home, folder, "lib/node_modules/npm/bin/npm-cli.js"),
        helpers +
          `
 const action=process.argv.at(-1);
 fs.mkdirSync(action==="desktop:build"?".next":".desktop",{recursive:true});
 step(action);`,
      );
      put(join(src, "package.json"), JSON.stringify({ version }));
      put(
        join(src, "runtime.json"),
        JSON.stringify({ nodeVersion: runtimeVersion }),
      );
      put(join(src, "scripts/source-manager.mjs"), "// fixture");
      put(
        join(src, "scripts/verified-ci.mjs"),
        helpers +
          `if(process.argv[5]!=="--stage-only")process.exit(41);
 fs.mkdirSync(".install-rc72/node_modules",{recursive:true});
 fs.writeFileSync(".install-rc72/node_modules/ok","verified");step("ci");`,
      );
      put(
        join(src, "scripts/check-rc7-compiler.mjs"),
        "export function disableCompilerDownloads(){}",
      );
      put(
        join(src, "scripts/package-desktop.mjs"),
        helpers +
          `
 const r="dist/unpacked/resources/";
 fs.mkdirSync(r+"server",{recursive:true});fs.mkdirSync(r+"runtime");
 step("package");
 fs.writeFileSync("dist/unpacked/siaas-rc91","#!/bin/sh\\nexit 0\\n",{mode:0o755});
 fs.writeFileSync(r+"app.asar","fixture");
 fs.writeFileSync(r+"server/headless.cjs","fixture");
 fs.writeFileSync(r+"server/server.js","fixture");
 fs.copyFileSync(process.env.SIAAS_SOURCE_NODE,r+"runtime/node");`,
      );
      const archive = join(prepared, "source.zip"),
        tar = join(prepared, "node.tar.gz");
      assert.equal(
        spawnSync("zip", ["-qr", archive, "."], { cwd: src }).status,
        0,
      );
      assert.equal(
        spawnSync("tar", ["czf", tar, folder], { cwd: home }).status,
        0,
      );
      assert.equal(spawnSync("tar", ["xzf", tar, "-C", prepared]).status, 0);
      const name = "SIAAS-Personal-" + version + "-source.zip",
        manifest = join(prepared, "manifest.json");
      put(
        manifest,
        JSON.stringify({
          schemaVersion: 1,
          version,
          platform: "linux",
          arch: "x64",
          name,
          size: readFileSync(archive).length,
          sha256: sum(archive),
          downloadUrl:
            "https://github.com/siaas-software/siaas-personal/releases/download/v" +
            version +
            "/" +
            name,
          runtime: { ...spec, version: runtimeVersion, sha256: sum(tar) },
        }),
      );
      // Preload only in this test process. No test hooks in the production installer.
      const hook = join(home, "test.mjs");
      put(
        hook,
        `import fs from "node:fs";import os from "node:os";import {syncBuiltinESMExports} from "node:module";
 os.userInfo=()=>({homedir:process.env.HOME});
 const read=fs.readFileSync,rename=fs.renameSync;
 fs.readFileSync=(p,...args)=>p==="/etc/os-release"?'ID=ubuntu\\nVERSION_ID=22.04':read(p,...args);
 const fault=process.env.FAULT;
 if(fault==="expired") Date.now=()=>2000000000000;
 let count=0;
 fs.renameSync=(a,b)=>{
 if(b.endsWith("/source/node_modules")){
   if(fault==="depCrash")process.exit(89);
   if(fault==="depMutate")fs.writeFileSync(a+"/ok","changed");
   if(fault==="depRace")fs.mkdirSync(b);
   if(fault==="depPersistent"||fault==="depRace"||fault==="depTransient"&&count++<2)
     throw Object.assign(Error("injected dependency lock"),{code:"EPERM",errno:-4048});
   if(fault==="depDenied")throw Object.assign(Error("wrong volume"),{code:"EXDEV"});
 }
 const target=b.includes("/versions/")&&a.endsWith("/source");
 if(target && (fault==="persistent"||fault==="transient"&&count++<2))
   throw Object.assign(Error("injected"),{code:"EPERM"});
 if(target && fault==="denied")throw Object.assign(Error("wrong volume"),{code:"EXDEV"});
 const r=rename(a,b);
 if(fault && b.endsWith("/"+fault) || target&&fault==="moved")process.exit(89);
 return r;
 };
 syncBuiltinESMExports();`,
      );
      const run = (fault = "", fail = "") =>
        spawnSync(
          process.execPath,
          [
            "--import",
            hook,
            resolve("scripts/source-manager.mjs"),
            "install",
            "--prepared",
            prepared,
            "--manifest",
            manifest,
          ],
          {
            encoding: "utf8",
            timeout: 25000,
            env: {
              PATH: process.env.PATH,
              HOME: home,
              LOG: log,
              SIAAS_INSTALL_DIR: root,
              FAULT: fault,
              FAIL: fail,
            },
          },
        );
      const calls = () => readFileSync(log, "utf8").trim().split("\n");
      const ok = (...args) => {
        const r = run(...args);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        return r.stdout;
      };
      const stage = () =>
        join(
          root,
          readdirSync(root).find((n) => n.startsWith("stage-")),
        );
      fn({ root, home, run, ok, calls, current, journal, stage, archive, put });
      assert.equal(readFileSync(previous, "utf8"), "keep");
    },
  );
cases("secondary installer binds its own launcher and receipt", ({root,ok,current}) => {
  assert.match(ok(), /Activated SIAAS Personal 1[.]1[.]0-rc[.]9[.]1 [(]secondary[)]/);
  const item = policy.verify(root, join(root, "profile"));
  assert.equal(item.binding.instance, "secondary");
  assert(readFileSync(join(root, "launch-rc.sh"), "utf8").includes(root));
  assert.equal(policy.record(current).binding.id, item.binding.id);
  assert(!existsSync(join(dirname(root),leaf)));
}, policy.secondaryLeaf);
const once = ["ci", "desktop:build", "desktop:prepare", "package"];
cases(
  "clean isolated side-by-side installation, repeat and owned cleanup",
  ({ root, ok, calls, current, put, run }) => {
    assert.match(ok(), /Activated SIAAS Personal 1[.]1[.]0-rc[.]9[.]1 [(]primary[)]/);
    const before = sum(current);
    put(join(root, "profile", "keep"), "owned");
    put(join(root, "stage-foreign", "keep"), "foreign");
    assert.match(ok(), /1[.]1[.]0-rc[.]9[.]1 [(]primary[)] is already installed/);
    assert.equal(sum(current), before);
    assert.deepEqual(calls(), once);
    assert.deepEqual(
      readdirSync(root).filter((n) => n.startsWith("stage-")),
      ["stage-foreign"],
    );
    assert.equal(readFileSync(join(root, "profile", "keep"), "utf8"), "owned");
    put(
      join(
        root,
        "versions",
        policy.record(current).folder,
        "dist/unpacked/siaas-rc91",
      ),
      "mutated",
    );
    assert.equal(run().status, 1);
  },
);
cases("transient EPERM retries twice and activates", ({ ok, calls }) => {
  assert.equal(ok("transient").match(/Retrying rename/g).length, 2);
  assert.deepEqual(calls(), once);
});
cases(
  "bounded persistent EPERM, competing installer, verified reuse and repeat",
  ({ run, ok, root, current, calls }) => {
    const r = run("persistent");
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /EPERM after 7/);
    assert.equal(r.stdout.match(/Retrying rename/g).length, 6);
    assert(!existsSync(current));
    const db = new DatabaseSync(join(root, ".install-lock"));
    try {
      db.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
      assert.match(run().stderr, /Another installation/);
    } finally {
      db.close();
    }
    const node = join(
      root,
      "runtimes",
      "node-v" + runtimeVersion + "-linux-x64",
      "bin/node",
    );
    const id = policy.identity(node, true);
    assert.match(ok(), /completed build/);
    ok();
    assert.equal(policy.identity(node, true), id);
    assert.deepEqual(calls(), once);
  },
);
for (const [fail, expected] of [
  ["ci", ["ci", ...once]],
  ["desktop:build", ["ci", "desktop:build", ...once.slice(1)]],
  ["desktop:prepare", [...once.slice(0, 3), ...once.slice(2)]],
  ["package", [...once, "package"]],
])
  cases(
    "interrupted " + fail + " reuses completed phases",
    ({ run, ok, calls, current }) => {
      assert.equal(run("", fail).status, 1);
      assert(!existsSync(current));
      ok();
      assert.deepEqual(calls(), expected);
    },
  );
for (const point of [
  "node_modules",
  "versions",
  "moved",
  "profile",
  ".rc71-owner.json",
  "runtime-path",
  "launch-rc.sh",
  "current.json",
])
  cases(
    "process exit immediately after " + point + " recovers once",
    ({ run, ok, calls, current }) => {
      const r = run(point);
      assert.equal(r.status, 89, r.stderr);
      assert.equal(existsSync(current), point === "current.json");
      ok();
      ok();
      assert.deepEqual(calls(), once);
    },
  );
for (const kind of [
  "corrupt",
  "schema",
  "expired",
  "build",
  "runtime",
  "archive",
  "linked",
  "foreign profile",
])
  cases(
    "reject " + kind + " without committing or rebuilding",
    ({ run, stage, journal, home, root, archive, current, calls, put }) => {
      const first = run("denied");
      assert.match(first.stderr, /wrong volume/);
      assert(!first.stdout.includes("Retrying"));
      if (kind === "corrupt") put(journal, "{");
      if (kind === "schema") {
        const s = policy.record(journal);
        s.data.schema = 2;
        put(journal, JSON.stringify(s));
      }
      if (kind === "build")
        put(
          join(stage(), "source/dist/unpacked/resources/app.asar"),
          "tampered",
        );
      if (kind === "linked")
        symlinkSync(home, join(stage(), "source/external"));
      if (kind === "runtime")
        put(
          join(
            root,
            "runtimes",
            "node-v" +
              runtimeVersion +
              "-linux-x64/lib/node_modules/npm/bin/npm-cli.js",
          ),
          "changed",
        );
      if (kind === "archive") put(archive, "modified");
      if (kind === "foreign profile")
        put(join(root, "profile/sentinel"), "user");
      assert.equal(run(kind === "expired" ? "expired" : "").status, 1);
      assert(!existsSync(current));
      assert.deepEqual(calls(), once);
    },
  );

cases(
  "dependency EPERM retries twice before building once",
  ({ ok, calls }) => {
    const events = ok("depTransient");
    assert.equal(events.match(/Retrying rename/g).length, 2);
    assert(events.indexOf("Retrying rename") < events.indexOf('"building"'));
    assert.deepEqual(calls(), once);
  },
);
cases(
  "persistent dependency EPERM preserves authenticated npm output",
  ({ run, ok, calls, journal, current, stage }) => {
    const r = run("depPersistent");
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /EPERM after 7/);
    assert.equal(r.stdout.match(/Retrying rename/g).length, 6);
    assert.deepEqual(calls(), ["ci"]);
    assert(!existsSync(current));
    assert.equal(policy.record(journal).data.phase, "extracted");
    assert.equal(
      readFileSync(
        join(stage(), "source/.install-rc72/node_modules/ok"),
        "utf8",
      ),
      "verified",
    );
    assert.match(ok(), /Verified extracted dependencies/);
    ok();
    assert.deepEqual(calls(), once);
  },
);
for (const fault of ["depCrash", "depDenied"]) {
  cases("reuse staged dependencies after " + fault, ({ run, ok, calls }) => {
    const r = run(fault);
    assert.equal(r.status, fault === "depCrash" ? 89 : 1);
    assert(!r.stdout.includes("Retrying"));
    ok();
    assert.deepEqual(calls(), once);
  });
}
for (const kind of [
  "tree",
  "source",
  "metadata",
  "target",
  "link",
  "depRace",
  "depMutate",
  "afterMove",
]) {
  cases(
    "reject changed dependency transaction " + kind,
    ({ run, stage, calls, current, put, home }) => {
      const first = run(
        kind.startsWith("dep")
          ? kind
          : kind === "afterMove"
            ? "node_modules"
            : "depCrash",
      );
      assert.equal(first.status, kind.startsWith("dep") ? 1 : 89, first.stderr);
      const src = join(stage(), "source");
      if (kind === "metadata") {
        const file = join(src, "package.json");
        rmSync(file);
        put(join(home, "foreign"), "not-json");
        symlinkSync(join(home, "foreign"), file);
        assert.match(run().stderr, /checkpoint or files do not match/);
      }
      if (kind === "tree")
        put(join(src, ".install-rc72/node_modules/ok"), "bad");
      if (kind === "source") put(join(src, "scripts/foreign"), "bad");
      if (kind === "target") put(join(src, "node_modules/foreign"), "preserve");
      if (kind === "link") symlinkSync(home, join(src, "node_modules"));
      if (kind === "afterMove") put(join(src, "node_modules/ok"), "bad");
      assert.equal(run().status, 1);
      if (kind === "target")
        assert.equal(
          readFileSync(join(src, "node_modules/foreign"), "utf8"),
          "preserve",
        );
      assert(!existsSync(current));
      assert.deepEqual(calls(), ["ci"]);
    },
  );
}
cases("retired direct activation cannot be repaired or launched by retry", ({
  root, home, ok, run, calls, journal, current,
}) => {
  ok();
  const item = policy.record(current);
  const receipts = [current, journal, join(item.profile, ".rc71-owner.json")];
  const before = receipts.map(sum);
  function retire(...args) {
    const r = spawnSync(process.execPath, [
      "--import", join(home, "test.mjs"), resolve("scripts/source-manager.mjs"),
      "retire", version, "primary", item.binding.id, ...args,
    ], { encoding: "utf8", env: { HOME: home, PATH: process.env.PATH } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
  assert.equal(retire("--confirm", retire().confirmation).phase, "retired");
  assert.equal(run().status, 1);
  assert(!existsSync(join(root, "launch-rc.sh")));
  assert(existsSync(join(root, ".install-lock")));
  assert.deepEqual(receipts.map(sum), before);
  assert.deepEqual(calls(), once);
});
cases("F2 service refuses ready after current.json publication, then accepts completed retry", ({run, ok, journal, current, root}) => {
  const interrupted=run("current.json");
  assert.equal(interrupted.status,89,interrupted.stderr);
  const item=policy.record(current);
  const probe=()=>spawnSync(process.execPath,["-e","require('./scripts/lib/rc71.cjs').service()"],{env:{
    SIAAS_INSTALL_DIR:root,SIAAS_DATA_DIR:item.profile,SIAAS_INSTALLATION_ID:item.binding.id
  }}).status;
  assert.equal(policy.record(journal).data.phase,"ready");
  assert.doesNotThrow(()=>policy.verify(root,item.profile));
  assert.equal(probe(),1);
  ok();
  assert.equal(policy.record(journal).data.phase,"done");
  assert.equal(probe(),0);
});

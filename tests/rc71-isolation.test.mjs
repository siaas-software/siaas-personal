import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  renameSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
  existsSync,
  linkSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import policy from "../scripts/lib/rc71.cjs";
import { fixtureEnv } from "./rc71-profile.mjs";
const home = () => realpathSync(mkdtempSync(join(tmpdir(), "siaas-rc71-")));
for (const change of [
  "valid",
  "external",
  "root link",
  "profile link",
  "parent link",
  "case",
  "dot",
  "root swapped",
  "profile swapped",
  "missing owner",
  "wrong version",
  "bad runtime",
  "owner hardlink",
  "sqlite link",
  "operation lock",
  "unregistered",
]) {
  test("RC7.1 binding: " + change, () => {
    const base = home();
    try {
      const env = fixtureEnv(base);
      let { SIAAS_INSTALL_DIR: root, SIAAS_DATA_DIR: profile } = env;
      const marker = join(profile, ".rc71-owner.json"),
        current = join(root, "current.json");
      const item = policy.verify(root, profile);
      writeFileSync(join(profile, "existing"), "owned");
      writeFileSync(join(base, "external"), "unchanged");
      if (change === "external") item.profile = base;
      if (change === "wrong version") item.version = "1.1.0-rc.7";
      if (change === "bad runtime") item.runtime.node = process.execPath;
      if (["external", "wrong version", "bad runtime"].includes(change))
        writeFileSync(current, JSON.stringify(item));
      if (change === "missing owner") rmSync(marker);
      if (change === "unregistered") rmSync(current);
      if (change === "owner hardlink") linkSync(marker, join(base, "copy"));
      if (change === "sqlite link")
        symlinkSync(join(base, "external"), join(profile, "siaas.sqlite"));
      if (
        change === "root link" ||
        change === "profile link" ||
        change.endsWith("swapped")
      ) {
        const path = change.startsWith("root") ? root : profile;
        renameSync(path, path + "-old");
        if (change.endsWith("link")) symlinkSync(path + "-old", path, "dir");
        else mkdirSync(path);
      }
      if (change === "parent link") {
        symlinkSync(base, join(base, "parent"), "dir");
        root = join(base, "parent", policy.leaf);
      }
      if (change === "case") root = root.toUpperCase();
      if (change === "dot") root += "/unused/..";
      if (change === "operation lock") {
        mkdirSync(join(root, ".operation-lock"));
        assert.throws(() => policy.pending(item.binding));
      } else if (change === "valid") {
        assert.deepEqual(policy.verify(root, profile), item);
        for (const action of [
          "install",
          "update",
          "update-detached",
          "update-cli",
          "rollback",
          "uninstall",
          "uninstall-cli",
        ]) {
          const before = readFileSync(current);
          const r = spawnSync(
            process.execPath,
            ["scripts/source-manager.mjs", action],
            { env: { ...process.env, SIAAS_INSTALL_DIR: root } },
          );
          assert.equal(r.status, 1, action);
          assert.deepEqual(readFileSync(current), before);
          assert.equal(
            readFileSync(join(profile, "existing"), "utf8"),
            "owned",
          );
          assert(!existsSync(join(root, ".operation-lock")));
        }
      } else assert.throws(() => policy.verify(root, profile));
      assert.equal(readFileSync(join(base, "external"), "utf8"), "unchanged");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
}
test("exclusive claim, preserved interrupted root, competing claim and late profile", async () => {
  const base = home(),
    root = join(base, policy.leaf);
  const os = (await import("node:os")).default,
    prior = os.userInfo;
  try {
    os.userInfo = () => ({ homedir: base });
    for (const dir of [".siaas", "siaas-personal-rc-source"])
      mkdirSync(join(base, dir));
    const proof = policy.claim(root, false);
    assert.deepEqual(readdirSync(root), []);
    assert.throws(() => policy.claim(root, false));
    policy.pending(proof);
    mkdirSync(join(root, "profile"));
    assert.throws(() => policy.pending(proof));
    assert.deepEqual(readdirSync(root), ["profile"]);
    assert.throws(() => policy.claim(root, false));
  } finally {
    os.userInfo = prior;
    rmSync(base, { recursive: true, force: true });
  }
});

test("partial RC9.1 roots cannot enter the shared lifecycle from RC9.5", (t) => {
  const base = home();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  for (const suffix of ["", "-secondary"]) {
    const root = join(base, ".siaas-personal-1.1.0-rc.9.1" + suffix);
    mkdirSync(root);
    for (const action of ["status", "uninstall"]) {
      if (action === "uninstall") {
        writeFileSync(join(root, "current.json"), JSON.stringify({
          version: "1.1.0-rc.9.1", profile: join(root, "profile"),
        }));
        writeFileSync(join(root, "launch-rc.sh"), "preserve");
      }
      const before = readdirSync(root);
      const result = spawnSync(process.execPath, ["scripts/source-manager.mjs", action], {
        env: { HOME: base, SIAAS_INSTALL_DIR: root },
        encoding: "utf8", timeout: 5000,
      });
      assert.equal(result.status, 1, action + suffix);
      assert.deepEqual(readdirSync(root), before);
    }
    assert.equal(readFileSync(join(root, "launch-rc.sh"), "utf8"), "preserve");
  }
});

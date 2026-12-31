const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");

function startIdentity(profile = "", platform = "linux", admitted = true, events = [], refuseLease = false) {
  const verified = { binding: { root: "/install", id: "owned" }, folder: "current" };
  const app = {
    isPackaged: true,
    getVersion: () => "1.1.0-rc.9.5",
    commandLine: { getSwitchValue: () => profile },
    getPath: (name) => {
      assert.equal(name, "appData");
      return "/existing-profile";
    },
    setPath: (name, path) => events.push([name, path]),
    setName: (name) => events.push(["name", name]),
    setAppUserModelId: (id) => events.push(["appId", id]),
    requestSingleInstanceLock: () => false,
    quit: () => {},
  };
  runInNewContext(
    readFileSync(join(__dirname, "../desktop/main.cjs"), "utf8"),
    {
      process: {
        platform,
        env: { SIAAS_INSTALL_DIR: "/install", SIAAS_INSTALLATION_ID: "owned" },
        execPath: "/install/versions/current/dist/siaas-rc95",
      },
      require: (name) => {
        if (name === "../scripts/lib/rc71.cjs")
          return {
            version: "1.1.0-rc.9.5",
            requireLinuxDesktop: () => { if (!admitted) throw Error("unsupported desktop"); },
            activation: () => {}, directRoot: () => {}, present: () => true, identity: () => {},
            verify: (root, path) => {
              if (path !== "/isolated-profile") throw Error("unbound");
              assert.equal(root, verified.binding.root);
              events.push(["verify", root]);
              return verified;
            },
            hold: (root, item) => {
              assert.strictEqual(item, verified);
              assert.equal(root, verified.binding.root);
              events.push(["hold", root, item.binding.id]);
              if (refuseLease) throw Error("lease refused");
            },
          };
        if (name === "electron") return { app };
        if (name === "node:path") return require("node:path");
        if (name === "node:fs")
          return { mkdirSync: (path) => events.push(["mkdir", path]) };
        return {};
      },
    },
  );
  return events;
}

test("no implicit stable profile or unverified override", () => {
  assert.throws(() => startIdentity(), /unbound/);
  assert.throws(() => startIdentity("/existing-profile/SIAAS"), /unbound/);
});

test("an explicit Electron profile stays isolated from existing user data", () => {
  assert.deepEqual(startIdentity("/isolated-profile"), [
    ["verify", "/install"],
    ["hold", "/install", "owned"],
    ["userData", "/isolated-profile"],
    ["sessionData", "/isolated-profile"],
    ["logs", "/isolated-profile/logs"],
    ["crashDumps", "/isolated-profile/crashDumps"],
    ["name", "SIAAS Personal RC9.5"],
  ]);
});

test("Windows uses the packaged application identity without changing the data profile", () => {
  assert.deepEqual(startIdentity("/isolated-profile", "win32"), [
    ["verify", "/install"],
    ["hold", "/install", "owned"],
    ["userData", "/isolated-profile"],
    ["sessionData", "/isolated-profile"],
    ["logs", "/isolated-profile/logs"],
    ["crashDumps", "/isolated-profile/crashDumps"],
    ["name", "SIAAS Personal RC9.5"],
    ["appId", "it.siaas.desktop.rc95"],
  ]);
});

test("desktop admission runs before profile selection", () => {
  assert.throws(() => startIdentity("", "linux", false), /unsupported desktop/);
});

for (const platform of ["linux", "win32"]) {
  test(`lease refusal leaves the ${platform} profile untouched`, () => {
    const events = [];
    assert.throws(
      () => startIdentity("/isolated-profile", platform, true, events, true),
      /lease refused/,
    );
    assert.deepEqual(events, [
      ["verify", "/install"],
      ["hold", "/install", "owned"],
    ]);
  });
}

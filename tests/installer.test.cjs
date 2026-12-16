const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm, readFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createServer } = require("node:http");
const { createHash } = require("node:crypto");
const {
  versionCompatible,
  localURL,
  probe,
  OllamaManager,
} = require("../desktop/ollama-manager.cjs");
const {
  safeEntry,
  assetFor,
  downloadVerified,
} = require("../desktop/install-ollama.cjs");
test("Ollama compatibility and loopback policy", () => {
  for (const v of ["0.11.10", "0.35.1", "1.0.0"]) assert(versionCompatible(v));
  for (const v of ["0.11.9", "0.9.0", "", "latest", "garbage"])
    assert(!versionCompatible(v));
  assert.equal(localURL("http://localhost:11434"), "http://localhost:11434");
  for (const url of [
    "http://example.com",
    "https://127.0.0.1",
    "http://user:pass@localhost",
    "http://localhost/other",
  ])
    assert.throws(() => localURL(url));
});
test("package support and archive path validation", () => {
  assert.equal(assetFor("win32", "x64").binary, "ollama.exe");
  assert.throws(() => assetFor("linux", "riscv64"));
  for (const path of [
    "../bad",
    "x/../../bad",
    "C:\\evil",
    "/etc/passwd",
    "x\\..\\bad",
  ])
    assert(!safeEntry(path), path);
  assert(safeEntry("lib/ollama/cuda/lib.so"));
});
test("download rejects corruption and unexpected origins before execution", async () => {
  const dir = await mkdtemp(join(tmpdir(), "siaas-download-test-"));
  const originalFetch = global.fetch;
  const data = Buffer.from("test package");
  const asset = {
    url: "https://github.com/ollama/ollama/releases/download/v0.35.1/test.zip",
    bytes: data.length,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
  try {
    global.fetch = async () => new Response(data);
    await downloadVerified(asset, join(dir, "good"));
    assert.deepEqual(await readFile(join(dir, "good")), data);
    await assert.rejects(
      downloadVerified({ ...asset, sha256: "0".repeat(64) }, join(dir, "bad")),
      /verifica/,
    );
    await assert.rejects(
      downloadVerified({ ...asset, bytes: 1 }, join(dir, "large")),
      /Dimensione/,
    );
    await assert.rejects(
      downloadVerified(
        { ...asset, url: "https://attacker.example/a" },
        join(dir, "host"),
      ),
      /Origine/,
    );
  } finally {
    global.fetch = originalFetch;
    await rm(dir, { recursive: true, force: true });
  }
});
test("existing compatible service is reused and never stopped; old service is preserved", async () => {
  let version = "0.35.1";
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ version }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = await mkdtemp(join(tmpdir(), "siaas-manager-test-"));
  const manager = new OllamaManager({
    directory: dir,
    profile: dir,
    node: process.execPath,
    helper: "must-not-run",
  });
  manager.base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal(manager.gpuSettings(true).managed, false);
    assert.equal((await manager.install()).ready, true);
    assert.equal(manager.child, null);
    manager.close();
    assert((await probe(manager.base)).compatible);
    version = "0.10.0";
    await assert.rejects(manager.install(), /già attivo/);
    assert.equal((await probe(manager.base)).version, "0.10.0");
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await rm(dir, { recursive: true, force: true });
  }
});

test("integrated GPU preference is opt-in, local, reversible and does not override operator settings", async () => {
  const {
    serverEnvironment,
    gpuPreference,
  } = require("../desktop/ollama-manager.cjs");
  const { writeFile, mkdir } = require("node:fs/promises");
  const profile = await mkdtemp(join(tmpdir(), "gpu-profile-"));
  const path = join(profile, ".ollama-igpu-v1");
  try {
    assert.equal(gpuPreference(profile), false);
    assert.throws(() => gpuPreference(profile, "1"));
    const host = "127.0.0.1:11434";
    const original = Object.freeze({ OLLAMA_MODELS: "custom" });
    assert.deepEqual(serverEnvironment(original, host, false), {
      ...original,
      OLLAMA_HOST: host,
    });
    assert.equal(gpuPreference(profile, true), true);
    assert.equal(gpuPreference(profile), true);
    assert.equal(gpuPreference(profile, true), true);
    assert.deepEqual(serverEnvironment(original, host, true), {
      ...original,
      OLLAMA_HOST: host,
      OLLAMA_IGPU_ENABLE: "1",
      OLLAMA_VULKAN: "1",
    });
    assert.deepEqual(serverEnvironment({ Ollama_Host: "0.0.0.0" }, host, false), {
      OLLAMA_HOST: host,
    });
    const explicit = {
      ollama_igpu_enable: "0",
      OLLAMA_VULKAN: "0",
      GGML_VK_VISIBLE_DEVICES: "-1",
    };
    assert.deepEqual(serverEnvironment(explicit, host, true), {
      ...explicit,
      OLLAMA_HOST: host,
    });
    assert.equal(gpuPreference(profile, false), false);
    assert.equal(gpuPreference(profile), false);
    await writeFile(path, "preserve");
    assert.throws(() => gpuPreference(profile, false));
    assert.equal(await readFile(path, "utf8"), "preserve");
    await rm(path);
    await mkdir(path);
    assert.throws(() => gpuPreference(profile, true));
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test(
  "managed Ollama receives only the selected launch flags across restarts",
  {
    skip: process.platform !== "linux",
  },
  async () => {
    const { writeFile } = require("node:fs/promises");
    const { once } = require("node:events");
    const profile = await mkdtemp(join(tmpdir(), "gpu-managed-"));
    const env = { ...process.env };
    const manager = new OllamaManager({ profile, directory: profile });
    const socket = createServer();
    await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
    manager.base = "http://127.0.0.1:" + socket.address().port;
    await new Promise((resolve) => socket.close(resolve));
    try {
      // Disposable executable fixture. No driver, model, remote endpoint or user service.
      await writeFile(
        join(profile, "ollama"),
        `#!${process.execPath}
      if (process.argv[2] === "--version") console.log("ollama version is 0.35.1");
      else if (process.argv[2] === "serve") {
        const {OLLAMA_HOST,OLLAMA_VULKAN,OLLAMA_IGPU_ENABLE}=process.env;
        const [host,port]=OLLAMA_HOST.split(":");
        require("node:http").createServer((req,res)=>res.end(JSON.stringify({
          version:"0.35.1", vulkan:OLLAMA_VULKAN, integrated:OLLAMA_IGPU_ENABLE
        }))).listen(Number(port),host);
      } else process.exit(1);
    `,
        { mode: 0o700 },
      );
      process.env.PATH = profile;
      delete process.env.OLLAMA_VULKAN;
      delete process.env.OLLAMA_IGPU_ENABLE;
      for (const enabled of [true, false]) {
        manager.gpuSettings(enabled);
        assert((await manager.ensure()).ready);
        assert(manager.gpuSettings().managed);
        const info = await (await fetch(manager.base + "/api/version")).json();
        assert.equal(info.vulkan, enabled ? "1" : undefined);
        assert.equal(info.integrated, enabled ? "1" : undefined);
        const pid = manager.child.pid;
        manager.gpuSettings(!enabled);
        assert((await manager.ensure()).ready);
        assert.equal(manager.child.pid, pid);
        assert.equal(process.env.OLLAMA_IGPU_ENABLE, undefined);
        const done = once(manager.child, "exit");
        manager.close();
        await done;
        assert(!manager.gpuSettings().managed);
      }
    } finally {
      manager.close();
      Object.assign(process.env, env);
      await rm(profile, { recursive: true, force: true });
    }
  },
);

test("desktop adapter names tolerate incomplete and duplicate device reports", () => {
  const { adapterNames } = require("../desktop/ollama-manager.cjs");
  assert.deepEqual(adapterNames(null), []);
  assert.deepEqual(
    adapterNames({
      gpuDevice: [
        null,
        { deviceString: "bad\nname" },
        { deviceString: " Intel Iris Xe " },
        { deviceString: "Intel Iris Xe" },
        { vendorId: 0x1002 },
      ],
    }),
    ["Intel Iris Xe", "AMD"],
  );
});

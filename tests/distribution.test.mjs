import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import builder from "../electron-builder.cjs";
import { executable } from "../scripts/lib/source-desktop.mjs";
import policy from "../scripts/lib/rc71.cjs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  REPOSITORY,
  releaseTargets,
  compareVersions,
  releaseVersion,
  NODE_VERSION,
  runtimeAsset,
  resolveManifest,
  validateManifest,
} from "../scripts/lib/distribution.mjs";
import { runtimeEnv, verifyRuntime } from "../scripts/lib/managed-runtime.mjs";
const version = "1.2.0",
  prefix = `SIAAS-Personal-${version}-`,
  base = `https://github.com/${REPOSITORY}/releases/download/v${version}/`;
const spec = JSON.stringify({
  schemaVersion: 1,
  version,
  nodeVersion: NODE_VERSION,
});
const hash = (s) => createHash("sha256").update(s).digest("hex");
const assets = [
  {
    name: prefix + "source.zip",
    size: 100,
    digest: "sha256:" + "a".repeat(64),
    browser_download_url: base + prefix + "source.zip",
  },
  {
    name: prefix + "install.json",
    size: Buffer.byteLength(spec),
    digest: "sha256:" + hash(spec),
    browser_download_url: base + prefix + "install.json",
  },
];
const release = {
  tag_name: "v" + version,
  draft: false,
  prerelease: false,
  assets,
};
const request = async (url, options) => {
  assert(!options.headers.Authorization);
  if (url.endsWith("/releases/latest"))
    return new Response(JSON.stringify(release));
  if (url.endsWith("install.json")) return new Response(spec);
  if (url.endsWith("SHASUMS256.txt"))
    return new Response(
      ["win32", "darwin", "linux"]
        .flatMap((p) =>
          ["x64", "arm64"].map(
            (a) =>
              "b".repeat(64) + "  " + runtimeAsset(NODE_VERSION, p, a).name,
          ),
        )
        .join("\n"),
    );
  throw Error("Unexpected URL: " + url);
};
test("all six platforms resolve validated public assets without authentication", async () => {
  for (const platform of ["win32", "darwin", "linux"])
    for (const arch of ["x64", "arm64"]) {
      const m = await resolveManifest(platform, arch, request);
      assert.equal(validateManifest(m, platform, arch), m);
      assert.equal(m.runtime.version, NODE_VERSION);
    }
});
test("missing public release and unsupported platform have actionable errors", async () => {
  await assert.rejects(
    resolveManifest(
      "win32",
      "x64",
      async () => new Response("", { status: 404 }),
    ),
    (e) => e.status === 404 && /public stable/.test(e.message),
  );
  await assert.rejects(
    resolveManifest("linux", "ia32", request),
    (e) => e.status === 400,
  );
});
test("manifest rejects tampered URLs, hashes, sizes and runtime target", async () => {
  const m = await resolveManifest("linux", "x64", request);
  for (const changed of [
    { ...m, downloadUrl: "https://evil.test/a" },
    { ...m, sha256: "bad" },
    { ...m, size: 0 },
    { ...m, arch: "arm64" },
    { ...m, runtime: { ...m.runtime, url: "http://nodejs.org/x" } },
  ])
    assert.throws(() => validateManifest(changed, "linux", "x64"));
  await assert.rejects(
    resolveManifest("linux", "x64", async (u, o) =>
      u.endsWith("install.json") ? new Response(spec + " ") : request(u, o),
    ),
    /integrity/,
  );
});
test("child environment uses explicit runtime without changing global Node or NVM", () => {
  const source = {
    Path: "/global/bin",
    NODE_OPTIONS: "--require unsafe",
    NODE_PATH: "/global/modules",
    NVM_DIR: "/nvm",
    OTHER: "preserve",
  };
  const env = runtimeEnv("/managed/bin/node", source);
  assert.equal(env.SIAAS_SOURCE_NODE, "/managed/bin/node");
  assert(env.PATH.startsWith("/managed/bin"));
  assert.equal(env.NVM_DIR, "/nvm");
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(source.NODE_OPTIONS, "--require unsafe");
});
test("corrupt or missing runtime fails before executing it", async () => {
  const root = await mkdtemp(join(tmpdir(), "siaas-runtime-"));
  try {
    const node = join(root, "node");
    await writeFile(node, "not executable");
    await assert.rejects(
      verifyRuntime(
        {
          node,
          npm: node,
          version: NODE_VERSION,
          binarySha256: "0".repeat(64),
        },
        NODE_VERSION,
      ),
      /corrupted/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('explicit RC versions validate while stable discovery rejects prereleases',async()=>{
 assert(releaseVersion('1.1.0-rc.1'));assert(!releaseVersion('1.1.0-rc.01'));assert(!releaseVersion('../1.1.0'));
 assert.equal(compareVersions('1.1.0-rc.2','1.1.0-rc.1'),1);
 assert.equal(compareVersions('1.1.0','1.1.0-rc.2'),1);
 assert.equal(compareVersions('1.0.0','1.1.0-rc.1'),-1);
 const m=await resolveManifest('linux','x64',request);m.version='1.1.0-rc.1';m.name='SIAAS-Personal-'+m.version+'-source.zip';m.downloadUrl='https://github.com/'+REPOSITORY+'/releases/download/v'+m.version+'/'+m.name;assert.equal(validateManifest(m,'linux','x64'),m);
 await assert.rejects(resolveManifest('linux','x64',async(url,opts)=>url.endsWith('/releases/latest')?new Response(JSON.stringify({...release,tag_name:'v1.1.0-rc.1',prerelease:true})):request(url,opts)),/No valid stable/);
});

test("RC maintenance revisions preserve numeric ordering and stable isolation", () => {
  const versions = ["1.1.0-rc.7", "1.1.0-rc.7.0", "1.1.0-rc.7.1",
    "1.1.0-rc.7.2", "1.1.0-rc.7.2.1", "1.1.0-rc.7.10", "1.1.0-rc.8", "1.1.0-rc.9", "1.1.0-rc.9.1", "1.1.0"];
  for (const [i, version] of versions.entries()) {
    assert(releaseVersion(version));
    for (const [j, other] of versions.entries()) assert.equal(compareVersions(version, other), Math.sign(i-j));
  }
  for (const invalid of ["rc.7.01", "rc.07.1", "rc.7.", "rc.7.1.0", "rc.7.2.01", "rc.7.2.2", "rc.7../"]) {
    assert.equal(releaseVersion("1.1.0-"+invalid), false);
  }
});

test("RC7.1 has exactly two planned targets, legacy sources keep six", async () => {
  const version = "1.1.0-rc.7.1";
  assert.deepEqual(releaseTargets("1.1.0-rc.9.5"), ["linux-x64"]);
  assert.deepEqual(releaseTargets("1.1.0-rc.9.1"), ["linux-x64"]);
  assert.deepEqual(releaseTargets("1.1.0-rc.9"), ["win32-x64", "linux-x64"]);
  assert.deepEqual(releaseTargets("1.1.0-rc.8"), ["win32-x64", "linux-x64"]);
  assert.deepEqual(releaseTargets("1.1.0-rc.7.2.1"), ["win32-x64", "linux-x64"]);
  assert.deepEqual(releaseTargets("1.1.0-rc.7.2"), ["win32-x64", "linux-x64"]);
  assert.deepEqual(releaseTargets(version), ["win32-x64", "linux-x64"]);
  assert.equal(releaseTargets("1.1.0-rc.7").length, 6);
  for (const target of releaseTargets("1.1.0-rc.7")) {
    const [platform, arch] = target.split("-");
    const m = await resolveManifest(platform, arch, request);
    m.version = version;
    m.name = `SIAAS-Personal-${version}-source.zip`;
    m.downloadUrl = `https://github.com/${REPOSITORY}/releases/download/v${version}/${m.name}`;
    const check = () => validateManifest(m, platform, arch);
    if (releaseTargets(version).includes(target)) assert.equal(check(), m);
    else assert.throws(check, /platform/);
    for (const v of ["1.1.0-rc.8", "1.1.0-rc.9.1", "1.1.0-rc.9.5"]) {
      m.version = v;
      m.name = `SIAAS-Personal-${v}-source.zip`;
      m.downloadUrl = `https://github.com/${REPOSITORY}/releases/download/v${v}/${m.name}`;
      if (target === "linux-x64" || (v === "1.1.0-rc.8" && target === "win32-x64"))
        assert.equal(check(), m);
      else assert.throws(check, /platform/);
    }
  }
});

test("RC9 builder and isolated desktop launcher agree on application identity", async () => {
  assert.equal(builder.appId, "it.siaas.desktop.rc95");
  assert.equal(builder.productName, "SIAAS Personal RC9.5");
  assert.equal(builder.linux.executableName, "siaas-rc95");
  const home = await mkdtemp(join(tmpdir(), "rc9-identity-"));
  try {
    const source = join(home, policy.leaf, "versions", "candidate");
    const name = process.platform === "win32" ? builder.productName + ".exe"
      : process.platform === "darwin" ? join(builder.productName + ".app", "Contents", "MacOS", builder.productName)
      : builder.linux.executableName;
    const target = join(source, "dist", "unpacked", name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, "");
    assert.equal(executable(source), target);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

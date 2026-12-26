// Run with node --import tsx --test. Only disposable local identities.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { installation } from "./fixtures/rc91-retirement.mjs";
import { peerController } from "../src/lib/local/peer/controller.ts";
import { vault } from "../src/lib/local/peer/vault.ts";
import { identity } from "../src/lib/local/peer/oauth.ts";
import { token } from "../src/lib/local/inbound/proof.ts";
import {
  provision,
  publicIdentity,
} from "../src/lib/local/inbound/certificate.ts";

const origin = "http://127.0.0.1:19876";
Object.assign(process.env, {
  SIAAS_RUNTIME: "desktop",
  SIAAS_DESKTOP_ORIGIN: origin,
  SIAAS_DESKTOP_KEY: token(),
});
async function setup(t) {
  const home = mkdtempSync(join(tmpdir(), "n1-forget-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const a = installation(home),
    b = installation(home, true);
  for (const i of [a, b])
    writeFileSync(join(i.profile, "siaas.sqlite"), "", { mode: 0o600 });
  const { pem, fingerprint } = publicIdentity(provision(a.profile));
  const entry = {
    ...(await identity()),
    peer: token(),
    port: 17861,
    target: { instance: "primary", port: 8976, pem, fingerprint },
  };
  const { thumb } = entry;
  const store = vault(b.profile, b.id);
  const unrelated = vault(a.profile, a.id);
  unrelated.save({ ...entry, ...(await identity()) }, true);
  const original = unrelated.read();
  store.save(entry, true);
  const key = join(b.profile, "rc91-peer.key");
  const file = join(b.profile, "rc9-peer.sqlite");
  const client = () => {
    process.env.SIAAS_INSTALLATION_ID = b.id;
    const call = peerController({ directory: b.profile });
    delete process.env.SIAAS_INSTALLATION_ID;
    const request = new Request(origin, {
      method: "POST",
      headers: {
        host: new URL(origin).host,
        origin,
        "x-siaas-desktop-key": process.env.SIAAS_DESKTOP_KEY,
      },
    });
    return {
      status: () => call(request, { action: "peerStatus" }),
      forget: (value = thumb) =>
        call(request, { action: "peerForget", thumb: value, confirmed: true }),
    };
  };
  const db = new DatabaseSync(file);
  const history = token();
  db.prepare("INSERT INTO peer_keys SELECT owner,?,?,0 FROM peer").run(
    history,
    token(),
  );
  db.close();
  function verify(pending) {
    const sql = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal(
        sql.prepare("SELECT count(*) n FROM peer_removal").get().n,
        Number(pending),
      );
      assert.equal(sql.prepare("SELECT count(*) n FROM peer").get().n, 0);
      assert.equal(sql.prepare("SELECT sum(live) n FROM peer_keys").get().n, 0);
      assert.equal(
        sql
          .prepare("SELECT live FROM peer_keys WHERE thumb_hash=?")
          .get(history).live,
        0,
      );
      assert(JSON.stringify(unrelated.read()) === JSON.stringify(original));
    } finally {
      sql.close();
    }
  }
  function crash(boundary) {
    // Kill the child process at the filesystem call, without any production hook.
    const code = `
 import fs from "node:fs";
 import {createRequire,syncBuiltinESMExports} from "node:module";
 const unlink=fs.unlinkSync;
 fs.unlinkSync=path=>{
   if(path===${JSON.stringify(key)}){
     if(${JSON.stringify(boundary)}==="after")unlink(path);
     process.kill(process.pid,"SIGKILL");
   }
   return unlink(path);
 };
 syncBuiltinESMExports();
 const {peerController}=createRequire(import.meta.url)("./src/lib/local/peer/controller.ts");
 const origin=process.env.SIAAS_DESKTOP_ORIGIN;
 const request=new Request(origin,{method:"POST",headers:{host:new URL(origin).host,origin,"x-siaas-desktop-key":process.env.SIAAS_DESKTOP_KEY}});
 const peer=peerController({directory:process.env.SIAAS_DATA_DIR});
 await peer(request,{action:"peerForget",thumb:${JSON.stringify(thumb)},confirmed:true});`;
    const r = spawnSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", code],
      { env: { ...process.env, ...b.env }, encoding: "utf8", timeout: 10000 },
    );
    assert.equal(r.signal, "SIGKILL", r.stderr);
  }
  return { client, file, key, entry, store, verify, crash, b };
}
test("F3 busy before commitment preserves usable trust and normal removal retry", async (t) => {
  const { client, file, key, entry, store, verify } = await setup(t);
  const owner = client();
  assert.equal((await owner.status()).trust.thumb, entry.thumb);
  const before = readFileSync(key);
  const reader = new DatabaseSync(file, { readOnly: true });
  reader.exec("BEGIN; SELECT count(*) FROM sqlite_schema");
  try {
    await assert.rejects(owner.forget(), (e) => e.errcode === 5);
  } finally {
    reader.close();
  }
  assert(readFileSync(key).equals(before));
  assert(JSON.stringify(store.read()) === JSON.stringify(entry));
  assert.equal((await owner.status()).trust.thumb, entry.thumb);
  await owner.forget();
  assert.equal(store.read(), null);
  verify(false);
});
for (const boundary of ["before", "after"])
  test(
    "F3 process death " +
      boundary +
      " key unlink recovers through owner controls",
    async (t) => {
      const { client, key, store, verify, crash, b } = await setup(t);
      crash(boundary);
      verify(true);
      assert.equal(existsSync(key), boundary === "before");
      assert.throws(() => vault(b.profile, randomUUID()).read());
      await assert.rejects(client().forget(token()));
      if (boundary === "before") {
        renameSync(key, key + ".held");
        writeFileSync(key, "unrelated", { mode: 0o600 });
        await assert.rejects(client().status());
        assert.equal(readFileSync(key, "utf8"), "unrelated");
        renameSync(key + ".held", key);
        await client().forget();
      }
      assert.equal((await client().status()).trust, null);
      assert.equal(store.read(), null);
      assert(!existsSync(key));
      verify(false);
    },
  );

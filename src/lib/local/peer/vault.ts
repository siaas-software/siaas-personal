import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, isAbsolute } from "node:path";
import { privateStore } from "../profile-owner";
import { digest } from "../inbound/proof";

// The owner-only wrapping key lives outside SQLite. Windows additionally
// wraps it under the current user. No key material in process arguments.
function wrap(bytes: Buffer, seal: boolean) {
  if (process.platform !== "win32") return bytes;
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) throw Error();
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$b=[Convert]::FromBase64String([Console]::ReadLine())",
    "$v=[Security.Cryptography.ProtectedData]::" +
      (seal ? "Protect" : "Unprotect") +
      "($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Write([Convert]::ToBase64String($v))",
  ].join("\n");
  const result = spawnSync(
    join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    {
      input: bytes.toString("base64") + "\n",
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 16384,
    },
  );
  if (result.status !== 0 || !result.stdout.length) throw Error();
  return Buffer.from(result.stdout.toString(), "base64");
}
function readKey(path: string) {
  const before = lstatSync(path, { bigint: true });
  if (!before.isFile() || realpathSync.native(path) !== path) throw Error();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const st = fstatSync(fd, { bigint: true });
    if (
      !st.isFile() ||
      st.ino !== before.ino ||
      st.dev !== before.dev ||
      st.nlink !== 1n ||
      st.size > 8192n ||
      (process.getuid &&
        (st.uid !== BigInt(process.getuid()) || st.mode & 0o077n))
    )
      throw Error();
    return wrap(readFileSync(fd), false);
  } finally {
    closeSync(fd);
  }
}

export function vault(directory: string, installation: string) {
  const identity = lstatSync(join(directory, "siaas.sqlite"), { bigint: true });
  if (!installation || !identity.isFile() || identity.nlink !== 1n)
    throw Error();
  const owner = digest(
    JSON.stringify([
      "siaas-peer-v1",
      installation,
      directory,
      String(identity.dev),
      String(identity.ino),
    ]),
  );
  const file = join(directory, "rc91-peer.key");
  function run<T>(fn: (sql: ReturnType<typeof privateStore>) => T) {
    const now = lstatSync(join(directory, "siaas.sqlite"), { bigint: true });
    if (
      !now.isFile() ||
      now.nlink !== 1n ||
      now.ino !== identity.ino ||
      now.dev !== identity.dev
    )
      throw Error();
    const sql = privateStore(directory, "peer", true);
    try {
      sql.exec(
        "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS peer(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT NOT NULL,box BLOB NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS peer_keys(owner TEXT NOT NULL, thumb_hash TEXT PRIMARY KEY, destination TEXT NOT NULL, live INTEGER NOT NULL CHECK(live IN (0,1))) STRICT",
      );
      return fn(sql);
    } finally {
      sql.close();
    }
  }
  function row(sql: ReturnType<typeof privateStore>) {
    const r = sql.prepare("SELECT owner,box FROM peer WHERE id=1").get();
    if (r && r.owner !== owner) throw Error();
    return r;
  }
  return {
    read(): unknown {
      return run((sql) => {
        const r = row(sql);
        if (!r) {
          if (lstatSync(file, { throwIfNoEntry: false })) throw Error();
          return null;
        }
        const box = Buffer.from(r.box as Uint8Array),
          key = readKey(file);
        try {
          const decipher = createDecipheriv(
            "aes-256-gcm",
            key,
            box.subarray(0, 12),
          );
          decipher.setAAD(Buffer.from(owner));
          decipher.setAuthTag(box.subarray(12, 28));
          return JSON.parse(
            Buffer.concat([
              decipher.update(box.subarray(28)),
              decipher.final(),
            ]).toString(),
          );
        } finally {
          key.fill(0);
        }
      });
    },
    save<T extends { thumb: string; peer: string }>(value: T, create = false) {
      run((sql) => {
        if (!!row(sql) === create) throw Error();
        const key = create ? randomBytes(32) : readKey(file);
        try {
          if (create)
            writeFileSync(file, wrap(key, true), {
              mode: 0o600,
              flag: "wx",
              flush: true,
            });
          const iv = randomBytes(12),
            cipher = createCipheriv("aes-256-gcm", key, iv);
          cipher.setAAD(Buffer.from(owner));
          const body = Buffer.concat([
            cipher.update(JSON.stringify(value)),
            cipher.final(),
          ]);
          // A local forget must not erase the evidence needed to find an
          // outstanding registration during offline installation maintenance.
          // Keep only digests of public identifiers, never the proof key.
          sql.exec("BEGIN IMMEDIATE");
          if (!!row(sql) === create) throw Error();
          sql
            .prepare("INSERT OR REPLACE INTO peer_keys VALUES(?,?,?,1)")
            .run(owner, digest(value.thumb), value.peer);
          sql
            .prepare("INSERT OR REPLACE INTO peer VALUES(1,?,?)")
            .run(owner, Buffer.concat([iv, cipher.getAuthTag(), body]));
          sql.exec("COMMIT");
        } finally {
          key.fill(0);
        }
      });
    },
    forget() {
      run((sql) => {
        row(sql);
        const st = lstatSync(file, { throwIfNoEntry: false });
        if (st) {
          if (
            !st.isFile() ||
            st.nlink !== 1 ||
            realpathSync.native(file) !== file ||
            (process.getuid && st.uid !== process.getuid())
          )
            throw Error();
          unlinkSync(file);
        }
        sql.exec(
          "BEGIN IMMEDIATE; UPDATE peer_keys SET live=0; DELETE FROM peer; COMMIT",
        );
      });
    },
  };
}

import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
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
  return checkedKey(path, (bytes) => wrap(bytes, false));
}
function checkedKey<T>(
  path: string,
  use: (bytes: Buffer, fileId: string) => T,
) {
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
    return use(readFileSync(fd), [st.dev, st.ino].join(":"));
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
      sql.exec(
        "PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS peer_removal(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT NOT NULL,thumb_hash TEXT,key_id TEXT) STRICT",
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
  type Store = ReturnType<typeof privateStore>;
  function keyId() {
    if (!lstatSync(file, { throwIfNoEntry: false })) return null;
    return checkedKey(file, (bytes, fileId) => {
      try {
        return [fileId, createHash("sha256").update(bytes).digest("hex")].join(
          ":",
        );
      } finally {
        bytes.fill(0);
      }
    });
  }
  function intent(sql: Store) {
    return sql
      .prepare("SELECT owner,thumb_hash,key_id FROM peer_removal WHERE id=1")
      .get();
  }
  function exclude(sql: Store) {
    if (sql.prepare("PRAGMA journal_mode").get()?.journal_mode !== "delete")
      throw Error();
    sql.exec("BEGIN EXCLUSIVE");
  }
  function finish(sql: Store, expected?: string | null) {
    if (!intent(sql)) return false;
    exclude(sql);
    const pending = intent(sql);
    if (
      !pending ||
      pending.owner !== owner ||
      (expected !== undefined &&
        pending.thumb_hash !== (expected === null ? null : digest(expected))) ||
      row(sql) ||
      sql.prepare("SELECT 1 FROM peer_keys WHERE live=1").get()
    )
      throw Error();
    const id = keyId();
    if (id !== null) {
      if (id !== pending.key_id) throw Error();
      unlinkSync(file);
    }
    if (
      keyId() !== null ||
      sql.prepare("DELETE FROM peer_removal WHERE id=1 AND owner=?").run(owner)
        .changes !== 1
    )
      throw Error();
    sql.exec("COMMIT");
    return true;
  }
  return {
    resumeForget(thumb: string | null) {
      return run((sql) => finish(sql, thumb));
    },
    read(): unknown {
      return run((sql) => {
        // Ordinary status after restart reconciles a committed decision only.
        finish(sql);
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
        sql.exec("BEGIN IMMEDIATE");
        if (intent(sql) || !!row(sql) === create) throw Error();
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
    forget(thumb: string | null) {
      run((sql) => {
        // A competing retirement reader must fail this decision before
        // either the usable box or its key can be lost.
        exclude(sql);
        if (intent(sql)) throw Error();
        const current = row(sql);
        const live = sql
          .prepare("SELECT owner,thumb_hash FROM peer_keys WHERE live=1")
          .all();
        if (live.length > 1 || live.some((k) => k.owner !== owner))
          throw Error();
        const target = thumb === null ? null : digest(thumb);
        if (target !== null && (!current || live[0]?.thumb_hash !== target))
          throw Error();
        sql
          .prepare("INSERT INTO peer_removal VALUES(1,?,?,?)")
          .run(owner, target, keyId());
        sql
          .prepare("UPDATE peer_keys SET live=0 WHERE owner=? AND live=1")
          .run(owner);
        sql.prepare("DELETE FROM peer WHERE id=1 AND owner=?").run(owner);
        sql.exec("COMMIT");
        // A crash on either side of unlink leaves the same durable intent.
        finish(sql, thumb);
      });
    },
  };
}

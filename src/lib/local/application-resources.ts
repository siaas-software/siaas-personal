import { randomUUID } from "node:crypto";
import {
  basename,
  dirname,
  extname,
  relative,
  isAbsolute,
  resolve,
  sep,
} from "node:path";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { FILE_EXTENSIONS, MAX_FILE_BYTES } from "../catalog";
import { LOCAL_USER_ID } from "../runtime";
import { deny, type Effect, type Picked } from "./application-policy";
import type { LocalDatabase } from "./database";
import { connectFolder, fingerprint, privateInstallation, saveImportedFile } from "./knowledge";
function inside(root: string, path: string) {
  const child = relative(root, path);
  return child !== ".." && !child.startsWith(".." + sep) && !isAbsolute(child);
}
function verify(db: LocalDatabase, p: Picked) {
  const { path, root } = p;
  const profile = realpathSync(db.directory);
  if (
    !isAbsolute(path) ||
    !isAbsolute(root) ||
    /[\x00-\x1f]/.test(path) ||
    (process.platform === "win32" &&
      (!/^[A-Za-z]:[\\/]/.test(path) || path.slice(2).includes(":")))
  )
    deny();
  for (let part = path; ; part = dirname(part)) {
    if (lstatSync(part).isSymbolicLink()) deny();
    if (dirname(part) === part) break;
  }
  if (
    !isAbsolute(root) ||
    !isAbsolute(path) ||
    resolve(path) !== path ||
    resolve(root) !== root ||
    realpathSync(root) !== root ||
    realpathSync(path) !== path ||
    !inside(root, path) ||
    privateInstallation(path) ||
    inside(profile, path) ||
    inside(path, profile)
  )
    deny();
  const stat = lstatSync(path, { bigint: true });
  if (
    !lstatSync(root).isDirectory() ||
    !stat.ino ||
    (process.platform !== "win32" && stat.uid !== BigInt(process.getuid!())) ||
    (p.rootIno !== undefined &&
      (p.rootIno !== lstatSync(root, { bigint: true }).ino ||
        p.rootDev !== lstatSync(root, { bigint: true }).dev)) ||
    stat.dev !== p.dev ||
    stat.ino !== p.ino ||
    (p.kind === "folder"
      ? !stat.isDirectory()
      : !stat.isFile() || stat.nlink !== 1n)
  )
    deny();
}
// The trusted host supplies a destination-local selection. No caller path or original deletion.
export function attachPicked(
  db: LocalDatabase,
  assistant: string,
  { guard, pick }: Effect,
) {
  if (!pick) deny();
  const p = pick;
  const recheck = () => {
    guard();
    verify(db, p);
  };
  recheck();
  if (p.kind === "folder") {
    const { source } = connectFolder(
      db,
      assistant,
      p.path,
      false,
      undefined,
      recheck,
    );
    if (!source || source.status !== "connected") deny();
    return { id: String(source.id) };
  }
  if (!p.digest) deny();
  const { title, kind, bytes } = localFile(p);
  const id = randomUUID();
  const result = saveImportedFile(db, id, bytes, () => {
    recheck();
    if (
      Number(
        db.sql
          .prepare("SELECT count(*) n FROM documents WHERE assistant_id=?")
          .get(assistant)?.n,
      ) >= 100
    )
      deny();
    const draft = db.put("documents", {
      id,
      assistant_id: assistant,
      tenant_id: LOCAL_USER_ID,
      title,
      kind,
      byte_size: bytes.length,
      storage_path: db.managedPath(assistant, id, title, kind),
    });
    return db.documentRevision(draft);
  });
  if (result.duplicate) deny();
  return { id };
}

function localFile(p: Picked) {
  const title = basename(p.path),
    kind = extname(title).slice(1).toLowerCase();
  if (
    p.kind !== "file" ||
    !FILE_EXTENSIONS.includes(kind) ||
    title.length > 180
  )
    deny();
  const fd = openSync(
    p.path,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  let bytes: Buffer;
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (
      !stat.isFile() ||
      stat.dev !== p.dev ||
      stat.ino !== p.ino ||
      stat.nlink !== 1n ||
      stat.size < 1n ||
      stat.size > BigInt(MAX_FILE_BYTES)
    )
      deny();
    bytes = Buffer.alloc(Number(stat.size));
    for (let offset = 0; offset < bytes.length;) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!n) deny();
      offset += n;
    }
    if (
      (p.digest !== undefined && fingerprint(bytes) !== p.digest) ||
      readSync(fd, Buffer.alloc(1), 0, 1, null)
    )
      deny();
  } finally {
    closeSync(fd);
  }

  return { title, kind, bytes };
}

// Only an authenticated Settings request supplies paths. Opaque IDs are issued
// by the host and never resolved from an MCP-supplied filename.
export function captureSelection(
  db: LocalDatabase,
  path: string,
  root: string,
  kind: Picked["kind"],
): Picked {
  if (
    !isAbsolute(root) ||
    !isAbsolute(path) ||
    !inside(root, path) ||
    resolve(path) !== path ||
    resolve(root) !== root ||
    (process.platform === "win32" &&
      [root, path].some(
        (x) => !/^[A-Za-z]:[\\/]/.test(x) || x.slice(2).includes(":"),
      ))
  )
    deny();
  const stat = lstatSync(path, { bigint: true }),
    base = lstatSync(root, { bigint: true });
  const pick = {
    path,
    root,
    kind,
    dev: stat.dev,
    ino: stat.ino,
    rootDev: base.dev,
    rootIno: base.ino,
  };
  verify(db, pick);
  if (kind === "folder") return pick;
  const digest = fingerprint(localFile(pick).bytes);
  verify(db, pick);
  return { ...pick, digest };
}

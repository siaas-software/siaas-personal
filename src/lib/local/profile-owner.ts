import { DatabaseSync } from "node:sqlite";
import { closeSync, lstatSync, openSync, realpathSync } from "node:fs";
import { join } from "node:path";

// Use the verified installation directory, never a caller-selected filename.
export function privateStore(
  directory: string,
  name: "owner" | "authorization" | "peer",
  create: boolean,
) {
  const file = join(directory, "rc9-" + name + ".sqlite");
  if (realpathSync.native(directory) !== directory)
    throw Error("Invalid profile");
  if (create && !lstatSync(file, { throwIfNoEntry: false })) {
    closeSync(openSync(file, "wx", 0o600));
  }
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const info = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (!info && suffix) continue;
    if (
      !info?.isFile() ||
      info.nlink !== 1 ||
      (process.platform !== "win32" &&
        ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()))
    )
      throw Error("Private store unavailable");
  }
  return new DatabaseSync(file);
}

// Keep an independent SQLite write lock for the process lifetime. No PID
// guessing or timeout-based takeover. Process death releases the lock.
export function claimProfile(directory: string) {
  const owner = privateStore(directory, "owner", true);
  try {
    owner.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
  } catch {
    owner.close();
    throw Error("Profile already in use");
  }
  return () => owner.close();
}

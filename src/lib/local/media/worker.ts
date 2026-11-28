import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import type { LocalDatabase } from "../database";

function startTime(pid: number) {
  try {
    const line = readFileSync("/proc/" + pid + "/stat", "utf8");
    // comm (field 2) can contain spaces and closing parentheses.
    const start = line.slice(line.lastIndexOf(")") + 2).split(" ")[19];
    if (!/^\d+$/.test(start)) throw new Error("Unknown worker identity.");
    return start;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}
function prepare(db: LocalDatabase, claim: boolean) {
  const root = join(db.directory, "media-staging");
  if (!claim && !existsSync(root)) return;
  const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  const ns = readlinkSync("/proc/self/ns/pid").match(/^pid:\[(\d+)\]$/)?.[1];
  if (!ns || !/^[a-f0-9-]{36}$/.test(boot))
    throw new Error("Media worker identity unavailable.");
  return db.transaction(() => {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const owner = /^([a-f0-9-]{36})_(\d+)_(\d+)_(\d+)_([a-f0-9-]{36})$/.exec(
        entry.name,
      );
      if (!entry.isDirectory() || !owner) continue;
      if (
        owner[1] !== boot ||
        (owner[2] === ns && startTime(Number(owner[3])) !== owner[4])
      ) {
        rmSync(join(root, entry.name), { recursive: true, force: true });
      } else if (claim) throw new Error("Media worker already active.");
    }
    if (claim) {
      const start = startTime(process.pid);
      if (!start) throw new Error("Media worker identity unavailable.");
      const path = join(
        root,
        [boot, ns, process.pid, start, randomUUID()].join("_"),
      );
      mkdirSync(path, { mode: 0o700 });
      return path;
    }
  });
}
export function claimMediaStaging(db: LocalDatabase) {
  if (process.platform !== "linux")
    throw new Error("Unsupported media worker platform.");
  return prepare(db, true)!;
}
export function cleanMediaStaging(db: LocalDatabase) {
  if (process.platform === "linux") prepare(db, false);
}
// Linux exec chain keeps a single child PID. Limits continue to apply after parent exit.
export const guardedWorker = "/usr/bin/setpriv";
export const mediaProfiles = {
  ffmpeg: { addressSpaceBytes: 1610612736, cpuSeconds: 40, wallMs: 30000 },
  sdxsCpu: { addressSpaceBytes: 4831838208, cpuSeconds: 100, wallMs: 90000 },
} as const;
export function workerArgs(
  profile: keyof typeof mediaProfiles,
  binary: string,
  args: string[],
) {
  const limits = mediaProfiles[profile];
  return [
    "--pdeathsig",
    "KILL",
    "--",
    "/usr/bin/prlimit",
    "--as=" + limits.addressSpaceBytes,
    "--cpu=" + limits.cpuSeconds,
    "--fsize=8388608",
    "--core=0",
    "--",
    binary,
    ...args,
  ];
}

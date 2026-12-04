import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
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
export function windowsQualificationRequested() {
  return (
    process.platform === "win32" &&
    process.arch === "x64" &&
    process.env.SIAAS_RC7_VULKAN_QUALIFICATION === "1"
  );
}

// Apply the ACL when creating the root. Child staging directories inherit it.
const secureDirectory = `
$ErrorActionPreference='Stop'
$p=$env:SIAAS_STAGING_PATH
$owner=[Security.Principal.WindowsIdentity]::GetCurrent().User
$acl=New-Object Security.AccessControl.DirectorySecurity
$acl.SetOwner($owner)
$acl.SetAccessRuleProtection($true,$false)
$rule=New-Object Security.AccessControl.FileSystemAccessRule($owner,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
$acl.AddAccessRule($rule)
$dir=[IO.Directory]::CreateDirectory($p,$acl)
for($part=$dir;$part;$part=$part.Parent) {
  if ($part.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Reparse point'}
}
$actual=$dir.GetAccessControl()
if (!$actual.AreAccessRulesProtected -or $actual.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $owner.Value) {throw 'Private directory required'}
$rules=$actual.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
if ($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $owner.Value -or $rules[0].AccessControlType -ne 'Allow' -or $rules[0].InheritanceFlags -ne $rule.InheritanceFlags -or $rules[0].FileSystemRights -ne $rule.FileSystemRights) {throw 'Unsafe directory permissions'}
`;
export function ensurePrivateDirectory(path: string) {
  if (process.platform !== "win32") {
    mkdirSync(path, { recursive: true, mode: 0o700 });
  } else {
    const system = process.env.SystemRoot;
    if (!system || !isAbsolute(system))
      throw new Error("System directory unavailable.");
    execFileSync(
      join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(secureDirectory, "utf16le").toString("base64"),
      ],
      {
        env: {
          NODE_ENV: "production",
          SystemRoot: system,
          SIAAS_STAGING_PATH: path,
        },
        timeout: 10000,
        windowsHide: true,
        stdio: "ignore",
      },
    );
  }
  if (realpathSync.native(path) !== path)
    throw new Error("Unsafe media directory.");
}
function windowsStaging(db: LocalDatabase, claim: boolean) {
  const root = join(db.directory, "media-staging-windows");
  if (!claim && !existsSync(root)) return;
  return db.transaction(() => {
    ensurePrivateDirectory(root);
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const owner = /^([1-9]\d*)_([0-9a-f-]{36})$/.exec(entry.name);
      if (!entry.isDirectory() || !owner)
        throw new Error("Unexpected media staging entry.");
      try {
        process.kill(Number(owner[1]), 0);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
        rmSync(join(root, entry.name), { recursive: true, force: true });
        continue;
      }
      // A reused PID keeps the lock closed until its ownership is unambiguous.
      if (claim) throw new Error("Media worker already active.");
    }
    if (claim) {
      const path = join(root, process.pid + "_" + randomUUID());
      mkdirSync(path);
      return path;
    }
  });
}
export function claimMediaStaging(db: LocalDatabase) {
  if (windowsQualificationRequested()) return windowsStaging(db, true)!;
  if (process.platform !== "linux")
    throw new Error("Unsupported media worker platform.");
  return prepare(db, true)!;
}
export function cleanMediaStaging(db: LocalDatabase) {
  if (process.platform === "linux") prepare(db, false);
  if (process.platform === "win32") windowsStaging(db, false);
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

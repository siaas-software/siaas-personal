import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

const codes = new Set([
  "EPERM",
  "EBUSY",
  "EACCES",
  "ENOENT",
  "ENOTEMPTY",
  "EEXIST",
  "EINVAL",
  "ENOSPC",
  "EIO",
  "EINTEGRITY",
  "ETIMEDOUT",
  "ECONNRESET",
  "ENOTFOUND",
  "ERR_ASSERTION",
  "ERR_ELECTRON_BUILDER_CANNOT_EXECUTE",
  "ERR_INVALID_CONFIGURATION",
  "EPIPE",
  "EXDEV",
  "EISDIR",
  "ENOTDIR",
  "EMFILE",
  "ENAMETOOLONG",
  "EROFS",
  "ERR_STREAM_PREMATURE_CLOSE",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "SELF_SIGNED_CERT_IN_CHAIN",
]);
const calls = new Set([
  "rename",
  "scandir",
  "readdir",
  "open",
  "read",
  "write",
  "unlink",
  "copyfile",
  "lstat",
  "stat",
  "realpath",
  "rmdir",
  "mkdir",
  "chmod",
  "spawn",
  "connect",
  "getaddrinfo",
]);
const phases = new Set([
  "setup",
  "download",
  "extract",
  "copy",
  "verify-copy",
  "package",
  "cleanup",
]);
export function diagnostic(phase, error) {
  return [
    "RC8_PACKAGE",
    phases.has(phase) ? phase : "unknown",
    codes.has(error?.code) ? error.code : "UNKNOWN",
    calls.has(error?.syscall) ? error.syscall : "unknown",
  ].join(" ");
}

export function readDiagnostic(dir) {
  try {
    const path = join(dir, "rc8-packaging-error.txt");
    const s = lstatSync(path);
    if (!s.isFile() || s.nlink !== 1 || s.size > 128) return null;
    const msg = readFileSync(path, "utf8");
    const [, phase, code, syscall] = msg.split(" ");
    return diagnostic(phase, { code, syscall }) === msg ? msg : null;
  } catch {
    return null;
  }
}

// Fixed X.509 v3 leaf. No CSR, external names, CA capability or signing API.
// Node/OpenSSL owns all key generation, signing, parsing and verification.
import {
  generateKeyPairSync,
  randomBytes,
  sign,
  X509Certificate,
  createPrivateKey,
} from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

function der(tag: number, ...parts: Buffer[]) {
  const b = Buffer.concat(parts),
    n = b.length;
  if (n > 65535) throw Error();
  return Buffer.concat([
    Buffer.from([
      tag,
      ...(n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255]),
    ]),
    b,
  ]);
}
const seq = (...p: Buffer[]) => der(0x30, ...p);
const hex = (s: string) => Buffer.from(s, "hex");
function time(ms: number) {
  const s = new Date(ms).toISOString().slice(0, 19).replace(/[-T:]/g, "") + "Z";
  const utc = s.startsWith("20") && s.slice(0, 4) < "2050";
  return der(utc ? 23 : 24, Buffer.from(utc ? s.slice(2) : s));
}
function issueLeaf() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const algorithm = seq(hex("06082a8648ce3d040302")); // ecdsa-with-SHA256
  const name = seq(
    der(49, seq(hex("0603550403"), der(12, Buffer.from("SIAAS Personal")))),
  );
  const now = Date.now();
  const tbs = seq(
    hex("a003020102"),
    der(2, hex("01"), randomBytes(16)),
    algorithm,
    name,
    seq(time(now - 60000), time(now + 90 * 86400000)),
    name,
    publicKey.export({ format: "der", type: "spki" }),
    der(
      163,
      seq(
        seq(hex("0603551d130101ff04023000")), // critical basicConstraints CA=false
        seq(hex("0603551d0f0101ff040403020780")), // digitalSignature only
        seq(hex("0603551d25040c300a06082b06010505070301")), // serverAuth
        seq(hex("0603551d110408300687047f000001")), // iPAddress 127.0.0.1
      ),
    ),
  );
  const cert = new X509Certificate(
    seq(tbs, algorithm, der(3, hex("00"), sign("sha256", tbs, privateKey))),
  );
  const key = privateKey.export({ type: "pkcs8", format: "der" });
  validate(cert, key);
  return { cert: cert.toString(), key };
}
function validate(cert: X509Certificate, key: Buffer) {
  if (
    cert.ca ||
    cert.subjectAltName !== "IP Address:127.0.0.1" ||
    !cert.checkIP("127.0.0.1") ||
    cert.keyUsage?.join() !== "1.3.6.1.5.5.7.3.1" ||
    !(
      cert.validFromDate.getTime() <= Date.now() &&
      Date.now() < cert.validToDate.getTime()
    ) ||
    !cert.verify(cert.publicKey) ||
    !cert.checkPrivateKey(
      createPrivateKey({ key, format: "der", type: "pkcs8" }),
    )
  )
    throw Error();
}
function location(directory: string) {
  const dir = lstatSync(directory);
  if (
    !dir.isDirectory() ||
    realpathSync.native(directory) !== directory ||
    (process.platform !== "win32" &&
      (dir.uid !== process.getuid?.() || dir.mode & 0o022))
  )
    throw Error();
  return join(directory, "rc9-listener.key");
}
export function provision(directory: string) {
  const path = location(directory),
    tmp = path + "." + randomBytes(16).toString("hex");
  const { cert, key } = issueLeaf();
  try {
    const fd = openSync(tmp, "wx", 0o600);
    try {
      try {
        writeFileSync(fd, key);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, path);
    } catch (e) {
      unlinkSync(tmp);
      throw e;
    }
    return cert;
  } finally {
    key.fill(0);
  }
}
export function publicIdentity(pem: string) {
  const cert = new X509Certificate(pem);
  return {
    pem: cert.toString(),
    fingerprint: cert.fingerprint256,
    expires: cert.validToDate.getTime(),
  };
}
export function serverIdentity(directory: string, pem: string) {
  const file = location(directory),
    before = lstatSync(file);
  if (!before.isFile() || realpathSync.native(file) !== file) throw Error();
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const st = fstatSync(fd);
    if (
      !st.isFile() ||
      st.dev !== before.dev ||
      st.ino !== before.ino ||
      st.nlink !== 1 ||
      st.size > 512 ||
      (process.platform !== "win32" &&
        (st.uid !== process.getuid?.() || st.mode & 0o077))
    )
      throw Error();
    const raw = readFileSync(fd);
    try {
      const cert = new X509Certificate(pem);
      validate(cert, raw);
      const key = createPrivateKey({
        key: raw,
        format: "der",
        type: "pkcs8",
      }).export({ format: "pem", type: "pkcs8" });
      return {
        cert: pem,
        key,
        from: cert.validFromDate.getTime(),
        until: cert.validToDate.getTime(),
      };
    } finally {
      raw.fill(0);
    }
  } finally {
    closeSync(fd);
  }
}

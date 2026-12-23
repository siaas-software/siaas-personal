// RC9.1 only. Direct recovery has its own authenticated admission before binding.
const fs = require("node:fs");
const { join, dirname, resolve, basename, isAbsolute } = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const version = "1.1.0-rc.9.1",
  runtimeVersion = "24.24.0";
const leaf = ".siaas-personal-" + version;
const reject = () => {
  throw Error(
    "RC9.1 requires a fresh, private installation and its bound profile. Explicit recovery required.",
  );
};
// This is an RC desktop support boundary, not a sandbox bypass.
function ubuntu2204(text) {
  const values = { ID: [], VERSION_ID: [] };
  for (const line of text.split("\n")) {
    const i = line.indexOf("=");
    if (i < 0) continue;
    const key = line.slice(0, i);
    if (Object.hasOwn(values, key)) values[key].push(line.slice(i + 1));
  }
  return values.ID.length === 1 && values.VERSION_ID.length === 1 &&
    ["ubuntu", '"ubuntu"'].includes(values.ID[0]) &&
    ["22.04", '"22.04"'].includes(values.VERSION_ID[0]);
}
function requireLinuxDesktop() {
  if (process.platform !== "linux") return;
  let admitted = false;
  try {
    admitted = process.arch === "x64" && ubuntu2204(fs.readFileSync("/etc/os-release", "utf8"));
  } catch { /* Missing or unreadable identity is not supported. */ }
  if (!admitted) throw Error("RC9.1 Linux desktop requires Ubuntu 22.04 x64 with a working Chromium sandbox.");
}
function present(path) {
  try {
    fs.lstatSync(path);
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}
function identity(path, file = false) {
  if (
    !path ||
    !isAbsolute(path) ||
    path !== resolve(path) ||
    /[\r\n%]/.test(path)
  )
    reject();
  const st = fs.lstatSync(path, { bigint: true });
  if (file ? !st.isFile() || st.nlink !== 1n : !st.isDirectory()) reject();
  for (let p = path; ; p = dirname(p)) {
    if (fs.lstatSync(p).isSymbolicLink() || fs.realpathSync.native(p) !== p)
      reject();
    if (dirname(p) === p) break;
  }
  if (
    process.getuid &&
    (st.uid !== BigInt(process.getuid()) || st.mode & 0o022n)
  )
    reject();
  return String(st.dev) + ":" + String(st.ino);
}
function record(path) {
  identity(path, true);
  if (fs.statSync(path).size > 65536) reject();
  return JSON.parse(fs.readFileSync(path, "utf8"));
}
function write(path, data) {
  fs.writeFileSync(path, JSON.stringify(data), { mode: 0o600, flag: "wx" });
}
const secondaryLeaf = leaf + "-secondary";
function slot(root) {
  if (basename(root) === leaf) return "primary";
  if (basename(root) === secondaryLeaf) return "secondary";
  reject();
}
// Bind to the Windows SID, including local and domain users with the same name.
// Pass paths as data. Never load a user PowerShell profile or change policy.
function account(root, profile) {
  if (process.getuid) return String(process.getuid());
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) reject();
  const host = join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = [
    "$ErrorActionPreference='Stop'",
    "$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    "foreach($p in @($env:RC91_ROOT,$env:RC91_PROFILE)){",
    "if (((Get-Item -Force -LiteralPath $p).Attributes -band [IO.FileAttributes]::ReparsePoint) -or",
    "((Get-Acl -LiteralPath $p).GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid)){exit 1}}",
    "$sid",
  ].join("\n");
  const result = require("node:child_process").spawnSync(host,
    ["-NoLogo","-NoProfile","-NonInteractive","-Command",script],
    { encoding: "utf8", windowsHide: true, timeout: 5000,
      env: {SystemRoot:system, RC91_ROOT:root, RC91_PROFILE:profile} });
  const sid = result.stdout?.trim();
  if (result.status !== 0 || !/^S-1-\d+(?:-\d+)+$/.test(sid)) reject();
  return sid;
}
function scratch(root) {
  const temp = join(root, "runtime-temp");
  if (!present(temp)) {
    try { fs.mkdirSync(temp, { mode: 0o700 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  identity(temp);
  if (process.getuid && (fs.statSync(temp).mode & 0o077)) reject();
  return { TEMP: temp, TMP: temp, TMPDIR: temp };
}
function rootPath(root) {
  if (!["win32", "linux"].includes(process.platform) || process.arch !== "x64" ||
      !/^(x86_64|amd64)$/i.test(require("node:os").machine())) reject();
  if (!root || ![leaf, secondaryLeaf].includes(basename(root)) || resolve(root) !== root) reject();
  const parent = dirname(root);
  identity(parent);
  for (let p = parent; dirname(p) !== p; p = dirname(p)) {
    if (
      [
        "current.json",
        "cli-owner.json",
        "telemetry.sqlite",
        "telemetry.sqlite-wal",
        "telemetry.sqlite-shm",
        "siaas.sqlite",
        ".rc71-owner.json",
        leaf, secondaryLeaf,
      ].some((n) => !(p === parent && (n === leaf || n === secondaryLeaf)) && present(join(p, n)))
    )
      reject();
  }
}
function directRoot(root) {
  rootPath(root);
  if (root !== join(require("node:os").userInfo().homedir, basename(root))) reject();
}
function claim(root, cli) {
  directRoot(root);
  if (cli) {
    if (process.platform !== "linux") reject();
    const owner = record(join(root, "cli-owner.json"));
    identity(join(root, ".cli-lock"));
    if (
      owner.root !== root ||
      owner.channel !== "candidate" ||
      owner.protocol !== "siaas.personal.first-party-m2" ||
      owner.schemaVersion !== 1 ||
      !/^[0-9a-f]{64}$/.test(owner.attempt || "") ||
      owner.attempt !== process.env.SIAAS_RC71_ATTEMPT
    )
      reject();
    delete process.env.SIAAS_RC71_ATTEMPT;
  } else fs.mkdirSync(root, { mode: 0o700 });
  const proof = { id: randomUUID(), root, rootId: identity(root), version };
  pending(proof);
  return proof;
}
function pending(proof) {
  const { root, rootId } = proof;
  if (identity(root) !== rootId) reject();
  for (const name of [
    "current.json",
    "profile",
    "versions",
    "launch-rc.sh",
    "launch-rc.cmd",
    "runtime-path",
    "source-manager.mjs",
    "instance.json",
  ])
    if (present(join(/* turbopackIgnore: true */ root, name))) reject();
}
function runtime(root, item) {
  const r = item.runtime;
  const dir = join(
    root,
    "runtimes",
    "node-v" + runtimeVersion + "-" + process.platform + "-" + process.arch,
  );
  const win = process.platform === "win32";
  if (
    !r ||
    r.version !== runtimeVersion ||
    r.folder !== dir ||
    r.node !== join(dir, win ? "node.exe" : "bin/node") ||
    r.npm !==
      join(
        dir,
        win
          ? "node_modules/npm/bin/npm-cli.js"
          : "lib/node_modules/npm/bin/npm-cli.js",
      ) ||
    !/^[0-9a-f]{64}$/.test(r.binarySha256)
  )
    reject();
  identity(r.node, true);
  identity(r.npm, true);
}
// Bind the exact packaged service to the existing current/owner receipt.
// Both installer paths call this before publishing either half of the pair.
function seal(root, item) {
  const dist = join(root, "versions", item.folder, "dist");
  identity(dist);
  const folders = fs.readdirSync(dist, { withFileTypes: true })
    .filter(e => e.isDirectory() && /^[a-z0-9-]*unpacked$/.test(e.name));
  if (folders.length !== 1) reject();
  const directory = folders[0].name;
  const entry = join(dist, directory, "resources", "server", "headless.cjs");
  identity(entry, true);
  const length = fs.statSync(entry).size;
  if (!length || length > 16 * 1024 * 1024) reject();
  item.headless = {
    version: 1, directory,
    sha256: createHash("sha256").update(fs.readFileSync(entry)).digest("hex"),
  };
}
function bind(proof, item, transaction) {
  const { root } = proof,
    profile = join(root, "profile");
  if (
    identity(root) !== proof.rootId ||
    item.profile !== profile ||
    item.version !== version ||
    item.previous ||
    present(join(root, "current.json"))
  )
    reject();
  runtime(root, item);
  if (!transaction) fs.mkdirSync(profile, { mode: 0o700 });
  const profileId = identity(profile);
  if (transaction) transaction.profile(profileId);
  else if (fs.readdirSync(profile).length) reject();
  if (fs.statSync(root).dev !== fs.statSync(profile).dev) reject();
  const bound = {
    ...proof,
    instance: slot(root),
    lifecycleId: provisionLifecycle(proof),
    account: account(root, profile),
    profileId,
    runtimeId: identity(item.runtime.node, true),
    npmId: identity(item.runtime.npm, true),
  };
  item.binding = bound;
  const digest = createHash("sha256")
    .update(JSON.stringify(item))
    .digest("hex");
  const owner = join(profile, ".rc71-owner.json");
  if (transaction) return { owner, bytes: JSON.stringify({ ...bound, digest }) };
  write(owner, { ...bound, digest });
  if (
    identity(root) !== proof.rootId ||
    identity(profile) !== profileId ||
    fs.readdirSync(profile).length !== 1
  )
    reject();
  write(join(root, "current.json"), item);
}
// A read transaction is a process lease. Retirement holds the exclusive
// SQLite lock across commits. A crash releases locks, never the committed fence.
const lifecycleFile = (root) => join(root, ".rc91-lifecycle.sqlite");
function lifecycle(root, fileId) {
  const file = lifecycleFile(root);
  if (!fileId || identity(file, true) !== fileId ||
      (process.getuid && (fs.statSync(file).mode & 0o077))) reject();
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (!present(file + suffix)) continue;
    if (suffix !== "-journal") reject();
    identity(file + suffix, true);
  }
  const db = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(file);
  try {
    db.exec("PRAGMA busy_timeout=0; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
    if (identity(file, true) !== fileId ||
        db.prepare("PRAGMA journal_mode").get().journal_mode !== "delete") reject();
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
function provisionLifecycle(proof) {
  const path = lifecycleFile(proof.root);
  if (!present(path))
    fs.writeFileSync(path, "", { flag: "wx", mode: 0o600 });
  const id = identity(path, true);
  const db = lifecycle(proof.root, id);
  try {
    db.exec("BEGIN EXCLUSIVE");
    if (!db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
      if (present(join(proof.root, "profile", ".rc71-owner.json"))) reject();
      db.exec("CREATE TABLE lifecycle(id INTEGER PRIMARY KEY CHECK(id=1),installation TEXT NOT NULL,phase TEXT NOT NULL,plan TEXT,confirmation TEXT) STRICT");
      db.prepare("INSERT INTO lifecycle VALUES(1,?,'active',NULL,NULL)").run(proof.id);
    }
    active(db, proof.id);
    db.exec("COMMIT");
    return id;
  } finally {
    db.close();
  }
}
function active(db, installation) {
  const row = db.prepare("SELECT * FROM lifecycle WHERE id=1").get();
  if (row?.installation !== installation || row.phase !== "active" ||
      row.plan !== null || row.confirmation !== null) reject();
}
function admit(root, item) {
  const db = lifecycle(root, item.binding.lifecycleId);
  try {
    db.exec("BEGIN");
    active(db, item.binding.id);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
function verify(root, profile) {
  const item = inspect(root, profile);
  admit(root, item).close();
  return item;
}
let processLease;
function hold(root, item) {
  if (!processLease) processLease = admit(root, item);
  else active(processLease, item.binding.id);
}
function inspect(root, profile) {
  rootPath(root);
  if (profile !== join(root, "profile")) reject();
  const item = record(join(root, "current.json"));
  const owner = record(join(profile, ".rc71-owner.json"));
  const b = item.binding;
  if (
    !b ||
    b.version !== version ||
    b.instance !== slot(root) ||
    b.account !== account(root, profile) ||
    b.root !== root ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(b.id) ||
    identity(root) !== b.rootId ||
    identity(profile) !== b.profileId ||
    Object.keys(b).some((k) => owner[k] !== b[k]) ||
    owner.digest !==
      createHash("sha256").update(JSON.stringify(item)).digest("hex") ||
    item.version !== version ||
    item.tag !== "v" + version ||
    item.previous ||
    item.profile !== profile ||
    !/^1\.1\.0-rc\.9\.1-[0-9]+$/.test(item.folder)
  )
    reject();
  if (item.cliManaged) {
    if (process.platform !== "linux") reject();
    const cli = record(join(root, "cli-owner.json"));
    if (
      cli.root !== root ||
      cli.channel !== "candidate" ||
      cli.schemaVersion !== 1 ||
      cli.protocol !== "siaas.personal.first-party-m2" ||
      item.cliManaged !== 1 ||
      item.instanceProtocol !== 1 ||
      cli.attempt !== item.attempt
    )
      reject();
  }
  runtime(root, item);
  if (
    identity(item.runtime.node, true) !== b.runtimeId ||
    identity(item.runtime.npm, true) !== b.npmId
  )
    reject();
  for (const n of [
    "telemetry.sqlite",
    "telemetry.sqlite-wal",
    "telemetry.sqlite-shm",
    "siaas.sqlite",
    "siaas.sqlite-wal",
    "siaas.sqlite-shm",
    "siaas.sqlite-journal",
  ])
    if (present(join(/* turbopackIgnore: true */ profile, n)))
      identity(join(/* turbopackIgnore: true */ profile, n), true);
  return item;
}
// Installer verification also runs before commit. Launch requires a completed
// activation, even if a matching pair of receipt files survived an interruption.
function activation(root, item) {
  if (item.cliManaged) return; // verify() already checked the CLI owner and attempt.
  const path = join(root, ".install-key");
  identity(path, true);
  if (fs.statSync(path).size !== 32) reject();
  const {data, mac} = record(join(root, ".install.json"));
  if (data?.schema !== 1 || data.phase !== "done" ||
      data.proof?.id !== item.binding.id || data.proof.root !== root ||
      data.proof.version !== version || data.proof.rootId !== item.binding.rootId ||
      data.receipt !== createHash("sha256").update(JSON.stringify(item)).digest("hex") ||
      mac !== require("node:crypto").createHmac("sha256", fs.readFileSync(path))
        .update(JSON.stringify(data)).digest("hex")) reject();
}
function service() {
  const root = process.env.SIAAS_INSTALL_DIR,
    profile = process.env.SIAAS_DATA_DIR;
  const item = verify(root, profile);
  if (
    process.versions.node !== runtimeVersion ||
    process.env.SIAAS_INSTALLATION_ID !== item.binding.id
  )
    reject();
  // Installer recovery can verify a binding before its final journal commit.
  // Service admission must also witness that commit.
  activation(root, item);
  hold(root, item);
  return profile;
}
module.exports = {
  version,
  ubuntu2204,
  requireLinuxDesktop,
  runtimeVersion,
  leaf,
  identity,
  present,
  record,
  directRoot, slot, secondaryLeaf, scratch, activation,
  claim,
  pending,
  seal,
  bind,
  verify, inspect, lifecycle, admit, hold,
  runtime,
  service,
  reject,
};

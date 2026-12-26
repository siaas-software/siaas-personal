// Local, cold maintenance only. Never accept a path or a remote command.
// The surviving installation is read-only. Its owner revokes in Settings.
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync, statSync, unlinkSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { connect } from "node:tls";
import { leaseRunning } from "./cli-quiescence.mjs";
import { createSourceDesktop } from "./source-desktop.mjs";
import policy from "./rc71.cjs";

const { identity, present, reject, version } = policy;
const hash = (value, format = "hex") =>
  createHash("sha256").update(value).digest(format);
const digest = (value) => hash(value, "base64url");
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const rootFor = (slot) =>
  join(
    userInfo().homedir,
    slot === "primary"
      ? policy.leaf
      : slot === "secondary"
        ? policy.secondaryLeaf
        : reject(),
  );
const same = (a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) reject();
};
function privateFile(path) {
  const id = identity(path, true);
  if (process.getuid && statSync(path).mode & 0o077) reject();
  return id;
}
function database(path, readOnly = true) {
  const id = privateFile(path);
  for (const suffix of ["-wal", "-shm", "-journal"])
    if (present(path + suffix)) privateFile(path + suffix);
  const db = new DatabaseSync(path, { readOnly });
  try {
    db.exec("PRAGMA busy_timeout=0; PRAGMA trusted_schema=OFF");
    if (id !== privateFile(path)) reject();
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
function activation(root) {
  policy.directRoot(root);
  const item = policy.inspect(root, join(root, "profile"));
  policy.activation(root, item);
  const { binding: b } = item;
  if (item.cliManaged) {
    if (
      b.instance !== "primary" ||
      !/^[0-9a-f]{64}$/.test(item.attempt) ||
      [".install.json", ".install-key", ".install-lock"].some((n) =>
        present(join(root, n)),
      )
    )
      reject();
  } else if (
    present(join(root, "cli-owner.json")) ||
    item.cliManaged !== undefined
  )
    reject();
  if (privateFile(join(root, ".rc91-lifecycle.sqlite")) !== b.lifecycleId)
    reject();
  const actual = { folder: item.folder };
  policy.seal(root, actual);
  same(actual.headless, item.headless);
  const marker = policy.record(join(item.profile, ".rc71-owner.json"));
  if (hash(readFileSync(join(root, "current.json"))) !== marker.digest)
    reject();
  const runtimePath = join(root, "runtime-path");
  identity(runtimePath, true);
  if (readFileSync(runtimePath, "utf8") !== item.runtime.node + "\n") reject();
  if (
    process.getuid &&
    (statSync(root).mode & 0o077 || statSync(item.profile).mode & 0o077)
  )
    reject();
  const receipts = [
    "current.json",
    "profile/.rc71-owner.json",
    "runtime-path",
    ...(item.cliManaged
      ? ["cli-owner.json"]
      : [".install.json", ".install-key", ".install-lock"]),
  ];
  const seal = hash(
    JSON.stringify(
      receipts.map((n) => {
        const f = join(root, n);
        // Do not open and close a second descriptor on a SQLite mutex.
        if (n === ".install-lock") {
          if (statSync(f).size) reject();
          return [privateFile(f)];
        }
        return [identity(f, true), hash(readFileSync(f))];
      }),
    ),
  );
  return { item, seal };
}
function contents(item) {
  const file = (name) => join(item.profile, name);
  const paths = [
    "siaas.sqlite",
    "rc9-authorization.sqlite",
    "rc9-peer.sqlite",
    "rc9-owner.sqlite",
  ];
  return paths.map((n, i) =>
    present(file(n)) ? (i ? privateFile : identity)(file(n), true) : null,
  );
}
function profileBinding(item) {
  const path = join(item.profile, "siaas.sqlite");
  identity(path, true);
  const st = statSync(path, { bigint: true });
  const args = [item.profile, String(st.dev), String(st.ino)];
  return {
    auth: digest([...args, item.binding.id].join("|")),
    peer: digest(JSON.stringify(["siaas-peer-v1", item.binding.id, ...args])),
  };
}
// Public key digests survive local forget. No access to another vault's
// encrypted box, wrapping key, refresh token or process credentials.
function inventory(item) {
  const [main, auth, peer] = contents(item);
  const keys = [],
    clients = [];
  let endpoint,
    removing = false;
  if (auth || peer) {
    if (!main) reject();
    const owner = profileBinding(item);
    if (auth) {
      const sql = database(join(item.profile, "rc9-authorization.sqlite"));
      try {
        sql.exec("BEGIN");
        const row = sql
          .prepare("SELECT binding,value FROM config WHERE id=1")
          .get();
        if (row?.binding !== owner.auth) reject();
        const { port, host, enabled } = JSON.parse(row.value);
        if (
          host !== "127.0.0.1" ||
          !Number.isInteger(port) ||
          port < 1024 ||
          port > 65535 ||
          typeof enabled !== "boolean"
        )
          reject();
        const pem = sql
          .prepare("SELECT pem FROM identity WHERE id=1")
          .get()?.pem;
        if (pem) {
          const fingerprint = new X509Certificate(pem).fingerprint256;
          const name = digest(
            JSON.stringify([
              "siaas-peer-v1",
              owner.auth,
              "https://127.0.0.1:" + port,
              fingerprint,
            ]),
          );
          endpoint = { name, port, pem, enabled };
        }
        for (const c of sql
          .prepare("SELECT id,policy FROM clients ORDER BY id LIMIT 33")
          .all()) {
          if (!uuid.test(c.id) || clients.length >= 32) reject();
          const policy = JSON.parse(c.policy);
          if (
            policy.mode !== "bearer" &&
            (!["dpop", undefined].includes(policy.mode) ||
              !/^[\w-]{43}$/.test(policy.thumb))
          )
            reject();
          clients.push({
            id: c.id,
            policy: hash(c.policy),
            key: policy.mode === "bearer" ? null : digest(policy.thumb),
          });
        }
      } finally {
        sql.close();
      }
    }
    if (peer) {
      const sql = database(join(item.profile, "rc9-peer.sqlite"));
      try {
        sql.exec("BEGIN");
        // An owner may still need to reconcile a committed trust removal.
        if (
          sql
            .prepare(
              "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='peer_removal'",
            )
            .get()
        )
          removing = !!sql.prepare("SELECT 1 FROM peer_removal").get();
        const rows = sql
          .prepare(
            "SELECT owner,thumb_hash,destination,live FROM peer_keys ORDER BY thumb_hash LIMIT 4097",
          )
          .all();
        const current = sql.prepare("SELECT owner FROM peer WHERE id=1").get();
        if (
          rows.length > 4096 ||
          rows.filter((r) => r.live).length !== Number(!!current) ||
          (current && current.owner !== owner.peer)
        )
          reject();
        for (const row of rows) {
          if (
            row.owner !== owner.peer ||
            ![0, 1].includes(row.live) ||
            ![row.thumb_hash, row.destination].every((x) =>
              /^[\w-]{43}$/.test(x),
            )
          )
            reject();
          keys.push({
            key: row.thumb_hash,
            destination: row.destination,
            live: row.live,
          });
        }
      } finally {
        sql.close();
      }
    }
  }
  return { keys, clients, endpoint, removing };
}
function listener(endpoint) {
  // Liveness only. Revocation proof is the verified destination store below.
  if (!endpoint?.enabled) reject();
  return new Promise((resolve, reject) => {
    const socket = connect({
      host: "127.0.0.1",
      port: endpoint.port,
      ca: endpoint.pem,
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
    });
    const timer = setTimeout(() => socket.destroy(Error()), 3000);
    socket.once("error", reject);
    socket.once("close", () => {
      clearTimeout(timer);
      reject(Error());
    });
    socket.once("secureConnect", () => {
      if (
        socket.authorized &&
        socket.getPeerCertificate().fingerprint256 ===
          new X509Certificate(endpoint.pem).fingerprint256
      )
        resolve();
      else reject(Error());
      socket.destroy();
    });
  });
}
function linked(keys, clients) {
  return clients.filter((c) => keys.some((k) => k.key === c.key));
}
function wrappingKey(item) {
  const path = join(item.profile, "rc91-peer.key");
  if (!present(path)) return null;
  const id = privateFile(path);
  if (statSync(path).size > 65536) reject();
  return { id, digest: hash(readFileSync(path)) };
}
function planFor(item, seal, launcher) {
  const local = inventory(item);
  if (local.removing) reject();
  const wrapping = wrappingKey(item);
  if (!!wrapping !== local.keys.some((k) => k.live)) reject();
  const other = rootFor(
    item.binding.instance === "primary" ? "secondary" : "primary",
  );
  let remote = { keys: [], clients: [] },
    peer = null;
  if (present(other)) {
    const b = activation(other);
    if (b.item.binding.id === item.binding.id) reject();
    remote = inventory(b.item);
    const outgoing = linked(local.keys, remote.clients);
    const incoming = linked(remote.keys, local.clients);
    const to = local.keys;
    const from = remote.keys;
    if (to.length || from.length) {
      if (
        to.some((k) => k.destination !== remote.endpoint?.name) ||
        from.some((k) => k.destination !== local.endpoint?.name)
      )
        reject();
      peer = {
        slot: b.item.binding.instance,
        id: b.item.binding.id,
        seal: b.seal,
        stores: contents(b.item),
        outgoing,
        incoming,
        to,
        from,
      };
    }
  } else if (local.keys.length) reject();
  return {
    version,
    slot: item.binding.instance,
    id: item.binding.id,
    seal,
    stores: contents(item),
    wrapping,
    launcher: identity(launcher, true),
    clients: local.clients,
    keys: local.keys,
    peer,
  };
}
function preview(plan, phase, confirmation) {
  return {
    phase,
    version,
    slot: plan.slot,
    installation: plan.id,
    activation: plan.seal,
    disableGrants: plan.clients.map((c) => c.id),
    revokeHere: plan.peer?.incoming.map((c) => c.id) ?? [],
    destination: plan.peer?.id ?? null,
    destinationSlot: plan.peer?.slot ?? null,
    revokeInDestinationSettings: plan.peer?.outgoing.map((c) => c.id) ?? [],
    forgetTrust: !!plan.keys.some((k) => k.live),
    removeTrustAtDestination: !!plan.peer?.from.some((k) => k.live),
    confirmation,
  };
}

function transaction(sql, fn) {
  sql.exec("PRAGMA synchronous=FULL; BEGIN IMMEDIATE");
  try {
    fn();
    sql.exec("COMMIT");
  } catch (e) {
    if (sql.isTransaction) sql.exec("ROLLBACK");
    throw e;
  }
}
function disable(item, plan, check) {
  if (!plan.stores[1]) return;
  const sql = database(join(item.profile, "rc9-authorization.sqlite"), false);
  try {
    transaction(sql, () => {
      check();
      const registrations = sql
        .prepare("SELECT id,policy FROM clients ORDER BY id")
        .all();
      const removed = plan.peer?.incoming ?? [];
      const remaining = plan.clients.filter(
        (c) => !removed.some((r) => r.id === c.id),
      );
      const ids = registrations.map((c) => [c.id, hash(c.policy)]);
      const expected = (rows) => rows.map((c) => [c.id, c.policy]);
      if (JSON.stringify(ids) !== JSON.stringify(expected(remaining))) {
        same(ids, expected(plan.clients));
        for (const c of removed)
          if (
            sql.prepare("DELETE FROM clients WHERE id=?").run(c.id).changes !==
            1
          )
            reject();
      }
      // Under exclusive admission no session, pending consent or work can
      // survive. Match the desktop disable semantics without resetting history.
      sql.exec(
        "UPDATE clients SET scope=NULL,refresh=NULL,until=NULL; UPDATE config SET value=json_set(value,'$.enabled',json('false')) WHERE id=1",
      );
      check();
    });
  } finally {
    sql.close();
  }
}
function disabled(item, plan) {
  if (!plan.stores[1]) return;
  const sql = database(join(item.profile, "rc9-authorization.sqlite"));
  try {
    if (
      JSON.parse(sql.prepare("SELECT value FROM config WHERE id=1").get().value)
        .enabled !== false ||
      sql
        .prepare(
          "SELECT 1 FROM clients WHERE scope IS NOT NULL OR refresh IS NOT NULL OR until IS NOT NULL",
        )
        .get()
    )
      reject();
    same(
      sql
        .prepare("SELECT id,policy FROM clients ORDER BY id")
        .all()
        .map((c) => [c.id, hash(c.policy)]),
      plan.clients
        .filter((c) => !plan.peer?.incoming.some((r) => r.id === c.id))
        .map((c) => [c.id, c.policy]),
    );
  } finally {
    sql.close();
  }
}
function forget(item, plan, check) {
  if (!plan.stores[2]) return;
  const key = join(item.profile, "rc91-peer.key");
  const live = inventory(item).keys;
  if (live.some((k) => k.live)) same(live, plan.keys);
  else
    same(
      live,
      plan.keys.map((k) => ({ ...k, live: 0 })),
    );
  const sql = database(join(item.profile, "rc9-peer.sqlite"), false);
  try {
    sql.exec("PRAGMA secure_delete=ON");
    transaction(sql, () => {
      check();
      sql.exec("DELETE FROM peer; UPDATE peer_keys SET live=0");
    });
    check();
    if (present(key)) {
      same(wrappingKey(item), plan.wrapping);
      unlinkSync(key);
    }
    if (sql.prepare("SELECT 1 FROM peer").get() || present(key)) reject();
  } finally {
    sql.close();
  }
}

// SQLite read exclusion is held by the live desktop or headless owner.
// Do not treat an unanswered endpoint, a PID or a control file as proof.
function hasOwner(profile) {
  const db = database(join(profile, "rc9-owner.sqlite"));
  try {
    db.prepare("SELECT count(*) FROM sqlite_schema").get();
    return false;
  } catch (e) {
    if (e.errcode === 5) return true;
    throw e;
  } finally {
    db.close();
  }
}
const pendingProof = (reason, ids = []) => ({
  pending: reason,
  revokeInDestinationSettings: ids,
});
async function destination(plan, finish) {
  const b = plan.peer;
  if (!b) {
    finish();
    return;
  }
  let committing = false;
  try {
    return await withDestination(plan, b, () => {
      committing = true;
      finish();
    });
  } catch (e) {
    // Refuse ambiguous identities. Distinguish temporary proof outages
    // from failures of the local state transition or its commit.
    if (
      !committing &&
      (e.errcode === 5 || ["ENOENT", "EACCES", "EBUSY"].includes(e.code))
    )
      return pendingProof("destination-unavailable");
    throw e;
  }
}
async function withDestination(plan, b, finish) {
  const root = rootFor(b.slot);
  if (!present(root)) return pendingProof("destination-unavailable");
  const { item, seal } = activation(root);
  if (seal !== b.seal || item.binding.id !== b.id) reject();
  const stores = contents(item);
  if (stores.some((id, i) => !id && b.stores[i]))
    return pendingProof("destination-unavailable");
  same(stores, b.stores);
  const lease = policy.admit(root, item);
  try {
    if (!hasOwner(item.profile)) return pendingProof("destination-offline");
    const remote = inventory(item);
    if (b.to.length) {
      if (!remote.endpoint?.enabled)
        return pendingProof("listener-unavailable");
      if (b.to.some((k) => k.destination !== remote.endpoint.name)) reject();
      try {
        await listener(remote.endpoint);
      } catch {
        return pendingProof("listener-unavailable");
      }
    }
    // Pin the final destination snapshot through the retirement commit. A read
    // transaction in rollback-journal mode prevents a concurrent commit.
    const readers = [];
    try {
      for (const name of ["authorization", "peer"]) {
        const path = join(item.profile, "rc9-" + name + ".sqlite");
        if (!present(path)) continue;
        const db = database(path);
        readers.push(db);
        if (db.prepare("PRAGMA journal_mode").get().journal_mode !== "delete")
          reject();
        db.exec("BEGIN; SELECT count(*) FROM sqlite_schema");
      }
      const current = inventory(item);
      if (activation(root).seal !== seal) reject();
      same(contents(item), b.stores);
      same(current.endpoint, remote.endpoint);
      if (!hasOwner(item.profile)) return pendingProof("destination-offline");
      const outstanding = current.clients
        .filter(
          (c) =>
            plan.keys.some((k) => k.key === c.key) ||
            b.outgoing.some((o) => o.id === c.id),
        )
        .map((c) => c.id);
      if (outstanding.length) return pendingProof("registration", outstanding);
      if (current.removing || current.keys.some((k) => k.live))
        return pendingProof("destination-trust");
      same(
        current.keys,
        b.from.map((k) => ({ ...k, live: 0 })),
      );
      finish();
    } finally {
      for (const r of readers) r.close();
    }
  } finally {
    lease.close();
  }
}

const phases = [
  "active",
  "intent",
  "disabled",
  "verified",
  "cleared",
  "retired",
];
function maintenance(root, item, handles) {
  if (
    present(join(root, ".operation-lock")) ||
    present(join(root, ".cli-lock"))
  )
    reject();
  if (present(join(item.profile, "rc9-control.key"))) reject();
  const lease = join(root, "instance.json");
  if (
    present(lease) &&
    (!item.cliManaged || leaseRunning(policy.record(lease), root))
  )
    reject();
  const lock = join(root, ".install-lock");
  if (!item.cliManaged) {
    if (
      statSync(lock).size ||
      ["-wal", "-shm", "-journal"].some((s) => present(lock + s))
    )
      reject();
    const db = database(lock, false);
    handles.push(db);
    db.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
  }
  const life = policy.lifecycle(root, item.binding.lifecycleId);
  handles.push(life);
  life.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE");
  const owner = join(item.profile, "rc9-owner.sqlite");
  if (present(owner)) {
    const db = database(owner, false);
    handles.push(db);
    db.exec("BEGIN EXCLUSIVE");
  }
  return life;
}

// Confirmations are content addresses of verified plans. The private OS
// account is the authority. Never consume a plan or filename from the caller.
export async function retire(argv) {
  const [expected, slot, id, flag, confirm] = argv;
  if (
    (process.getuid && process.getuid() !== process.geteuid()) ||
    expected !== version ||
    !uuid.test(id) ||
    !(
      argv.length === 3 ||
      (argv.length === 5 &&
        flag === "--confirm" &&
        /^[a-f0-9]{64}$/.test(confirm))
    ) ||
    process.versions.node !== policy.runtimeVersion ||
    ["SIAAS_INSTALL_DIR", "SIAAS_DATA_DIR", "SIAAS_INSTALLATION_ID"].some(
      (k) => process.env[k],
    )
  )
    reject();
  const root = rootFor(slot);
  const { item, seal } = activation(root);
  if (
    item.binding.id !== id ||
    item.binding.instance !== slot ||
    hash(readFileSync(item.runtime.node)) !== item.runtime.binarySha256
  )
    reject();
  const { launcherFile, launcher } = createSourceDesktop({
    root,
    installed: () => item,
    folder: () => join(root, "versions", item.folder),
  });
  const path = launcherFile();
  const handles = [];
  try {
    const life = maintenance(root, item, handles);
    const row = life.prepare("SELECT * FROM lifecycle WHERE id=1").get();
    if (row?.installation !== id || !phases.includes(row.phase)) reject();
    let phase = row.phase;
    const plan =
      phase === "active" ? planFor(item, seal, path) : JSON.parse(row.plan);
    const confirmation = hash(JSON.stringify(plan));
    if (
      phase === "active"
        ? row.plan !== null || row.confirmation !== null
        : confirmation !== row.confirmation
    )
      reject();
    const check = () => {
      if (present(join(item.profile, "rc9-control.key"))) reject();
      if (
        plan.seal !== seal ||
        plan.id !== id ||
        plan.version !== version ||
        plan.slot !== slot ||
        activation(root).seal !== seal ||
        present(join(root, ".operation-lock")) ||
        present(join(root, ".cli-lock"))
      )
        reject();
      same(contents(item), plan.stores);
      const key = wrappingKey(item);
      if (["cleared", "retired"].includes(phase)) {
        const current = inventory(item);
        if (key || current.removing) reject();
        same(
          current.keys,
          plan.keys.map((k) => ({ ...k, live: 0 })),
        );
      } else if (key || phase !== "verified") same(key, plan.wrapping);
      if (["active", "intent", "disabled"].includes(phase))
        same(inventory(item).keys, plan.keys);
      if (present(path)) {
        if (
          phase === "retired" ||
          identity(path, true) !== plan.launcher ||
          readFileSync(path, "utf8") !== launcher(item, true)
        )
          reject();
      } else if (!["cleared", "retired"].includes(phase)) reject();
    };
    check();
    if (phase === "retired") disabled(item, plan);
    const result = () => preview(plan, phase, confirmation);
    if (!confirm) return result();
    if (confirm !== confirmation) reject();
    if (phase === "retired") return result();
    const advance = (next) => {
      check();
      if (phases.indexOf(next) !== phases.indexOf(phase) + 1) reject();
      if (!life.isTransaction) life.exec("BEGIN EXCLUSIVE");
      if (
        life
          .prepare(
            "UPDATE lifecycle SET phase=?,plan=?,confirmation=? WHERE id=1 AND installation=? AND phase=?",
          )
          .run(next, JSON.stringify(plan), confirmation, id, phase).changes !==
        1
      )
        reject();
      life.exec("COMMIT");
      phase = next;
    };
    if (phase === "active") {
      // Two linked slots must not both fence themselves while each needs the
      // other owner. Take a non-waiting admission only through the intent.
      let sibling;
      try {
        if (plan.peer) {
          const other = rootFor(plan.peer.slot);
          sibling = policy.admit(other, activation(other).item);
        }
        same(planFor(item, seal, path), plan);
        advance("intent");
      } finally {
        sibling?.close();
      }
    }
    if (phase === "intent") {
      disable(item, plan, check);
      disabled(item, plan);
      advance("disabled");
    }
    disabled(item, plan);
    // A resumed clear has no authority to finish on historical proof.
    // Keep sibling admission and both destination readers through COMMIT.
    const pending = await destination(plan, () => {
      if (phase === "disabled") advance("verified");
      if (phase === "verified") {
        forget(item, plan, check);
        advance("cleared");
      }
      if (phase !== "cleared") reject();
      check();
      if (present(path)) unlinkSync(path);
      if (present(path)) reject();
      advance("retired");
    });
    if (pending) return { ...result(), ...pending };
    return result();
  } finally {
    for (const h of handles.reverse()) h.close();
  }
}

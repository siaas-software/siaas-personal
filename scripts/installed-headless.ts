// Fixed local supervisor protocol. Never accept profile, listener or permission
// overrides. No HTTP lifecycle route and no signalling by recorded PID.
import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { createServer, createConnection, type Socket } from "node:net";
import { join } from "node:path";
import {
  lstatSync,
  readFileSync,
  renameSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import policy from "./lib/rc71.cjs";
import { dataDirectory } from "../src/lib/local/database";
import { headless } from "../src/lib/local/inbound/runtime";
import { Security } from "../src/lib/local/inbound/security";
import { claimProfile } from "../src/lib/local/profile-owner";

const nonce = () => randomBytes(32).toString("hex");
const mac = (key: Buffer, value: string) =>
  createHmac("sha256", key).update(JSON.stringify([process.env.SIAAS_INSTALLATION_ID, value])).digest("hex");
const valid = (s: string) => /^[a-f0-9]{64}$/.test(s);
function matches(a: string, b: string) {
  return valid(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function message(socket: Socket): Promise<string[]> {
  return new Promise((resolve, reject) => {
    let data = "";
    const fail = () => reject(Error());
    socket.once("close", fail);
    socket.on("error", fail);
    function receive(chunk: Buffer) {
      data += chunk.toString("utf8");
      if (data.length > 256) socket.destroy();
      else if (data.endsWith("\n")) {
        socket.off("data", receive);
        socket.pause();
        resolve(data.slice(0, -1).split(" "));
      }
    }
    socket.on("data", receive);
    socket.resume();
  });
}
function report(state: string) {
  process.stdout.write(state + "\n");
}
function settings(dir: string) {
  const auth = new Security(dir, false);
  try {
    return auth.config().enabled;
  } finally {
    auth.close();
  }
}
function verifyInstallation(directory: string) {
  const root = process.env.SIAAS_INSTALL_DIR!;
  policy.directRoot(root);
  const item = policy.verify(root, directory);
  policy.activation(root, item);
  if (
    item.headless?.version !== 1 ||
    process.execPath !== item.runtime.node ||
    process.cwd() !== join(root, "versions", item.folder) ||
    process.argv[1] !==
      join(
        process.cwd(),
        "dist",
        item.headless.directory,
        "resources",
        "server",
        "headless.cjs",
      )
  )
    throw Error();
  if (!item.cliManaged) {
    // Successful direct installations retain this empty SQLite mutex.
    const lock = join(root, ".install-lock");
    policy.identity(lock, true);
    if (
      lstatSync(lock).size ||
      ["-wal", "-journal", "-shm"].some((s) => policy.present(lock + s))
    )
      throw Error();
    const mutex = new DatabaseSync(lock);
    try {
      mutex.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
    } finally {
      mutex.close();
    }
  }
}
async function control(action: string, directory: string, file: string) {
  // An abandoned rendezvous identifies neither a live process nor its owner.
  let release;
  try {
    release = claimProfile(directory);
  } catch (e) {
    if (!(e instanceof Error) || e.message !== "Profile already in use")
      throw e;
  }
  if (release) {
    try {
      return report(settings(directory) ? "stopped" : "disabled");
    } finally {
      release();
    }
  }
  policy.identity(file, true);
  const st = lstatSync(file);
  if (st.size !== 34 || (process.platform !== "win32" && st.mode & 0o077))
    throw Error();
  const record = readFileSync(file);
  const port = record.readUInt16BE();
  if (port < 1024) throw Error();
  const key = record.subarray(2);
  const socket = createConnection(port, "127.0.0.1");
  const deadline = setTimeout(() => socket.destroy(), 7000);
  try {
    const [challenge, signature] = await message(socket);
    if (
      !valid(challenge) ||
      !matches(signature, mac(key, "hello " + challenge))
    )
      throw Error();
    const command = action + " " + nonce();
    socket.write(command + " " + mac(key, challenge + " " + command) + "\n");
    const [state, proof] = await message(socket);
    if (
      !["stopped", "running"].includes(state) ||
      !matches(proof, mac(key, command + " " + state))
    )
      throw Error();
    report(state);
  } finally {
    clearTimeout(deadline);
    socket.destroy();
  }
}
async function main() {
  const action = process.argv[2];
  if (
    process.argv.length !== 3 ||
    !["start", "status", "stop", "restart"].includes(action)
  )
    throw Error();
  const directory = dataDirectory();
  verifyInstallation(directory);
  Object.assign(process.env, policy.scratch(process.env.SIAAS_INSTALL_DIR!));
  const file = join(directory, "rc9-control.key");
  if (action !== "start") return control(action, directory, file);
  if (!settings(directory)) return report("disabled");
  // A supervisor that disappears before acknowledgement cannot leave an owner.
  report("ready");
  await new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => fail(Error()), 4000);
    const abort = () => {
      clearTimeout(timer);
      fail(Error());
    };
    process.stdin.once("end", abort);
    process.stdin.once("error", abort);
    process.stdin.once("data", (data) => {
      clearTimeout(timer);
      if (data.toString() === "1") ok();
      else fail(Error());
    });
  });
  process.stdin.destroy();
  const service = await headless(directory);
  const key = randomBytes(32);
  let closing: Promise<void> | undefined;
  let ready = false,
    busy = false;
  const server = createServer((socket) => {
    if (!ready || busy) {
      socket.destroy();
      return;
    }
    const deadline = setTimeout(() => socket.destroy(), 6500);
    socket.once("close", () => clearTimeout(deadline));
    const challenge = nonce();
    socket.write(challenge + " " + mac(key, "hello " + challenge) + "\n");
    void message(socket)
      .then(async (request) => {
        const [verb, client, proof] = request;
        const command = verb + " " + client;
        if (
          !ready ||
          busy ||
          socket.destroyed ||
          request.length !== 3 ||
          !valid(client) ||
          !["status", "stop", "restart"].includes(verb) ||
          !matches(proof, mac(key, challenge + " " + command))
        )
          throw Error();
        busy = true;
        try {
          if (verb === "stop") await close();
          if (verb === "restart") await service.restart();
          const state = service.status().running ? "running" : "stopped";
          socket.end(state + " " + mac(key, command + " " + state) + "\n");
        } catch {
          await close();
          socket.destroy();
        } finally {
          busy = false;
        }
      })
      .catch(() => socket.destroy());
  });
  server.maxConnections = 8;
  function close() {
    if (!closing) {
      server.close();
      if (ready) {
        try {
          unlinkSync(file);
        } catch {
          /* a dead key cannot authenticate another owner */
        }
      }
      ready = false;
      closing = service.close();
    }
    return closing;
  }
  try {
    // Write a fresh private rendezvous only under the existing profile lease.
    const tmp = file + "." + nonce();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    server.on("error", () => void close());
    const address = server.address();
    if (!address || typeof address === "string" || address.port < 1024)
      throw Error();
    const record = Buffer.alloc(34);
    record.writeUInt16BE(address.port);
    key.copy(record, 2);
    writeFileSync(tmp, record, { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
    process.once("SIGTERM", () => void close());
    process.once("SIGINT", () => void close());
    ready = true;
    report("running");
  } catch (e) {
    await close();
    throw e;
  }
}
main().catch(() => {
  process.exitCode = 1;
  report("unavailable");
});

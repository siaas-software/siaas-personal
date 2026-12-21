import { basename, dirname } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { z } from "zod";
import type { LocalDatabase } from "../database";
import { requireDesktop } from "../application";
import { scopes } from "../inbound/security";
import { fingerprint } from "../inbound/proof";
import { vault } from "./vault";
import { target, issuer, discover, host, leaf } from "./channel";
import { record, identity, exchange, ping, post, type Peer } from "./oauth";
import { callback, authorization } from "./callback";

const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("peerStatus") }),
  z.strictObject({
    action: z.literal("peerInspect"),
    pem: z.string().max(2048),
  }),
  z.strictObject({
    action: z.literal("peerTrust"),
    target,
    confirmed: z.literal(true),
    port: z.number().int(),
  }),
  z.strictObject({
    action: z.literal("peerAuthorize"),
    thumb: fingerprint,
    client: z.string().uuid(),
    scope: z.enum(scopes),
  }),
  z.strictObject({ action: z.literal("peerRefresh"), thumb: fingerprint }),
  z.strictObject({ action: z.literal("peerRevoke"), thumb: fingerprint }),
  z.strictObject({
    action: z.literal("peerForget"),
    thumb: fingerprint.nullable(),
    confirmed: z.literal(true),
  }),
]);
export function peerController(db: LocalDatabase) {
  const folder = basename(dirname(db.directory));
  if (
    basename(db.directory) !== "profile" ||
    !/^\.siaas-personal-1\.1\.0-rc\.9\.1(?:-secondary)?$/.test(folder)
  )
    throw Error();
  const instance = folder.endsWith("-secondary") ? "primary" : "secondary";
  const store = vault(
    db.directory,
    z.string().uuid().parse(process.env.SIAAS_INSTALLATION_ID),
  );
  function summary(p?: Peer) {
    return {
      instance,
      scopes,
      trust: p
        ? {
            endpoint: issuer(p.target) + "/mcp",
            fingerprint: p.target.fingerprint,
            callback: callback(p.target, p.port),
            thumb: p.thumb,
            client: p.client,
            scope: p.scope,
            until: p.grant?.until,
          }
        : null,
    };
  }
  async function load() {
    const raw = store.read();
    if (raw === null) return;
    const p = record.parse(raw);
    if (
      p.target.instance !== instance ||
      p.thumb !== (await identity(p.privateKey)).thumb
    )
      throw Error();
    return p;
  }
  let running: Promise<ReturnType<typeof summary>> | undefined;
  let rotating: string | undefined;
  async function execute(cmd: z.infer<typeof command>, signal: AbortSignal) {
    if (cmd.action === "peerForget" && cmd.thumb === null) {
      // A damaged record can only be removed by explicit recovery.
      let damaged = false;
      try {
        await load();
      } catch {
        damaged = true;
      }
      if (!damaged) throw Error();
      store.forget();
      return summary();
    }
    const p = await load();
    if (cmd.action === "peerStatus") return summary(p);
    if (cmd.action === "peerTrust") {
      if (p || cmd.target.instance !== instance) throw Error();
      callback(cmd.target, cmd.port);
      const probe = createServer((socket) => socket.destroy());
      try {
        probe.listen({ host, port: cmd.port, exclusive: true });
        await once(probe, "listening");
      } finally {
        probe.close();
      }
      const peer = await discover(cmd.target, signal);
      const { thumb, privateKey } = await identity();
      const next = {
        target: cmd.target,
        peer,
        thumb,
        privateKey,
        port: cmd.port,
      };
      signal.throwIfAborted();
      store.save(next, true);
      return summary(next);
    }
    if (cmd.action === "peerInspect" || !p || cmd.thumb !== p.thumb)
      throw Error();
    if (cmd.action === "peerForget") {
      store.forget();
      return summary();
    }
    if ((await discover(p.target, signal)) !== p.peer) throw Error();
    if (cmd.action === "peerRevoke") {
      if (!p.client || !p.grant) throw Error();
      const result = await post(
        p,
        "/revoke",
        new URLSearchParams({
          client_id: p.client,
          token: p.grant.refresh,
          token_type_hint: "refresh_token",
        }).toString(),
        signal,
      );
      if (result.status !== 200) throw Error();
      delete p.grant;
      store.save(p);
      return summary(p);
    }
    const next = { ...p };
    let code;
    if (cmd.action === "peerAuthorize") {
      if (
        (p.client && cmd.client !== p.client) ||
        (p.grant && p.grant.until > Date.now())
      )
        throw Error();
      next.client = cmd.client;
      next.scope = cmd.scope;
      delete next.grant;
      code = await authorization(
        p.target,
        p.port,
        cmd.client,
        p.thumb,
        cmd.scope,
        signal,
      );
    } else if (!p.grant) throw Error();
    // Persist the spent state before I/O. A crash or uncertain exchange
    // cannot cause a refresh replay from this profile on restart.
    store.save({ ...next, grant: undefined });
    const result = await exchange(next, signal, code);
    next.grant = { refresh: result.refresh_token, until: result.siaas_until };
    store.save(next);
    await ping(next, result.access_token, signal);
    return summary(next);
  }
  return async (req: Request, input: unknown) => {
    requireDesktop(req);
    if (req.method !== "POST") throw Error();
    const cmd = command.parse(input);
    if (cmd.action === "peerInspect") {
      const cert = leaf(cmd.pem);
      return {
        fingerprint: cert.fingerprint256,
        expires: cert.validToDate.getTime(),
      };
    }
    if (running) {
      if (cmd.action === "peerRefresh" && rotating === cmd.thumb)
        return running;
      throw Error("Busy");
    }
    rotating = cmd.action === "peerRefresh" ? cmd.thumb : undefined;
    try {
      running = execute(
        cmd,
        AbortSignal.any([req.signal, AbortSignal.timeout(90000)]),
      );
      return await running;
    } finally {
      running = undefined;
      rotating = undefined;
    }
  };
}

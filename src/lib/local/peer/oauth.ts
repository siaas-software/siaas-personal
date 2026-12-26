import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";
import { SignJWT, calculateJwkThumbprint, exportJWK } from "jose";
import { z } from "zod";
import { digest, token, fingerprint } from "../inbound/proof";
import { scopes } from "../inbound/security";
import { target, issuer, send, json, type Post } from "./channel";

export const requestedScopes = z
  .string()
  .max(512)
  .refine((raw) => {
    const list = raw.split(" ");
    return (
      new Set(list).size === list.length &&
      list.every((s) => z.enum(scopes).safeParse(s).success)
    );
  });
const remaining = z.number().int().min(0).max(128).optional();
export const grant = z.strictObject({
  id: fingerprint.optional(),
  refresh: fingerprint,
  refreshRemaining: remaining,
  until: z.number().int().positive(),
});
export const record = z.strictObject({
  target,
  peer: fingerprint,
  thumb: fingerprint,
  privateKey: z.string().max(512),
  port: z.number().int(),
  client: z.string().uuid().optional(),
  scope: requestedScopes.optional(),
  grant: grant.optional(),
});
export type Peer = z.infer<typeof record>;

export async function identity(pkcs8?: string) {
  const key =
    pkcs8 === undefined
      ? generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey
      : createPrivateKey({
          key: Buffer.from(pkcs8, "base64"),
          format: "der",
          type: "pkcs8",
        });
  const jwk = await exportJWK(createPublicKey(key));
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || jwk.d) throw Error();
  const privateKey = key
    .export({ format: "der", type: "pkcs8" })
    .toString("base64");
  if (pkcs8 !== undefined && privateKey !== pkcs8) throw Error();
  const thumb = await calculateJwkThumbprint(jwk);
  return {
    privateKey,
    thumb,
    async sign(htu: string, access?: string, nonce?: string) {
      return new SignJWT({
        htu,
        htm: "POST",
        jti: token(),
        ...(access ? { ath: digest(access) } : {}),
        ...(nonce ? { nonce } : {}),
      })
        .setIssuedAt()
        .setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk })
        .sign(key);
    },
  };
}

export async function post(
  p: Peer,
  path: Post,
  body: string,
  signal: AbortSignal,
  access?: string,
  mcp?: { catalog: boolean; beforeSend: () => void; call: boolean },
) {
  const key = await identity(p.privateKey);
  if (key.thumb !== p.thumb) throw Error();
  const once = async (nonce?: string) =>
    send(
      p.target,
      {
        path,
        body,
        access,
        catalog: mcp?.catalog,
        beforeSend: mcp?.beforeSend,
        proof: await key.sign(issuer(p.target) + path, access, nonce),
      },
      signal,
    );
  const reply = await once();
  if (
    !mcp?.call &&
    (reply.status === 400 || reply.status === 401) &&
    reply.nonce &&
    /^[\x21-\x7e]{1,256}$/.test(reply.nonce) &&
    (reply.challenge || JSON.parse(reply.body).error === "use_dpop_nonce")
  ) {
    // Only an explicit nonce challenge can result in one second request.
    return once(reply.nonce);
  }
  return reply;
}

export function issued(p: Peer, response: unknown) {
  const url = issuer(p.target);
  const r = z
    .strictObject({
      access_token: fingerprint,
      refresh_token: fingerprint,
      token_type: z.literal("DPoP"),
      expires_in: z.number().int().min(1).max(300),
      scope: z.literal(p.scope!),
      iss: z.literal(url),
      resource: z.literal(url + "/mcp"),
      siaas_jkt: z.literal(p.thumb),
      siaas_instance: z.literal(p.target.instance),
      siaas_peer: z.literal(p.peer),
      siaas_until: z.number().int().positive(),
      siaas_refresh_remaining: remaining,
    })
    .parse(response);
  if (
    !p.scope ||
    !p.client ||
    r.siaas_until <= Date.now() ||
    r.siaas_until > Date.now() + 7 * 86400000 ||
    r.refresh_token === p.grant?.refresh ||
    r.access_token === r.refresh_token ||
    (p.grant && r.siaas_until !== p.grant.until)
  )
    throw Error();
  return r;
}
export async function exchange(
  p: Peer,
  signal: AbortSignal,
  code?: { code: string; code_verifier: string; redirect_uri: string },
) {
  if (!p.client || !p.scope) throw Error();
  const form = new URLSearchParams({
    client_id: p.client,
    resource: issuer(p.target) + "/mcp",
    siaas_peer: p.peer,
  });
  if (code) {
    form.set("grant_type", "authorization_code");
    for (const [k, v] of Object.entries(code)) form.set(k, v);
  } else {
    if (!p.grant || p.grant.until <= Date.now()) throw Error();
    form.set("grant_type", "refresh_token");
    form.set("refresh_token", p.grant.refresh);
    form.set("scope", p.scope);
  }
  return issued(p, json(await post(p, "/token", form.toString(), signal)));
}
// Existing, stateless liveness method only. No negotiation or tool dispatch.
export async function ping(p: Peer, access: string, signal: AbortSignal) {
  const id = token();
  const reply = await post(
    p,
    "/mcp",
    JSON.stringify({ jsonrpc: "2.0", method: "ping", id }),
    signal,
    access,
  );
  // This server returns a single finite legacy ping event.
  const event = /^event: message\r?\ndata: ([^\r\n]+)\r?\n\r?\n$/.exec(
    reply.body,
  );
  const r =
    reply.status === 200 && reply.mime === "text/event-stream" && event
      ? JSON.parse(event[1])
      : json(reply);
  if (
    r.jsonrpc !== "2.0" ||
    r.id !== id ||
    r.error ||
    !r.result ||
    typeof r.result !== "object"
  )
    throw Error();
}

import { X509Certificate } from "node:crypto";
import { request } from "node:https";
import { checkServerIdentity } from "node:tls";
import { z } from "zod";
import { fingerprint } from "../inbound/proof";
import { instancePort } from "../inbound/security";

export const protocol = "2025-11-25";
export const host = "127.0.0.1";
export const target = z.strictObject({
  instance: z.enum(["primary", "secondary"]),
  port: z.number().int(),
  pem: z.string().max(2048),
  fingerprint: z.string().regex(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/),
});
export type Target = z.infer<typeof target>;
export const issuer = (t: Target) => "https://" + host + ":" + t.port;
export function leaf(pem: string) {
  const cert = new X509Certificate(pem);
  if (
    cert.toString().trim() !== pem.trim() ||
    cert.subject !== "CN=SIAAS Personal" ||
    cert.subject !== cert.issuer ||
    cert.ca ||
    cert.subjectAltName !== "IP Address:" + host ||
    !cert.checkIP(host) ||
    cert.publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1" ||
    cert.keyUsage?.join() !== "1.3.6.1.5.5.7.3.1" ||
    !cert.verify(cert.publicKey) ||
    !(
      cert.validFromDate.getTime() <= Date.now() &&
      Date.now() < cert.validToDate.getTime()
    )
  )
    throw Error();
  return cert;
}
export function validate(t: Target) {
  if (
    !instancePort(t.instance === "secondary", t.port) ||
    leaf(t.pem).fingerprint256 !== t.fingerprint
  )
    throw Error();
}
const as = "/.well-known/oauth-authorization-server",
  rs = "/.well-known/oauth-protected-resource/mcp";
type Get = typeof as | typeof rs | `/authorize?${string}`;
export type Post = "/token" | "/revoke" | "/mcp";
type Options =
  | { path: Get }
  | {
      path: Post;
      body: string;
      proof: string;
      access?: string;
      catalog?: boolean;
      beforeSend?: () => void;
    };
type Reply = {
  status: number;
  body: string;
  mime?: string;
  location?: string;
  nonce?: string;
  challenge?: boolean;
};
export async function send(
  t: Target,
  opt: Options,
  signal: AbortSignal,
): Promise<Reply> {
  validate(t);
  const headers: Record<string, string> = {};
  if ("body" in opt) {
    headers.DPoP = opt.proof;
    if (opt.path === "/mcp") {
      if (!opt.access) throw Error();
      headers.Authorization = "DPoP " + opt.access;
      headers.Accept = "application/json, text/event-stream";
      headers["MCP-Protocol-Version"] = protocol;
      headers["Content-Type"] = "application/json";
    } else headers["Content-Type"] = "application/x-www-form-urlencoded";
  }
  if ("body" in opt && Buffer.byteLength(opt.body) > 16384) throw Error();
  const limit = opt.path === "/mcp" && opt.catalog ? 32768 : 16384;
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host,
        port: t.port,
        path: opt.path,
        method: "body" in opt ? "POST" : "GET",
        headers,
        agent: false,
        ca: t.pem,
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
        maxHeaderSize: 8192,
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(
            opt.path.startsWith("/authorize?") ? 61000 : 7000,
          ),
        ]),
        checkServerIdentity: (name, cert) =>
          checkServerIdentity(host, cert) ||
          (name !== host || cert.fingerprint256 !== t.fingerprint
            ? Error("Untrusted peer")
            : undefined),
      },
      (res) => {
        const fail = () => {
          res.destroy();
          reject(Error());
        };
        res.on("error", fail);
        res.on("aborted", fail);
        if (
          res.headers["content-encoding"] ||
          (opt.path === "/mcp" &&
            Object.keys(res.headers).some(
              (k) =>
                k.startsWith("mcp-") &&
                (k !== "mcp-protocol-version" || res.headers[k] !== protocol),
            )) ||
          Object.values(res.headersDistinct).some((v) => v?.length !== 1)
        )
          return fail();
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (b: Buffer) => {
          if ((size += b.length) > limit) fail();
          else chunks.push(b);
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0,
            location = res.headers.location,
            nonce = res.headers["dpop-nonce"];
          if (
            !res.complete ||
            typeof nonce === "object" ||
            (opt.path.startsWith("/authorize?")
              ? status !== 302 || !location
              : !!location || (status >= 300 && status < 400))
          )
            return fail();
          const challenge =
            /^DPoP (?:.*?, *)?error="use_dpop_nonce"(?:,|$)/i.test(
              res.headers["www-authenticate"] ?? "",
            );
          let body;
          try {
            body = new TextDecoder("utf-8", { fatal: true }).decode(
              Buffer.concat(chunks),
            );
          } catch {
            return fail();
          }
          if (
            opt.path === "/mcp" &&
            res.headers["content-type"] &&
            !/^(application\/json|text\/event-stream)(;\s*charset=utf-8)?$/i.test(
              res.headers["content-type"],
            )
          )
            return fail();
          resolve({
            status,
            location,
            nonce,
            challenge,
            mime: res.headers["content-type"]?.split(";")[0].toLowerCase(),
            body,
          });
        });
      },
    );
    req.on("error", () => reject(Error()));
    if (opt.path === "/mcp" && opt.beforeSend) {
      // Only release the request after the pinned handshake and a fresh policy check.
      req.on("socket", (socket) =>
        socket.once("secureConnect", () => {
          try {
            signal.throwIfAborted();
            opt.beforeSend!();
            req.end(opt.body);
          } catch (e) {
            reject(e);
            req.destroy();
          }
        }),
      );
    } else req.end("body" in opt ? opt.body : undefined);
  });
}
export function json(r: Reply) {
  if (r.status !== 200 || r.mime !== "application/json") throw Error();
  return JSON.parse(r.body);
}
export async function discover(t: Target, signal: AbortSignal) {
  const url = issuer(t);
  const a = json(await send(t, { path: as }, signal));
  const b = json(await send(t, { path: rs }, signal));
  const supports = (v: unknown, k: string) => Array.isArray(v) && v.includes(k);
  if (
    a.issuer !== url ||
    a.siaas_instance !== t.instance ||
    a.authorization_endpoint !== url + "/authorize" ||
    a.token_endpoint !== url + "/token" ||
    a.revocation_endpoint !== url + "/revoke" ||
    a.authorization_response_iss_parameter_supported !== true ||
    !supports(a.response_types_supported, "code") ||
    !supports(a.grant_types_supported, "authorization_code") ||
    !supports(a.grant_types_supported, "refresh_token") ||
    !supports(a.code_challenge_methods_supported, "S256") ||
    !supports(a.dpop_signing_alg_values_supported, "ES256") ||
    !supports(b.dpop_signing_alg_values_supported, "ES256") ||
    b.resource !== url + "/mcp" ||
    !Array.isArray(b.authorization_servers) ||
    b.authorization_servers.length !== 1 ||
    b.authorization_servers[0] !== url
  )
    throw Error();
  return fingerprint.parse(a.siaas_peer);
}

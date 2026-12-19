import { createHash, randomBytes } from "node:crypto";
import {
  calculateJwkThumbprint,
  decodeProtectedHeader,
  importJWK,
  jwtVerify,
} from "jose";
import { z } from "zod";

export const token = () => randomBytes(32).toString("base64url");
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("base64url");
export const fingerprint = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const header = z.strictObject({
  typ: z.literal("dpop+jwt"),
  alg: z.literal("ES256"),
  jwk: z.strictObject({
    kty: z.literal("EC"),
    crv: z.literal("P-256"),
    x: fingerprint,
    y: fingerprint,
  }),
});
export async function proof(jwt: string, endpoint: string, access?: string) {
  if (jwt.length > 2048) throw Error();
  const { jwk } = header.parse(decodeProtectedHeader(jwt));
  const key = await importJWK(jwk, "ES256");
  const { payload: p } = await jwtVerify(jwt, key, {
    algorithms: ["ES256"],
    typ: "dpop+jwt",
  });
  if (
    p.htm !== "POST" ||
    p.htu !== endpoint ||
    typeof p.iat !== "number" ||
    !Number.isSafeInteger(p.iat) ||
    Math.abs(Date.now() / 1000 - p.iat) > 60 ||
    typeof p.jti !== "string" ||
    p.jti.length < 12 ||
    p.jti.length > 128 ||
    p.ath !== (access ? digest(access) : undefined)
  )
    throw Error();
  const thumb = await calculateJwkThumbprint(jwk);
  return { thumb, id: digest(thumb + "." + p.jti), until: (p.iat + 61) * 1000 };
}

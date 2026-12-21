import { createServer, get } from "node:http";
import { once } from "node:events";
import { instancePort } from "../inbound/security";
import { digest, token, fingerprint } from "../inbound/proof";
import { host, issuer, send, type Target } from "./channel";

export function callback(t: Target, port: number) {
  if (!instancePort(t.instance === "secondary", port) || port === t.port)
    throw Error();
  return "http://" + host + ":" + port + "/siaas/return";
}
// Only a canonical response from the pinned authorization endpoint can arm
// this listener. Never forward a redirect to a supplied network destination.
export function responseCode(
  raw: string,
  uri: string,
  state: string,
  origin: string,
) {
  const url = new URL(raw);
  const p = url.searchParams;
  if (
    !raw.startsWith(uri + "?") ||
    url.hash ||
    url.origin + url.pathname !== uri ||
    p.size !== 3 ||
    p.get("state") !== state ||
    p.get("iss") !== origin ||
    raw !== uri + "?" + p.toString()
  )
    throw Error();
  if (p.get("error") === "access_denied") throw Error("Consent denied");
  return fingerprint.parse(p.get("code"));
}
export async function authorization(
  t: Target,
  port: number,
  client: string,
  thumb: string,
  scope: string,
  signal: AbortSignal,
) {
  const redirect_uri = callback(t, port),
    code_verifier = token(),
    state = token();
  const query = new URLSearchParams({
    response_type: "code",
    client_id: client,
    redirect_uri,
    scope,
    resource: issuer(t) + "/mcp",
    state,
    code_challenge: digest(code_verifier),
    code_challenge_method: "S256",
    dpop_jkt: thumb,
  });
  let armed: string | undefined,
    received = false;
  const server = createServer(
    { requestTimeout: 3000, headersTimeout: 3000, maxHeaderSize: 4096 },
    (req, res) => {
      if (
        !armed ||
        req.method !== "GET" ||
        req.url !== armed ||
        req.headers.host !== host + ":" + port ||
        req.socket.remoteAddress !== host ||
        req.headers.origin !== undefined ||
        req.headers["transfer-encoding"] ||
        req.headers["content-length"] ||
        Object.entries(req.headersDistinct).some(
          ([k, v]) =>
            v?.length !== 1 ||
            k === "forwarded" ||
            k.startsWith("x-forwarded-"),
        )
      ) {
        res.writeHead(400, { connection: "close" }).end();
        return;
      }
      armed = undefined;
      received = true;
      res
        .writeHead(204, { "cache-control": "no-store", connection: "close" })
        .end();
    },
  );
  server.maxConnections = 4;
  server.setTimeout(3000, (s) => s.destroy());
  const abort = new AbortController();
  const deadline = AbortSignal.any([
    signal,
    abort.signal,
    AbortSignal.timeout(65000),
  ]);
  try {
    server.listen({ host, port, exclusive: true });
    await once(server, "listening", { signal: deadline });
    server.on("error", () => abort.abort());
    const result = await send(
      t,
      { path: ("/authorize?" + query) as `/authorize?${string}` },
      deadline,
    );
    const location = result.location!;
    const code = responseCode(location, redirect_uri, state, issuer(t));
    armed = location.slice(("http://" + host + ":" + port).length);
    await new Promise<void>((ok, fail) => {
      get(
        {
          host,
          port,
          path: armed,
          agent: false,
          signal: AbortSignal.any([deadline, AbortSignal.timeout(3000)]),
        },
        (res) => {
          res.resume();
          if (res.statusCode === 204 && received) ok();
          else fail(Error());
        },
      ).on("error", () => fail(Error()));
    });
    return { code, code_verifier, redirect_uri };
  } finally {
    armed = undefined;
    server.close();
    server.closeAllConnections();
  }
}

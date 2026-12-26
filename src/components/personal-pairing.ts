// Public draft only. Canonical encoding rejects duplicates and extra fields.
// The receiving owner must still compare the proof key, choose rights and consent.
type Pair = {
  endpoint: string;
  fingerprint: string;
  callback: string;
  thumb: string;
};
export function requestText({ endpoint, fingerprint, callback, thumb }: Pair) {
  return JSON.stringify({
    format: "siaas-personal-dpop-v1",
    endpoint,
    fingerprint,
    callback,
    thumb,
  });
}
export function readRequest(text: string, port: number, fingerprint: string) {
  if (text.length > 768) throw Error();
  const r = JSON.parse(text);
  if (
    !r ||
    r.endpoint !== "https://127.0.0.1:" + port + "/mcp" ||
    r.fingerprint !== fingerprint ||
    !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(fingerprint) ||
    typeof r.thumb !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(r.thumb) ||
    typeof r.callback !== "string" ||
    requestText(r) !== text
  )
    throw Error();
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/siaas\/return$/.exec(
    r.callback,
  );
  const slot = (p: number) => p >= 28000 && p <= 28999;
  const value = Number(match?.[1]);
  if (
    !match ||
    value === port ||
    value < 1024 ||
    value > 65535 ||
    slot(port) !== slot(value)
  )
    throw Error();
  return { callback: r.callback as string, thumb: r.thumb as string };
}
export function savePublicRequest(peer: Pair) {
  const link = document.createElement("a");
  link.download = "Personal-DPoP-" + peer.thumb.slice(0, 8) + ".json";
  link.href = URL.createObjectURL(
    new Blob([requestText(peer)], { type: "application/json" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

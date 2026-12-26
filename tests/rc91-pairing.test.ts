import { test } from "node:test";
import assert from "node:assert/strict";
import { readRequest, requestText } from "../src/components/personal-pairing";
const fingerprint = Array(32).fill("DE").join(":");
const pair = {
  endpoint: "https://127.0.0.1:28976/mcp",
  callback: "http://127.0.0.1:28001/siaas/return",
  thumb: "a".repeat(43),
  fingerprint,
};
test("export only public enrollment fields in either direction", () => {
  const record = {
    ...pair,
    client: "test",
    scope: "projects.create",
    until: 12,
  };
  assert.equal(requestText(record), requestText(pair));
  assert.deepEqual(readRequest(requestText(pair), 28976, fingerprint), {
    callback: pair.callback,
    thumb: pair.thumb,
  });
  const reverse = {
    ...pair,
    endpoint: pair.endpoint.replace("28976", "8976"),
    callback: pair.callback.replace("28001", "17861"),
  };
  assert.equal(
    readRequest(requestText(reverse), 8976, fingerprint).callback,
    reverse.callback,
  );
});
test("reject substitution, wrong slot, listener collision and altered certificate", () => {
  const r = requestText(pair);
  for (const raw of [
    r.replace("28976", "28975"),
    r.replace("28001", "28976"),
    r.replace("28001", "17861"),
    r.replace("return", "return?code=x"),
    r.replace("127.0.0.1", "localhost"),
    r.replace("http:", "https:"),
    r.replace(pair.thumb, "x"),
    r.replace(fingerprint, "0"),
  ])
    assert.throws(() => readRequest(raw, 28976, fingerprint));
  assert.throws(() => readRequest(r, 8976, fingerprint));
});
test("no imported rights, name, extra fields, duplicate keys or credentials", () => {
  const r = requestText(pair);
  for (const raw of [
    "",
    "x".repeat(769),
    r.replace("dpop", "bearer"),
    ...["rights", "scope", "name", "token", "thumb", "__proto__"].map(
      (k) => '{"' + k + '":true,' + r.slice(1),
    ),
  ])
    assert.throws(() => readRequest(raw, 28976, fingerprint));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { chatFailureMessage } from "../src/lib/chat-failure";
import { BUILTIN_ACTIONS } from "../src/lib/actions";
test("interruptions distinguish cancellation, expiration, rejection and failure without recommending retry", () => {
  for (const [error, prefix] of [
    [new DOMException("Aborted", "AbortError"), "Response cancelled."],
    [new Error("Approval expired."), "Approval expired;"],
    [new Error("Approval rejected."), "Operation rejected."],
    [new Error("Connection interrupted. saved"), "Connection interrupted."],
    [new Error("private-path-secret"), "Response failed."],
  ] as const) {
    const text = chatFailureMessage(error);
    assert(text.startsWith(prefix));
    assert.match(text, /Reopen the conversation/);
    assert.doesNotMatch(text, /retry|private-path-secret/i);
  }
  assert.equal(
    chatFailureMessage(
      new Error("Authorization was revoked. No output was published. [media-revoked]"),
    ),
    "Authorization was revoked. No output was published. [media-revoked]",
  );
});
test("built-in list sources label is English; immutable built-in identity is preserved", () => {
  const action = BUILTIN_ACTIONS.find((a) => a.id === "builtin:list-sources")!;
  assert.equal(action.name, "List sources");
  assert.equal(action.capability, "list_assistant_sources");
});

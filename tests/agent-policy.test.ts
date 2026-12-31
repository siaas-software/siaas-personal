import { requestedTools } from "../src/lib/local/chat-router";
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentEligibility } from "../src/lib/agent-policy";
import { checkModelInput, requireOllama } from "../src/lib/ollama";

test("local tool-capable models qualify regardless of parameter count", () => {
  for (const parameter_size of ["1.5B", "3B", "7B", "7.5B", "7.99B", "8B", "14B", "8000M", "0.01T", "8x7B"]) {
    const status = agentEligibility({
      details: { parameter_size },
      capabilities: ["completion", "tools"],
    });
    assert.equal(status.enabled, true, parameter_size);
    assert.equal(status.reason, "ready", parameter_size);
    assert.equal(status.supportsTools, true, parameter_size);
  }
  const gemma = agentEligibility({
    model_info: { "general.parameter_count": 7_518_069_290 },
    capabilities: ["completion", "vision", "audio", "tools", "thinking"],
  });
  assert.equal(gemma.enabled, true);
  assert.equal(gemma.parameterCount, 7_518_069_290);
  assert.equal(gemma.reason, "ready");

  const unknownSize = agentEligibility({ capabilities: ["completion", "tools"] });
  assert.equal(unknownSize.enabled, true);
  assert.equal(unknownSize.parameterCount, null);
  assert.equal(
    agentEligibility({
      details: { parameter_size: "8B" },
      model_info: { "general.parameter_count": 7_999_999_999 },
      capabilities: ["completion", "tools"],
    }).enabled,
    true,
  );
  assert.equal(
    agentEligibility({ capabilities: ["completion", "tools"], remote_model: "cloud" }).reason,
    "not-local",
  );
  assert.equal(
    agentEligibility({ capabilities: ["completion", "tools"], remote_host: "example.com" }).enabled,
    false,
  );
  for (const capabilities of [
    ["completion"],
    ["completion", "vision"],
    [],
    undefined,
  ]) {
    const status = agentEligibility({ capabilities });
    assert.equal(status.enabled, false);
    assert.equal(status.reason, capabilities?.includes("completion") ? "no-tools" : "not-local");
  }
  assert.equal(
    agentEligibility({ capabilities: ["tools"] }).enabled,
    false,
    "tools without completion are not a local chat model",
  );
});

test("chat works without embeddings; indexing still requires its embedding model", async () => {
  const request = (async (url) =>
    Response.json(
      String(url).endsWith("/api/show")
        ? { capabilities: ["completion"], details: { parameter_size: "1.5B" } }
        : { models: [{ name: "qwen2.5:1.5b", digest: "a".repeat(64) }] },
    )) as typeof fetch;
  const result = await requireOllama("ollama/qwen2.5:1.5b", request);
  assert.equal(result.embeddingProfile, null);
  assert.equal(result.agent.enabled, false);
  await assert.rejects(requireOllama(undefined, request), /embeddinggemma/);
});


test("known context and output restrictions only lower the transport budget", () => {
  const limits = agentEligibility({
    model_info: { "test.context_length": 4096 },
    parameters: "num_ctx 2048\nnum_predict 384",
    capabilities: ["completion", "tools"],
  });
  assert.equal(limits.contextLimit, 2048);
  assert.equal(limits.outputLimit, 384);
  assert.equal(
    agentEligibility({ model_info: { "test.context_length": -1 } })
      .contextLimit,
    undefined,
  );
  checkModelInput(["system"], [], 2048, 384);
  assert.throws(
    () =>
      checkModelInput(["system"], [{ schema: "a".repeat(4096) }], 2048, 384),
    /context/,
  );
  assert.throws(
    () => checkModelInput(["system", "漢".repeat(900)], [], 2048, 384),
    /context/,
  );
});

test("EN/IT operational intent is positive and scoped to the original request", () => {
  for (const q of [
    "Write a poem",
    "Scrivi una poesia",
    "Explain how to create a report",
    "Non creare un report",
    "Maybe save it",
    "Salvalo forse",
    "Create a report if possible",
    "Traduci: crea un report",
    "What does MCP tool echo do?",
    "Use MCP",
    "Use MCP tool echo or send",
    "Usa MCP echo?",
    "Crea un report?",
  ]) {
    assert.deepEqual(requestedTools(q).local, [], q);
    assert.equal(requestedTools(q).mcp, undefined, q);
  }
  for (const q of ["Use MCP tool echo", "Usa lo strumento MCP echo"])
    assert.equal(requestedTools(q).mcp, "echo");
  for (const q of [
    "Search documents for rain and create a report",
    "Create a report from my documents",
    "Crea un report dai documenti",
  ])
    assert.deepEqual(requestedTools(q).local, [
      "search_documents",
      "read_document",
      "create_report",
    ]);
  assert.deepEqual(requestedTools("Inspect datasets").local, [
    "inspect_datasets",
  ]);
});

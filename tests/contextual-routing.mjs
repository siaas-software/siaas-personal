// Run with node --import tsx. Identical synthetic transport on both revisions.
// Set SIAAS_COMPARE_CONTROL=1 only on the published control checkout.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureEnv } from "./rc71-profile.mjs";
import { ExecutionEventStore } from "../src/lib/local/execution-events";
import { localDatabase } from "../src/lib/local/database";
import { LOCAL_USER_ID as tenant_id } from "../src/lib/runtime";
import { executeAssistantTask } from "../src/lib/local/assistant-execution";

process.env.SIAAS_RUNTIME = "desktop";
const control = process.env.SIAAS_COMPARE_CONTROL === "1";
const root = mkdtempSync(join(tmpdir(), "siaas-routing-"));
Object.assign(process.env, fixtureEnv(root));
const db = localDatabase();
const project = db.put("projects", { tenant_id, name: "Synthetic" });
const assistant = db.put("assistants", {
  tenant_id,
  project_id: project.id,
  model_id: "ollama/test:1b",
  name: "Synthetic",
  instructions: "Answer briefly.",
});
const original = globalThis.fetch;
let http, chats, events;
let metadata = { capabilities: ["completion", "tools"] };
globalThis.fetch = async (input, init) => {
  const path = new URL(input).pathname;
  http.push(path);
  if (path === "/api/tags")
    return Response.json({
      models: [{ name: "test:1b", digest: "a".repeat(64) }],
    });
  if (path === "/api/show") return Response.json(metadata);
  assert.equal(path, "/api/chat");
  const body = JSON.parse(init.body);
  chats.push(body);
  const message = { role: "assistant", content: "OK" };
  return new Response(
    [
      { message, done: false },
      {
        message: { role: "assistant", content: "" },
        done: true,
        prompt_eval_count: 20,
        eval_count: 1,
      },
    ]
      .map((x) => JSON.stringify({ ...x, model: body.model }))
      .join("\n") + "\n",
    { headers: { "Content-Type": "application/x-ndjson" } },
  );
};
const cases = [
  ["math", "Calculate 17 × 3", "Quanto fa 17 × 3", []],
  [
    "writing",
    "Write a short poem about rain",
    "Scrivi una breve poesia sulla pioggia",
    [],
  ],
  [
    "report",
    "Create a downloadable report about rain",
    "Crea un report scaricabile sulla pioggia",
    ["create_report"],
  ],
  [
    "documents",
    "Search my documents for rain",
    "Cerca nei documenti la pioggia",
    ["search_documents", "read_document"],
  ],
  [
    "datasets",
    "Query my datasets for rain",
    "Interroga i miei dataset sulla pioggia",
    ["inspect_datasets", "query_datasets"],
  ],
];
async function run([name, en, it, expected], i) {
  http = [];
  chats = [];
  events = [];
  const applicationTraceId = crypto.randomUUID();
  const started = performance.now();
  const result = await executeAssistantTask({
    db,
    assistant,
    applicationTraceId,
    question: i % 2 ? it : en,
    language: i % 2 ? "it" : "en",
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
  });
  const elapsed = performance.now() - started;
  assert.equal(result.status, "complete", result.error);
  assert.equal(events[0].agent_mode, result.agentMode);
  if (name === "math") {
    assert.equal(result.text, "51");
    assert.deepEqual(http, []);
  } else assert.equal(chats.length, 1);
  const tools = chats[0]?.tools;
  if (!control) {
    assert.deepEqual(tools?.map((t) => t.function.name) ?? [], expected);
    assert.equal(result.agentMode, Boolean(expected.length));
    if (name === "writing") {
      assert.deepEqual(http, ["/api/tags", "/api/show", "/api/chat"]);
      assert.equal(
        db.sql
          .prepare(
            "SELECT count(*) n FROM execution_events WHERE kind='tool.started' AND trace_id=?",
          )
          .get(applicationTraceId).n,
        0,
      );
    }
  }
  return {
    elapsed,
    active: Number(result.agentMode),
    schemas: tools?.length ?? 0,
    bytes: tools ? Buffer.byteLength(JSON.stringify(tools)) : 0,
    calls: chats.length,
    inputBytes: chats.length
      ? Buffer.byteLength(JSON.stringify([chats[0].messages, tools]))
      : 0,
  };
}
try {
  for (const c of cases) await run(c, 0);
  for (const c of cases) {
    const cpu = process.cpuUsage();
    const rows = [];
    for (let i = 0; i < 30; i++) rows.push(await run(c, i));
    const { user, system } = process.cpuUsage(cpu);
    const times = rows.map((r) => r.elapsed).sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        name: c[0],
        ...rows[0],
        active: rows.filter((r) => r.active).length,
        p50: (times[14] + times[15]) / 2,
        p95: times[28],
        cpuMs: (user + system) / 1000,
        rss: process.memoryUsage().rss,
      }),
    );
  }
  if (!control) {
    // Additional assertions are outside the measured sample.
    async function check(question, extra = {}) {
      chats = [];
      http = [];
      events = [];
      const result = await executeAssistantTask({
        db,
        assistant,
        question,
        language: "en",
        signal: new AbortController().signal,
        emit: (e) => events.push(e),
        ...extra,
      });
      assert.equal(events[0].agent_mode, result.agentMode);
      return result;
    }
    for (const model_id of [assistant.model_id, null]) {
      for (const [question, path] of [
        ["/help", "help"],
        ["/aiuto", "help"],
        ["17 × 3", "arithmetic"],
        ["17 +", "clarify"],
        ["Calcola 17 +", "clarify"],
      ]) {
        const response = await check(question, {
          assistant: { ...assistant, model_id },
        });
        assert.equal(response.executionPath, path);
        assert.equal(response.status, "complete");
        assert.deepEqual(http, []);
      }
    }
    await assert.rejects(
      check("Write a poem", { assistant: { ...assistant, model_id: null } }),
      /local model/,
    );
    for (const text of [
      "Maybe send it",
      "Forse invialo",
      "Verifica recupero errore",
      "Explain how to create a report",
    ]) {
      const result = await check(text);
      assert.equal(result.agentMode, false);
      assert.equal(chats[0].tools, undefined);
    }
    const projectRunId = crypto.randomUUID();
    new ExecutionEventStore(db).append({
      projectId: project.id,
      sessionId: projectRunId,
      traceId: projectRunId,
      kind: "session.started",
    });
    const delegated = await check("Hello", {
      projectRunId,
      history: [{ role: "user", content: "PRIVATE" }],
      handoff: {
        assistantId: crypto.randomUUID(),
        text: "Create a report from my documents",
      },
    });
    assert.equal(delegated.agentMode, false);
    assert.doesNotMatch(JSON.stringify(chats), /PRIVATE/);
    assert.equal(chats[0].tools, undefined);
    const history = Array.from({ length: 8 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: String(i).repeat(i === 2 ? 2001 : 50),
    }));
    await check("Write a poem", { history });
    assert.deepEqual(
      chats[0].messages.slice(1, -1),
      history
        .slice(-6)
        .map((m) => ({ ...m, content: m.content.slice(0, 2000) })),
    );
    metadata = {
      capabilities: ["completion"],
      parameters: "num_ctx 2048\nnum_predict 384",
    };
    await check("Write a poem", { history });
    assert.deepEqual(chats[0].messages.slice(1, -1), history.slice(-2));
    await run(cases[1], 1);
    assert.equal(chats[0].options.num_ctx, 2048);
    assert.equal(chats[0].options.num_predict, 384);
    assert.equal((await check("Create a report")).agentMode, false);
    assert.equal(chats[0].tools, undefined);
    metadata = {
      capabilities: ["completion", "tools"],
      parameters: "num_ctx 4096\nnum_predict 512",
    };
    assert.equal((await check("Create a report")).agentMode, true);
    assert.equal(chats[0].options.num_ctx, 4096);
    assert.equal(chats[0].options.num_predict, 512);
    metadata.parameters = "num_ctx 512";
    for (const q of ["Create a report", "Write a poem"]) {
      assert.equal((await check(q)).status, "error");
      assert.deepEqual(chats, []);
    }
    const doc = db.put("documents", {
      tenant_id,
      assistant_id: assistant.id,
      status: "ready",
      title: "Rain",
    });
    const source = db.put("document_chunks", {
      tenant_id,
      assistant_id: assistant.id,
      document_id: doc.id,
      position: 0,
      content: "rain",
    });
    for (const q of ["Search documents: rain", "Cerca documenti: rain"]) {
      const result = await check(q);
      assert.equal(result.executionPath, "document");
      assert.deepEqual(
        result.sources.map((s) => s.id),
        [source.id],
      );
      assert.deepEqual(http, []);
    }
  }
} finally {
  globalThis.fetch = original;
  db.close();
  globalThis.releaseProfile?.();
  rmSync(root, { recursive: true, force: true });
}

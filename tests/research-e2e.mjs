import { fixtureEnv } from "./rc71-profile.mjs";
// Compiled desktop API + SQLite + local Ollama and configured website fixtures.
// No browser, Docker daemon, real Internet search or model download is used.
// Run after desktop:build: node --import tsx tests/research-e2e.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LocalDatabase } from "../src/lib/local/database.ts";
import { LOCAL_USER_ID } from "../src/lib/runtime.ts";
const directory = await mkdtemp(join(tmpdir(), "siaas-unified-e2e-"));
let siteCalls = 0,
  app,
  db;
let logs = "";
const site = createServer((req, res) => {
  siteCalls++;
  assert.equal(req.method, "GET");
  assert.equal(req.url, "/docs");
  assert(!JSON.stringify(req.headers).includes("PRIVATE"));
  res.setHeader("Content-Type", "text/html");
  res.end(
    "<html><title>Configured site</title><body>Public astronomy background. A partial website citation for this question.</body></html>",
  );
});
const ollama = createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const b = raw ? JSON.parse(raw) : {};
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/tags")
    return res.end(
      JSON.stringify({
        models: [
          { name: "test:1.5b", digest: "a".repeat(64) },
          { name: "test:8b", digest: "b".repeat(64) },
        ],
      }),
    );
  if (req.url === "/api/show")
    return res.end(
      JSON.stringify({
        capabilities: [
          "completion",
          ...(b.model?.includes("8b") ? ["tools"] : []),
        ],
        details: { parameter_size: b.model?.includes("8b") ? "8B" : "1.5B" },
        model_info: {
          "general.parameter_count": b.model?.includes("8b") ? 8e9 : 1.5e9,
        },
      }),
    );
  if (req.url === "/api/ps") return res.end('{"models":[]}');
  if (req.url === "/api/chat") {
    assert(!raw.includes("Prepara SOLO un oggetto JSON"));
    const answer = "Answer using local and available public sources [1] [2].";
    return res.end(
      JSON.stringify({
        model: b.model,
        created_at: new Date().toISOString(),
        message: { role: "assistant", content: answer },
        done: true,
        done_reason: "stop",
        prompt_eval_count: 50,
        eval_count: 20,
      }) + "\n",
    );
  }
  res.writeHead(404).end("{}");
});
for (const s of [site, ollama])
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
const preload = join(directory, "public-site-fixture.mjs");
await writeFile(
  preload,
  `import http from 'node:http'; import dns from 'node:dns'; import {syncBuiltinESMExports} from 'node:module';
const get=http.get,lookup=dns.promises.lookup;
dns.promises.lookup=async function(host,options){if(host==='research.example.org')return [{address:'93.184.216.34',family:4}];return lookup.call(this,host,options);};
http.get=function(url,options,callback){if(new URL(url).hostname==='research.example.org'){return get.call(this,new URL('http://127.0.0.1:${site.address().port}'+new URL(url).pathname),{...options,lookup:undefined},callback);}return get.call(this,url,options,callback);};
syncBuiltinESMExports();`,
);
const probe = createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const origin = `http://127.0.0.1:${port}`,
  key = "unified-fixture-key-".repeat(4);
const headers = {
  "Content-Type": "application/json",
  origin,
  "x-siaas-desktop-key": key,
};
async function api(path, body, method = body ? "POST" : "GET") {
  const r = await fetch(origin + path, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const raw = await r.text();
  assert(r.ok, `${path}: ${r.status} ${raw}\n${logs}`);
  return JSON.parse(raw);
}
async function chat(id, question = "public astronomy facts") {
  const r = await fetch(origin + "/api/chat", {
    method: "POST",
    headers,
    body: JSON.stringify({ conversation_id: id, question, ...(process.env.SIAAS_TEST_ACTION_ID ? { action_id: process.env.SIAAS_TEST_ACTION_ID } : {}) }),
  });
  assert(r.ok);
  const events = (await r.text()).trim().split("\n").map(JSON.parse);
  assert(
    !events.some((e) => e.type === "error"),
    JSON.stringify(events) + logs,
  );
  return (await api(`/api/conversations/${id}`)).messages.at(-1);
}
try {
  app = spawn(
    process.execPath,
    ["--import", preload, resolve(".next/standalone/server.js")],
    {
      cwd: resolve(".next/standalone"),
      env: {
        ...process.env,
        ...fixtureEnv(directory),
        SIAAS_RUNTIME: "desktop",
        VERCEL: "0",
        SIAAS_DESKTOP_KEY: key,
        SIAAS_DESKTOP_ORIGIN: origin,
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        OLLAMA_BASE_URL: `http://127.0.0.1:${ollama.address().port}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  app.stdout.on("data", (d) => (logs += d));
  app.stderr.on("data", (d) => (logs += d));
  let ready = false;
  for (let n = 0; n < 100; n++) {
    try {
      await api("/api/workspace");
      ready = true;
      break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  assert(ready, logs);
  const permanentKnowledge = () =>
    JSON.stringify(
      ["knowledge_sources", "documents", "document_chunks"].map((table) =>
        db.rows(table),
      ),
    );
  const project = await api("/api/projects", { name: "Unified" });
  db = new LocalDatabase(fixtureEnv(directory).SIAAS_DATA_DIR);
  const assistants = [];
  for (const mode of ["documents", "sites", "web"]) {
    const a = await api("/api/assistants", {
      project_id: project.id,
      name: mode,
      model_id: "ollama/test:1.5b",
      research: {
        mode,
        websites: [{ url: "http://research.example.org/docs", scope: "page" }],
      },
    });
    const doc = db.put("documents", {
      tenant_id: LOCAL_USER_ID,
      assistant_id: a.id,
      title: "PRIVATE local planning",
      status: "ready",
    });
    db.put("document_chunks", {
      tenant_id: LOCAL_USER_ID,
      assistant_id: a.id,
      document_id: doc.id,
      content: "Astronomy scheduling PRIVATE source information",
      position: 0,
    });
    const c = await api("/api/conversations", { assistant_id: a.id });
    const knowledgeBefore = permanentKnowledge();
    const before = siteCalls;
    const message = await chat(c.id);
    assert.equal(
      permanentKnowledge(),
      knowledgeBefore,
      "On-demand site evidence must not change permanent knowledge",
    );
    assert.equal(message.agent_mode, false);
    assert(message.sources.some((s) => s.document_id === doc.id));
    assert.equal(siteCalls > before, mode !== "documents");
    if (mode === "documents") {
      await api(
        `/api/assistants/${a.id}`,
        {
          name: mode,
          model_id: "ollama/test:1.5b",
          research: { ...a.research, websitesConfirmed: true },
        },
        "PATCH",
      );
      const confirmed = await chat(c.id);
      assert(confirmed.sources.some((s) => s.kind === "website"));
      assert.equal(permanentKnowledge(), knowledgeBefore);
    } else assert(message.sources.some((s) => s.kind === "website"));
    assistants.push({ a, c });
  }
  const { a, c } = assistants[1];
  const legacy = {...a.research, advancedWebResearch: true};
  db.put("assistants", {...db.get("assistants",a.id), research: legacy},true);
  const oldWorkspace = db.get("workspaces",LOCAL_USER_ID);
  db.put("workspaces",{...oldWorkspace, experimental_features: {advancedWebResearch:true, advancedReasoning:true}},true);
  const before = permanentKnowledge();
  const message = await chat(c.id);
  assert(message.sources.some(s=>s.kind==="website"));
  assert(message.sources.every(s=>s.kind!=="web"));
  assert.equal(permanentKnowledge(),before);
  const persisted = new LocalDatabase(fixtureEnv(directory).SIAAS_DATA_DIR);
  try {
    assert.deepEqual(persisted.get("assistants",a.id).research,legacy);
    assert.deepEqual(persisted.get("workspaces",LOCAL_USER_ID).experimental_features,{advancedWebResearch:true,advancedReasoning:true});
    assert(persisted.rows("messages").some(m=>m.sources?.some(s=>s.kind==="website")));
  } finally { persisted.close(); }
  console.log("PASS: configured website consent, bounded source consultation, persistence and inert legacy preferences.");
} finally {
  app?.kill();
  if (app && app.exitCode === null)
    await new Promise((r) => app.once("exit", r));
  db?.close();
  for (const s of [site, ollama]) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  await rm(directory, { recursive: true, force: true });
}

// Run with the selected checkout as cwd so the published baseline also
// uses its own profile policy, database, schema, runtime and server.
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

export async function desktop(secondary = false, sibling, respond) {
  const local = async (path) => {
    const mod = await import(pathToFileURL(resolve(path)).href);
    return mod.default ?? mod;
  };
  const { fixtureEnv } = await local("tests/rc71-profile.mjs");
  const { LocalDatabase } = await local("src/lib/local/database.ts");
  const { ExecutionEventStore } = await local("src/lib/local/execution-events.ts");
  const { LOCAL_USER_ID: tenant_id } = await local("src/lib/runtime.ts");
  const dir = sibling?.dir ?? mkdtempSync(join(tmpdir(), "siaas-rc8-"));
  const env = fixtureEnv(dir, secondary);
  const db = new LocalDatabase(env.SIAAS_DATA_DIR);
  const events = new ExecutionEventStore(db);
  const project = db.put("projects", {
    tenant_id,
    name: "Studio",
    permissions: { rules: [{ capability: "mcp.write", decision: "allow" }] },
  });
  const member = (name, project_id = project.id) =>
    db.put("assistants", { tenant_id, project_id, name, model_id: "ollama/plain:1b" });
  const a = member("Aurora"),
    b = member("Orion");
  const outside = member("Other project", db.put("projects", { tenant_id, name: "Other" }).id);
  db.put(
    "projects",
    {
      ...project,
      orchestration: {
        enabled: true,
        assistant_ids: [a.id, b.id],
        max_steps: 4,
        share_results: false,
        instructions: "",
      },
    },
    true,
  );
  const chat = (actor = a, title = "Studio") =>
    db.put("conversations", { tenant_id, assistant_id: actor.id, title }).id;
  function seed(id, count, question = "Cedar Harbor is the chosen name.", answer = "Cedar Harbor.") {
    const actor = db.get("assistants", db.get("conversations", id).assistant_id);
    for (let i = 0; i < count; i++) {
      const traceId = randomUUID();
      const scope = { projectId: project.id, assistantId: actor.id, sessionId: id, traceId };
      const stamp = Date.UTC(2026, 10, 1, 8, 0, i * 2);
      const fields = {
        tenant_id,
        assistant_id: actor.id,
        conversation_id: id,
        ...(actor.project_revision
          ? { chat_trace_id: traceId, chat_project_revision: actor.project_revision }
          : {}),
      };
      db.put("messages", {
        ...fields,
        role: "user",
        content: question,
        created_at: new Date(stamp).toISOString(),
      });
      db.put("messages", {
        ...fields,
        role: "assistant",
        content: answer,
        agent_mode: false,
        execution_path: "model",
        created_at: new Date(stamp + 1).toISOString(),
      });
      events.append({ ...scope, kind: "session.started" });
      events.append({ ...scope, kind: "router.decision", details: { execution_path: "model" } });
      events.append({ ...scope, kind: "model.completed" });
      events.append({ ...scope, kind: "execution.completed" });
    }
  }
  async function listen(s) {
    s.listen(0, "127.0.0.1");
    await once(s, "listening");
    return s.address().port;
  }
  const prompts = [];
  let offline = false;
  const mock = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const input = raw ? JSON.parse(raw) : {};
    if (req.url === "/api/chat") {
      prompts.push(input.messages);
      if (respond) return respond(input, res);
      res.setHeader("Content-Type", "application/x-ndjson");
      return res.end(
        JSON.stringify({ message: { content: "Cedar Harbor." }, done: false }) +
          "\n" +
          JSON.stringify({ done: true, done_reason: "stop", prompt_eval_count: 15, eval_count: 3 }) +
          "\n",
      );
    }
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify(
        req.url === "/api/tags"
          ? { models: [{ name: "plain:1b", size: 100, digest: "a".repeat(64) }] }
          : req.url === "/api/show"
            ? { capabilities: ["completion"], model_info: { "general.parameter_count": 1e9 } }
            : req.url === "/api/version"
              ? { version: "0.40.16" }
              : { models: [] },
      ),
    );
  });
  const mockPort = await listen(mock);
  const server = createServer(),
    port = await listen(server);
  server.close();
  const origin = "http://127.0.0.1:" + port;
  const key = randomUUID();
  const headers = { origin, "x-siaas-desktop-key": key, "Content-Type": "application/json" };
  let proc,
    logs = "";
  async function get(path, body, expected = 200, method = body ? "POST" : "GET") {
    const res = await fetch(origin + path, {
      method,
      headers,
      signal: AbortSignal.timeout(15000),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const raw = await res.text();
    assert.equal(res.status, expected, path + " " + raw.slice(0, 120));
    return path === "/api/chat" ? raw : raw ? JSON.parse(raw) : null;
  }
  async function start(readyPath = "/api/conversations?assistant=" + a.id) {
    const start = performance.now();
    const cwd = resolve(".next/standalone");
    proc = spawn(
      process.execPath,
      [
        "-e",
        `
      process.on('message',q=>{if(q==='sample') process.send({cpu:process.cpuUsage(),rss:process.memoryUsage.rss(),peak:process.resourceUsage().maxRSS})});
      require('./server.js');
    `,
      ],
      {
        cwd,
        env: {
          ...process.env,
          ...env,
          PORT: String(port),
          HOSTNAME: "127.0.0.1",
          NODE_ENV: "production",
          SIAAS_RUNTIME: "desktop",
          SIAAS_DESKTOP_DEV: "0",
          SIAAS_DESKTOP_KEY: key,
          SIAAS_DESKTOP_ORIGIN: origin,
          OLLAMA_BASE_URL: "http://127.0.0.1:" + mockPort,
          NEXT_TELEMETRY_DISABLED: "1",
          VERCEL: "0",
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    proc.stderr.on("data", (s) => (logs += s));
    proc.stdout.resume();
    for (let i = 0; i < 350; i++) {
      if (proc.exitCode !== null) break;
      try {
        await get(readyPath);
        return performance.now() - start;
      } catch (e) {
        if (e.name !== "TypeError") throw e;
      }
      await wait(10);
    }
    throw Error("Server failed to start " + logs.slice(-240));
  }
  async function stop() {
    if (proc && proc.exitCode === null && !proc.signalCode) {
      const ended = once(proc, "exit");
      proc.kill("SIGTERM");
      await ended;
    }
  }
  async function disconnect() {
    if (offline) return;
    offline = true;
    const done = once(mock, "close");
    mock.close();
    mock.closeAllConnections();
    await done;
  }
  async function sample() {
    const result = once(proc, "message", { signal: AbortSignal.timeout(5000) });
    proc.send("sample");
    return (await result)[0];
  }
  async function close() {
    await stop();
    await disconnect();
    db.close();
    if (!sibling) rmSync(dir, { recursive: true, force: true });
  }
  return {
    dir,
    db,
    project,
    a,
    b,
    outside,
    tenant_id,
    chat,
    seed,
    origin,
    headers,
    key,
    get,
    start,
    stop,
    close,
    disconnect,
    prompts,
    sample,
  };
}

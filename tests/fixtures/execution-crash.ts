import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { LocalDatabase } from "../../src/lib/local/database";
import { beginExecution, finishExecution } from "../../src/lib/local/execution-recovery";
import { runNativeOperation } from "../../src/lib/local/native-permissions";
import { LOCAL_USER_ID as tenant_id } from "../../src/lib/runtime";

// Abrupt process exit, without lease release, DB.close or caller cleanup.
// The marker stands in for an external peer. No real service is contacted.
async function crash() {
  const [, , dir, phase, sessionId, request] = process.argv;
  const db = new LocalDatabase(dir);
  const assistant_id = db.get("conversations", sessionId)!.assistant_id;
  const projectId = db.get("assistants", assistant_id)!.project_id;
  const fields = { tenant_id, assistant_id, conversation_id: sessionId };
  const turn = db.startChatTurn(
    sessionId,
    { ...fields, role: "user", content: "private" },
    { ...fields, role: "assistant", status: "pending", content: "partial" },
    request,
  );
  if (turn.status !== "accepted") throw new Error("Missing test lease.");
  const scope = { projectId, sessionId, traceId: turn.traceId, lease: turn.lease };
  if (phase === "reserved") process.exit(73);
  beginExecution(db, scope, assistant_id);
  if (phase === "before") process.exit(73);
  const file = phase === "write";
  await runNativeOperation(
    db,
    assistant_id,
    scope,
    new AbortController().signal,
    file ? "create_report" : "mcp_call",
    { token: "secret-marker" },
    () => {
      appendFileSync(join(dir, "effect"), file ? "first chunk" : "call");
      if (file || phase === "dispatched") process.exit(73);
    },
    file ? undefined : { capability: "mcp.fixture", assigned: () => true },
  );
  if (phase === "receipt") process.exit(73);
  finishExecution(db, scope, assistant_id, "completed", () => {
    const reply = db.rows("messages").find((m) => m.role === "assistant")!;
    db.put("messages", { ...reply, content: "final", status: "complete" }, true);
    if (phase === "transaction") process.exit(73);
  });
  process.exit(73);
}
void crash();

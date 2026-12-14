import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { LocalDatabase } from "../src/lib/local/database";
import { LOCAL_USER_ID } from "../src/lib/runtime";
import { runNativeOperation } from "../src/lib/local/native-permissions";
import {
  saveMedia,
  settings,
  setSettings,
} from "../src/lib/local/media/service";
import {
  decideApproval,
  pendingApprovals,
} from "../src/lib/local/operation-approval";
import { guardedWorker, workerArgs } from "../src/lib/local/media/worker";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "media-revoke-")),
    db = new LocalDatabase(dir);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const project = db.put("projects", {
    tenant_id: LOCAL_USER_ID,
    name: "A",
    permissions: {
      rules: [{ capability: "media.process", decision: "allow" }],
    },
  });
  const a = db.put("assistants", {
    tenant_id: LOCAL_USER_ID,
    project_id: project.id,
    name: "A",
  });
  const other = db.put("projects", { tenant_id: LOCAL_USER_ID, name: "B" });
  setSettings(db, { enabled: true, threads: 1 });
  const controller = new AbortController();
  const scope = {
    projectId: project.id,
    sessionId: randomUUID(),
    traceId: randomUUID(),
  };
  const permission = (decision: string) =>
    db.put(
      "projects",
      {
        ...db.get("projects", project.id),
        permissions: { rules: [{ capability: "media.process", decision }] },
      },
      true,
    );
  return { db, dir, project, a, other, controller, scope, permission };
}
function start(f: ReturnType<typeof fixture>, durationMs = 10000) {
  let ready!: () => void;
  const started = new Promise<void>((r) => (ready = r));
  let pid = 0,
    exited = 0;
  const stage = join(f.dir, "fixture-stage-" + randomUUID());
  mkdirSync(stage);
  const result = runNativeOperation(
    f.db,
    f.a.id,
    f.scope,
    f.controller.signal,
    "media_process",
    {},
    async (validate, signal) => {
      const executable =
        process.platform === "linux" ? guardedWorker : process.execPath;
      const args =
        process.platform === "linux"
          ? workerArgs("ffmpeg", "/bin/sleep", [String(durationMs / 1000)])
          : ["-e", `setTimeout(()=>{},${durationMs})`];
      const child = spawn(executable, args, {
        stdio: "ignore",
        signal,
        killSignal: "SIGKILL",
      });
      pid = child.pid!;
      try {
        await new Promise<void>((resolve, reject) => {
          let error: Error | undefined;
          child.on("error", (e) => {
            error = e;
          });
          child.once("spawn", ready);
          child.once("close", (code) => {
            exited = performance.now();
            if (signal.aborted) reject(signal.reason);
            else if (error) reject(error);
            else if (code !== 0)
              reject(new Error("Fixture backend exit " + code));
            else resolve();
          });
        });
        saveMedia(
          f.db,
          f.project.id,
          f.a.id,
          "image/png",
          Buffer.from("fixture"),
          validate,
        );
      } finally {
        rmSync(stage, { recursive: true, force: true });
      }
    },
    undefined,
    () => settings(f.db).enabled,
  );
  // The test may perform writes before awaiting; observe immediately, never suppress its assertion.
  result.catch(() => {});
  return { started, result, pid: () => pid, exited: () => exited, stage };
}
for (const change of [
  "permission",
  "membership",
  "configuration",
  "transient-deny",
  "other-connection",
] as const)
  test(
    "active owned subprocess revoked by " + change,
    { timeout: 4000 },
    async (t) => {
      const f = fixture(t),
        run = start(f);
      await run.started;
      await delay(30);
      const at = performance.now();
      if (change === "permission") f.permission("deny");
      if (change === "transient-deny") {
        f.permission("deny");
        f.permission("allow");
      }
      if (change === "membership")
        f.db.put("assistants", { ...f.a, project_id: f.other.id }, true);
      if (change === "configuration")
        setSettings(f.db, { enabled: false, threads: 1 });
      if (change === "other-connection") {
        const second = new LocalDatabase(f.dir);
        second.put(
          "projects",
          {
            ...f.project,
            permissions: {
              rules: [{ capability: "media.process", decision: "deny" }],
            },
          },
          true,
        );
        second.close();
      }
      await assert.rejects(
        run.result,
        (e: any) => e.reason === "media-revoked",
      );
      assert(
        run.exited() - at < 750,
        "revocation-to-close must stay below 750ms in this fixture",
      );
      t.diagnostic(
        `revocation-to-subprocess-close ${(run.exited() - at).toFixed(2)} ms; bound 750 ms`,
      );
      assert.throws(() => process.kill(run.pid(), 0), { code: "ESRCH" });
      assert(!existsSync(run.stage));
      assert.equal(
        f.db.sql.prepare("SELECT count(*) n FROM media_files").get()!.n,
        0,
      );
      assert.equal(
        f.db.sql
          .prepare(
            "SELECT kind FROM execution_events WHERE trace_id=? ORDER BY sequence DESC LIMIT 1",
          )
          .get(f.scope.traceId)!.kind,
        "tool.revoked",
      );
    },
  );

test(
  "unrelated project, assistant label and workspace settings leave owned job alive; user cancel remains distinct",
  { timeout: 4000 },
  async (t) => {
    const f = fixture(t),
      run = start(f);
    await run.started;
    f.db.put(
      "projects",
      {
        ...f.other,
        permissions: {
          rules: [{ capability: "media.process", decision: "deny" }],
        },
      },
      true,
    );
    f.db.put("assistants", { ...f.a, name: "renamed" }, true);
    f.db.put(
      "projects",
      {
        ...f.project,
        permissions: {
          rules: [
            { capability: "media.process", decision: "allow" },
            { capability: "documents.read", decision: "deny" },
          ],
        },
      },
      true,
    );
    const w = f.db.get("workspaces", LOCAL_USER_ID)!;
    f.db.put("workspaces", { ...w, name: "unrelated" }, true);
    await delay(80);
    assert.equal(run.exited(), 0);
    f.controller.abort();
    await assert.rejects(run.result);
    assert.equal(
      f.db.sql
        .prepare(
          "SELECT kind FROM execution_events WHERE trace_id=? ORDER BY sequence DESC LIMIT 1",
        )
        .get(f.scope.traceId)!.kind,
      "tool.cancelled",
    );
  },
);
test("stale Ask cannot be reused after deny/allow resurrection", async (t) => {
  const f = fixture(t);
  f.permission("ask");
  let invoked = false;
  const p = runNativeOperation(
    f.db,
    f.a.id,
    f.scope,
    f.controller.signal,
    "media_process",
    {},
    () => {
      invoked = true;
    },
    undefined,
    () => true,
  );
  const [pending] = pendingApprovals(f.db, f.project.id);
  assert(pending);
  f.permission("deny");
  f.permission("ask");
  assert.equal(
    decideApproval(f.db, f.project.id, pending.id, "approved"),
    false,
  );
  await assert.rejects(p, /invalidated/);
  assert(!invoked);
});
test("cross-project caller never starts a subprocess", async (t) => {
  const f = fixture(t);
  let invoked = false;
  await assert.rejects(
    runNativeOperation(
      f.db,
      f.a.id,
      { ...f.scope, projectId: f.other.id },
      f.controller.signal,
      "media_process",
      {},
      () => {
        invoked = true;
      },
      undefined,
      () => true,
    ),
  );
  assert(!invoked);
});
test("artifact commit rejects synchronous revoke before timer, but preserves completed pre-revoke commit", async (t) => {
  const f = fixture(t);
  const run = (revoke: boolean) =>
    runNativeOperation(
      f.db,
      f.a.id,
      { ...f.scope, traceId: randomUUID() },
      f.controller.signal,
      "media_process",
      {},
      async (validate) => {
        if (revoke) f.permission("deny");
        const id = saveMedia(
          f.db,
          f.project.id,
          f.a.id,
          "image/png",
          Buffer.from("fixture"),
          validate,
        );
        f.permission("deny");
        return id;
      },
      undefined,
      () => true,
    );
  await assert.rejects(run(true), (e: any) => e.reason === "media-revoked");
  assert.equal(
    f.db.sql.prepare("SELECT count(*) n FROM media_files").get()!.n,
    0,
  );
  f.permission("allow");
  assert(await run(false));
  assert.equal(
    f.db.sql.prepare("SELECT count(*) n FROM media_files").get()!.n,
    1,
  );
});

test(
  "one project revocation does not kill a concurrent unrelated job",
  { timeout: 4000 },
  async (t) => {
    const f = fixture(t);
    const project=f.db.put("projects",{...f.other,permissions:{rules:[{capability:"media.process",decision:"allow"}]}},true);
    const a=f.db.put("assistants",{tenant_id:LOCAL_USER_ID,project_id:project.id,name:"B"});
    const g={...f,project,a,controller:new AbortController(),scope:{projectId:project.id,sessionId:randomUUID(),traceId:randomUUID()}};
    const first = start(f),
      second = start(g);
    await Promise.all([first.started, second.started]);
    f.permission("deny");
    await assert.rejects(
      first.result,
      (e: any) => e.reason === "media-revoked",
    );
    await delay(50);
    assert.equal(second.exited(), 0);
    g.controller.abort();
    await assert.rejects(second.result);
  },
);
test(
  "concurrent cancellation and revocation settle once without publication",
  { timeout: 4000 },
  async (t) => {
    for (const cancelFirst of [true, false]) {
      const f = fixture(t),
        run = start(f);
      await run.started;
      if (cancelFirst) f.controller.abort();
      f.permission("deny");
      if (!cancelFirst) {
        await delay(60);
        f.controller.abort();
      }
      await assert.rejects(run.result);
      assert.equal(
        f.db.sql.prepare("SELECT count(*) n FROM media_files").get()!.n,
        0,
      );
      const events = f.db.sql
        .prepare(
          "SELECT kind FROM execution_events WHERE kind IN ('tool.cancelled','tool.revoked','tool.completed','tool.failed')",
        )
        .all();
      assert.deepEqual(
        events.map((x) => x.kind),
        [cancelFirst ? "tool.cancelled" : "tool.revoked"],
      );
    }
  },
);
test("foreign tenant cannot invoke media even with matching project IDs", async (t) => {
  const f = fixture(t);
  assert.throws(() => f.db.put("assistants", { ...f.a, tenant_id: randomUUID() }, true));
  // Simulate an imported foreign-owned record to exercise the Gateway independently.
  const foreign = randomUUID();
  f.db.sql.prepare("INSERT INTO workspaces(id,body) VALUES (?,?)").run(foreign, JSON.stringify({id:foreign,name:"foreign"}));
  f.db.sql.prepare("UPDATE assistants SET tenant_id=?,body=json_set(body,'$.tenant_id',?) WHERE id=?").run(foreign,foreign, f.a.id);
  let invoked = false;
  await assert.rejects(
    runNativeOperation(
      f.db,
      f.a.id,
      f.scope,
      f.controller.signal,
      "media_process",
      {},
      () => {
        invoked = true;
      },
      undefined,
      () => true,
    ),
  );
  assert(!invoked);
});

test('real subprocess completion races revocation without unauthorized commit',{timeout:4000},async t=>{
 for(const after of [20,60]) {
  const f=fixture(t),run=start(f,40);await run.started;
  const revoke=delay(after).then(()=>f.permission('deny'));
  let completed=false;
  try {await run.result;completed=true;} catch(e:any) {assert.equal(e.reason,'media-revoked');}
  await revoke;
  assert.equal(f.db.sql.prepare('SELECT count(*) n FROM media_files').get()!.n,completed?1:0);
  assert.equal(f.db.sql.prepare('SELECT kind FROM execution_events ORDER BY sequence DESC LIMIT 1').get()!.kind,completed?'tool.completed':'tool.revoked');
  assert(!existsSync(run.stage));assert.throws(()=>process.kill(run.pid(),0),{code:'ESRCH'});
 }
});

test("retired generation cannot use stored settings, direct requests or stale templates", async t => {
  const { db, a, scope, controller } = fixture(t);
  const { executeMedia } = await import("../src/lib/local/media/service");
  const { templateBundleSchema, BUILTIN_TEMPLATES } = await import("../src/lib/templates");
  const { importLocalTemplate } = await import("../src/lib/local/template-project");
  const w = db.get("workspaces", LOCAL_USER_ID)!;
  const legacy = { enabled: true, threads: 2, generation: true };
  db.put("workspaces", { ...w, media_settings: legacy }, true);
  assert.deepEqual(settings(db), { enabled: true, threads: 2, revision: w.media_revision });
  assert.throws(() => setSettings(db, legacy));
  const file = saveMedia(db, scope.projectId, a.id, "image/png", Buffer.from("preserved"));
  await assert.rejects(executeMedia(db, a.id, scope, {
    kind: "generate-image", prompt: "test", seed: 1, width: 256
  }, controller.signal), /Invalid media request/);
  const rows = db.sql.prepare("SELECT id,bytes FROM media_files").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, file);
  assert.equal(Buffer.from(rows[0].bytes as Uint8Array).toString(), "preserved");
  assert.deepEqual(db.get("workspaces", LOCAL_USER_ID)?.media_settings, legacy);
  const video = BUILTIN_TEMPLATES["ai-video-studio"];
  const project = { ...video, name: "AI Image Studio", assistants: video.assistants.map(
    (assistant, i) => i ? {...assistant, name: "Image Generation Reviewer"} : assistant) };
  assert(!templateBundleSchema.safeParse({format: "siaas-project-v2", project}).success);
  const before = db.rows("projects");
  assert.throws(() => importLocalTemplate(db, project), /Unsupported media template/);
  assert.throws(() => importLocalTemplate(db, { ...video, requested_tools: {
    actions: [], skills: [], rules: [{capability: "media.image.generate", decision: "allow"}],
  }}), /Unsupported media template/);
  assert.deepEqual(db.rows("projects"), before);
});

test("portable exports drop obsolete permission requests and preserve other decisions", async t => {
  const { db, project, a } = fixture(t);
  const { portableTools } = await import("../src/lib/local/portable-tools");
  const retired = { capability: "media.image.generate", decision: "allow" };
  const keep = { capability: "media.process", decision: "deny" };
  db.put("projects", { ...project, requested_tools: { actions: [], skills: [], rules: [retired] },
    permissions: { rules: [retired, keep] } }, true);
  assert.deepEqual(portableTools(db, project.id, [a.id])?.rules, [keep]);
  assert.deepEqual(db.get("projects", project.id)?.permissions.rules, [retired, keep]);
});

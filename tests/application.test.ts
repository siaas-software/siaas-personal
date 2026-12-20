import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Server } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import {
  mkdtempSync,
  statSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  rmSync,
  linkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import JSZip from "jszip";
import { LocalDatabase } from "../src/lib/local/database";
import { LOCAL_USER_ID as tenant_id } from "../src/lib/runtime";
import {
  bindApplication,
  desktopApplication,
} from "../src/lib/local/application";
import {
  migrateApplicationAudit,
  revision,
  type ApplicationGrant,
  type Right,
  type Authority,
} from "../src/lib/local/application-policy";
import { listActions } from "../src/lib/local/actions";
import { installSkill, enabledSkills } from "../src/lib/local/project-skills";
import { inspectSkillArchive } from "../src/lib/local/skill-archive";
import { fingerprint } from "../src/lib/local/knowledge";

const origin = "http://127.0.0.1:41234";
const key = randomUUID();
function request(headers: Record<string, string> = {}) {
  return new Request(origin + "/api/projects", {
    method: "POST",
    headers: {
      host: new URL(origin).host,
      origin,
      "x-siaas-desktop-key": key,
      ...headers,
    },
  });
}
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "siaas-application-"));
  const dir = join(root, "profile");
  const db = new LocalDatabase(dir);
  const env = {
    SIAAS_RUNTIME: "desktop",
    SIAAS_DESKTOP_ORIGIN: origin,
    SIAAS_DESKTOP_KEY: key,
  };
  const previous = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const n of Object.keys(env)) {
      if (previous[n] === undefined) delete process.env[n];
      else process.env[n] = previous[n];
    }
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const project = String(db.put("projects", { tenant_id, name: "One" }).id);
  const assistant = String(
    db.put("assistants", {
      tenant_id,
      name: "Private",
      project_id: project,
      instructions: "sensitive-payload",
      recall_enabled: true,
    }).id,
  );
  const member = { project, assistant };
  const rights: Right[] = [];
  const grant: ApplicationGrant = {
    profile: db,
    kind: "internal",
    subject: randomUUID(),
    generation: 1,
    expires: Date.now() + 60_000,
    rights,
  };
  const authority: Authority = { current: () => grant };
  const invoke = bindApplication(db, authority);
  const ctrl = () => ({
    requestId: randomUUID(),
    expectedRevision: revision(db, project),
  });
  const events = () =>
    db.sql.prepare("SELECT * FROM application_events ORDER BY sequence").all();
  return {
    root,
    dir,
    db,
    project,
    assistant,
    member,
    authority,
    invoke,
    ctrl,
    grant,
    rights,
    events,
  };
}
const denied = { code: "denied" },
  invalid = { code: "invalid_input" };
test("UI session, enabled scoped MCP adapter and internal principal share creation without opening a socket", async (t) => {
  const { db, rights, invoke, grant, ctrl, events } = setup(t);
  const listen = t.mock.method(Server.prototype, "listen", () => {
    throw Error("unexpected socket");
  });
  const data = { name: " New ", description: "sensitive-payload" };
  const forgeries: Record<string, string>[] = [
    { "x-siaas-desktop-key": "invalid" },
    { origin: "https://bad.example" },
    { host: "untrusted.invalid" },
  ];
  for (const forged of forgeries)
    assert.throws(() => desktopApplication(db, request(forged)), denied);
  await assert.rejects(invoke("projects.create", data, ctrl()), denied);
  rights.push({ operation: "projects.create", decision: "allow" });
  const desktop = await desktopApplication(db, request()).createProject(data);
  const internal = await invoke("projects.create", data, ctrl());
  const external = bindApplication(db, {
    current: () => ({
      ...grant,
      kind: "mcp",
      enabled: true,
      scopes: ["projects.create"],
    }),
  });
  const remote = await external("projects.create", data, ctrl());
  for (const result of [internal.result, remote.result]) {
    assert.ok("project" in result);
    const stored = db.get("projects", result.project.id)!;
    for (const field of [
      "name",
      "description",
      "color",
      "tenant_id",
      "template_id",
    ])
      assert.equal(stored[field], desktop.project[field]);
    assert.deepEqual(Object.keys(result.project).sort(), [
      "color",
      "id",
      "name",
    ]);
  }
  assert.equal(listen.mock.callCount(), 0);
  assert.equal(events().filter((x) => x.state === "completed").length, 3);
  assert.doesNotMatch(
    JSON.stringify(events()),
    new RegExp("sensitive-payload|" + key + "|" + grant.subject),
  );
  assert.throws(
    () => db.sql.exec("DELETE FROM application_events"),
    /Immutable/,
  );
  assert.throws(
    () => db.sql.exec("UPDATE application_events SET state='completed'"),
    /Immutable/,
  );
});
test("no caller, unknown principal, disabled adapter, wrong profile, expired or unscoped identity fail closed", async (t) => {
  const { root, db, project, ctrl, grant, rights } = setup(t);
  rights.push({ operation: "projects.read", project, decision: "allow" });
  const other = new LocalDatabase(join(root, "other"));
  const mcp = {
    ...grant,
    kind: "mcp" as const,
    enabled: true,
    scopes: ["projects.read" as const],
  };
  try {
    for (const value of [
      undefined,
      { ...grant, profile: other },
      { ...grant, subject: "desktop" },
      { ...grant, kind: "ui" },
      { ...grant, expires: Date.now() },
      { ...mcp, enabled: false },
      { ...mcp, scopes: [] },
      { ...mcp, rights: [] },
    ]) {
      const invoke = bindApplication(db, {
        current: () => value as ApplicationGrant,
      });
      await assert.rejects(
        invoke("projects.read", { project }, ctrl()),
        denied,
      );
    }
    await assert.rejects(
      bindApplication(db, undefined as never)(
        "projects.read",
        { project },
        ctrl(),
      ),
      denied,
    );
  } finally {
    other.close();
  }
});
test("tool data cannot select a caller, policy, account, global setting, model, history or approval", async (t) => {
  const { invoke, member, project, ctrl, rights } = setup(t);
  rights.push(
    { ...member, operation: "assistants.update", decision: "allow" },
    { project, operation: "projects.update", decision: "allow" },
  );
  for (const field of [
    "recall_enabled",
    "model_id",
    "research",
    "project_id",
    "subject",
    "tenant_id",
    "rights",
    "approved",
    "profile",
  ]) {
    await assert.rejects(
      invoke(
        "assistants.update",
        { ...member, fields: { name: "Test", [field]: true } },
        ctrl(),
      ),
      invalid,
    );
  }
  await assert.rejects(
    invoke(
      "projects.update",
      { project, name: "Test", ...{ permissions: { rules: [] } } },
      ctrl(),
    ),
    invalid,
  );
  await assert.rejects(
    invoke(
      "projects.update",
      { project, name: "Test", orchestration: {} },
      ctrl(),
    ),
    denied,
  );
  await assert.rejects(
    invoke(
      "projects.update",
      { project, name: "Test" },
      { ...ctrl(), ...{ approved: true } },
    ),
    invalid,
  );
  await assert.rejects(
    invoke("settings.update" as never, {} as never, ctrl()),
    denied,
  );
});
test("exact assistant and project ownership override grants, broader denial dominates", async (t) => {
  const { db, project, member, invoke, ctrl, rights } = setup(t);
  const second = String(db.put("projects", { tenant_id, name: "Two" }).id);
  const right = {
    ...member,
    operation: "assistants.read" as const,
    decision: "allow" as const,
  };
  rights.push(right, { ...right, project: second });
  const response = await invoke("assistants.read", member, ctrl());
  assert.doesNotMatch(
    JSON.stringify(response),
    /recall|model|sensitive-payload/,
  );
  await assert.rejects(
    invoke("assistants.read", { ...member, project: second }, ctrl()),
    denied,
  );
  rights.push({ operation: right.operation, project, decision: "deny" });
  await assert.rejects(invoke("assistants.read", member, ctrl()), denied);
  rights.splice(0, rights.length, {
    operation: right.operation,
    project,
    decision: "allow",
  });
  await assert.rejects(invoke("assistants.read", member, ctrl()), denied);
});
test("Ask needs a matching one-shot decision with fresh policy and revision", async (t) => {
  const { db, authority, invoke, project, ctrl, grant, rights, events } =
    setup(t);
  const edit = { project, name: "Changed" };
  const call = () => invoke("projects.update", edit, ctrl());
  rights.push({ operation: "projects.update", project, decision: "ask" });
  await assert.rejects(call(), { code: "approval_required" });
  authority.approve = async (p) => {
    assert.deepEqual(p.preview, edit);
    return "unrelated";
  };
  await assert.rejects(call(), denied);
  authority.approve = async (p) => {
    grant.generation++;
    return p.digest;
  };
  await assert.rejects(call(), { code: "stale" });
  authority.approve = async (p) => {
    db.put(
      "projects",
      { ...db.get("projects", project), name: "Concurrent" },
      true,
    );
    return p.digest;
  };
  await assert.rejects(call(), { code: "stale" });
  authority.approve = async (p) => {
    authority.current = () => undefined;
    return p.digest;
  };
  await assert.rejects(call(), denied);
  authority.current = () => grant;
  assert.equal(db.get("projects", project)?.name, "Concurrent");
  assert.ok(!events().some((x) => x.state === "started"));
  let old = "";
  authority.approve = async (p) => {
    old = p.digest;
    (p.preview as typeof edit).name = "Mutated";
    return old;
  };
  const result = await call();
  assert.equal(db.get("projects", project)?.name, edit.name);
  assert.deepEqual(
    events()
      .filter((x) => x.correlation === result.correlation)
      .map((x) => x.state),
    ["pending", "started", "completed"],
  );
  authority.approve = async () => old;
  await assert.rejects(call(), denied);
});
test("cancelled and overdue Ask never resume on a late answer", async (t) => {
  const { db, authority, invoke, project, ctrl, rights } = setup(t);
  rights.push({ operation: "projects.update", project, decision: "ask" });
  authority.approve = async (p) => {
    await wait(45);
    return p.digest;
  };
  const ac = new AbortController();
  const pending = invoke(
    "projects.update",
    { project, name: "late" },
    { ...ctrl(), signal: ac.signal },
  );
  ac.abort();
  await assert.rejects(pending, { code: "cancelled" });
  await assert.rejects(
    invoke(
      "projects.update",
      { project, name: "late" },
      { ...ctrl(), timeoutMs: 10 },
    ),
    { code: "timeout" },
  );
  await wait(60);
  assert.equal(db.get("projects", project)?.name, "One");
});
test("retries are fenced per subject across concurrent requests, reopen and altered payloads", async (t) => {
  const { db, dir, invoke, grant, ctrl, rights } = setup(t);
  rights.push({ operation: "projects.create", decision: "allow" });
  const c = ctrl();
  const data = { name: "Only once" };
  const first = invoke("projects.create", data, c);
  await assert.rejects(invoke("projects.create", data, c), {
    code: "duplicate",
  });
  await first;
  const reopened = new LocalDatabase(dir);
  try {
    const again = bindApplication(reopened, {
      current: () => ({ ...grant, profile: reopened }),
    });
    await assert.rejects(again("projects.create", { name: "Different" }, c), {
      code: "duplicate",
    });
    assert.equal(db.rows("projects").length, 2);
    const subject = randomUUID();
    const other = bindApplication(reopened, {
      current: () => ({ ...grant, profile: reopened, subject }),
    });
    await other("projects.create", data, c);
    assert.equal(db.rows("projects").length, 3);
  } finally {
    reopened.close();
  }
});
test("a missing success receipt does not admit a second effect", async (t) => {
  const { db, invoke, ctrl, rights } = setup(t);
  rights.push({ operation: "projects.create", decision: "allow" });
  db.sql.exec(
    "CREATE TRIGGER lost_receipt BEFORE INSERT ON application_events WHEN NEW.state='completed' BEGIN SELECT RAISE(ABORT,'fail after effect'); END;",
  );
  const c = ctrl();
  await assert.rejects(invoke("projects.create", { name: "once" }, c), {
    code: "failed",
  });
  db.sql.exec("DROP TRIGGER lost_receipt");
  await assert.rejects(invoke("projects.create", { name: "once" }, c), {
    code: "duplicate",
  });
  assert.equal(db.rows("projects").length, 2);
});

test("assistant create and update retain private model and recall state", async (t) => {
  const { db, project, member, assistant, invoke, ctrl, rights } = setup(t);
  rights.push(
    { operation: "assistants.create", project, decision: "allow" },
    { operation: "assistants.update", ...member, decision: "allow" },
  );
  const stale = ctrl();
  await invoke(
    "assistants.create",
    { project, fields: { name: "Second" } },
    ctrl(),
  );
  const edit = {
    ...member,
    fields: { name: "Renamed", instructions: "Trusted by no tool" },
  };
  await assert.rejects(invoke("assistants.update", edit, stale), {
    code: "stale",
  });
  await invoke("assistants.update", edit, ctrl());
  assert.equal(db.get("assistants", assistant)?.recall_enabled, true);
  assert.equal(db.get("assistants", assistant)?.name, "Renamed");
});
test("v1 import requires both grants into an empty project and excludes delegated privileges", async (t) => {
  const { db, invoke, rights, ctrl } = setup(t);
  const project = String(db.put("projects", { tenant_id, name: "Empty" }).id);
  const bundle = {
    format: "siaas-project-v1" as const,
    project: { name: "Bundle", assistants: [{ name: "First" }] },
  };
  const call = (b: unknown) =>
    invoke(
      "projects.import",
      { project, bundle: b as never },
      { ...ctrl(), expectedRevision: revision(db, project) },
    );
  rights.push({ project, operation: "projects.import", decision: "allow" });
  await assert.rejects(call(bundle), denied);
  rights.push({ project, operation: "assistants.create", decision: "allow" });
  for (const added of [
    { permissions: {} },
    { requested_tools: {} },
    { orchestration: {} },
    { assistants: [{ name: "Test", sources: ["https://example.org"] }] },
    { assistants: [{ name: "Test", model: "secret-model" }] },
  ])
    await assert.rejects(
      call({ ...bundle, project: { ...bundle.project, ...added } }),
      denied,
    );
  assert.equal(db.get("projects", project)?.name, "Empty");
  await call(bundle);
  await assert.rejects(call(bundle));
  assert.equal(
    db.rows("assistants").filter((a) => a.project_id === project).length,
    1,
  );
});
test("project Action selection and validated Skill identity restrict membership", async (t) => {
  const { db, invoke, rights, ctrl, member, project, assistant } = setup(t);
  const id = listActions(db)[0].id;
  rights.push({
    operation: "actions.read",
    project,
    resource: id,
    decision: "allow",
  });
  await assert.rejects(
    invoke("actions.read", { project, resource: id }, ctrl()),
    denied,
  );
  await desktopApplication(db, request()).selectActions({ project, ids: [id] });
  const result = await invoke(
    "actions.read",
    { project, resource: id },
    ctrl(),
  );
  assert.ok("id" in result.result && result.result.id === id);
  const zip = new JSZip();
  zip.file(
    "review/SKILL.md",
    "---\nname: review\ndescription: Review evidence\n---\nReview carefully.",
  );
  const skill = await inspectSkillArchive(
    await zip.generateAsync({ type: "nodebuffer", platform: "UNIX" }),
  );
  const resource = installSkill(db, project, skill, "keep");
  rights.push(
    { operation: "skills.assign", ...member, resource, decision: "allow" },
    { operation: "skills.read", project, resource, decision: "allow" },
  );
  const assignment = {
    ...member,
    resource,
    digest: skill.digest,
    enabled: true,
  };
  await assert.rejects(
    invoke("skills.assign", { ...assignment, digest: "0".repeat(64) }, ctrl()),
  );
  assert.equal(enabledSkills(db, project, assistant).length, 0);
  assert.doesNotMatch(
    JSON.stringify(await invoke("skills.read", { project, resource }, ctrl())),
    /carefully/,
  );
  await invoke("skills.assign", assignment, ctrl());
  assert.equal(enabledSkills(db, project, assistant)[0].id, resource);
});
test("pure assistant execution uses existing Router and trace without inherited tools or history", async (t) => {
  const { db, invoke, rights, member, ctrl } = setup(t);
  const run = (question: string) =>
    invoke(
      "assistants.execute",
      { ...member, question, language: "en" },
      ctrl(),
    );
  await assert.rejects(run("21 * 2"), denied);
  rights.push({
    ...member,
    operation: "assistants.execute",
    decision: "allow",
  });
  const reply = await run("21 * 2");
  assert.deepEqual(reply.result, { text: "42", executionPath: "arithmetic" });
  assert.ok(
    db.sql
      .prepare(
        "SELECT 1 FROM execution_events WHERE trace_id=? AND assistant_id=?",
      )
      .get(reply.correlation, member.assistant),
  );
  for (const q of [
    "Write an email",
    "/mcp remote nested {}",
    "search documents: secret",
  ])
    await assert.rejects(run(q));
  assert.equal(db.rows("conversations").length, 0);
});
test("URL registration does not fetch or enable web access. Gateway restricts document metadata", async (t) => {
  const { db, invoke, rights, ctrl, member, project, assistant } = setup(t);
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected network");
  });
  rights.push({ ...member, operation: "knowledge.url", decision: "allow" });
  const url = (url: string) =>
    invoke("knowledge.url", { ...member, url }, ctrl());
  await assert.rejects(url("http://127.0.0.1/"));
  await url("https://example.org/sensitive-payload");
  const doc = db.rows("documents")[0];
  assert.equal(doc.enabled, false);
  const target = { ...member, resource: doc.id };
  rights.push(
    { ...target, operation: "knowledge.read", decision: "allow" },
    { ...target, operation: "knowledge.use", decision: "allow" },
  );
  const read = () => invoke("knowledge.read", target, ctrl());
  await assert.rejects(read(), denied);
  await assert.rejects(
    invoke(
      "knowledge.use",
      { ...target, kind: "document", enabled: true },
      ctrl(),
    ),
    denied,
  );
  db.put("documents", { ...doc, enabled: true }, true);
  assert.doesNotMatch(
    JSON.stringify(await read()),
    /sensitive-payload|example.org|path|title/,
  );
  for (const decision of ["deny", "ask"]) {
    db.put(
      "projects",
      {
        ...db.get("projects", project),
        permissions: { rules: [{ capability: "documents.read", decision }] },
      },
      true,
    );
    await assert.rejects(read(), {
      code: decision === "ask" ? "approval_required" : "denied",
    });
  }
  assert.equal(network.mock.callCount(), 0);
  assert.equal(db.rows("documents")[0].assistant_id, assistant);
});
test("opaque Knowledge pick checks containment, file identity, bytes, selection changes and duplicates", async (t) => {
  const { db, root, member, invoke, rights, authority, ctrl, events } =
    setup(t);
  const approved = join(root, "picks");
  mkdirSync(approved);
  const path = join(approved, "local.txt");
  const second = join(approved, "second.txt");
  const bytes = Buffer.from("sensitive-payload");
  writeFileSync(path, bytes);
  writeFileSync(second, bytes);
  const pick = (path: string) => {
    const { dev, ino } = statSync(path, { bigint: true });
    return {
      dev,
      ino,
      kind: "file" as const,
      path,
      root: approved,
      digest: fingerprint(bytes),
    };
  };
  let current = pick(path);
  authority.resource = () => current;
  const resource = randomUUID();
  const target = { ...member, resource };
  rights.push({ ...target, operation: "knowledge.link", decision: "ask" });
  const link = () => invoke("knowledge.link", target, ctrl());
  authority.approve = async (p) => {
    current = pick(second);
    return p.digest;
  };
  await assert.rejects(link(), { code: "stale" });
  rights[0].decision = "allow";
  current = { ...pick(path), root: join(root, "profile") };
  await assert.rejects(link(), denied);
  current = pick(path);
  renameSync(path, path + ".old");
  symlinkSync(second, path);
  await assert.rejects(link(), denied);
  current = { ...pick(second), digest: "0".repeat(64) };
  await assert.rejects(link(), denied);
  current = pick(second);
  await link();
  await assert.rejects(link(), denied);
  assert.equal(db.rows("documents").length, 1);
  const doc = db.rows("documents")[0];
  const owned = { ...member, resource: doc.id };
  rights.push({ ...owned, operation: "knowledge.use", decision: "allow" });
  await invoke(
    "knowledge.use",
    { ...owned, kind: "document", enabled: false },
    ctrl(),
  );
  assert.equal(db.get("documents", doc.id)?.enabled, false);
  assert.doesNotMatch(
    JSON.stringify(events()),
    /sensitive-payload|local.txt|second.txt/,
  );
});
test("folder associations are scoped, non-recursive and never return paths", async (t) => {
  const { db, root, member, invoke, rights, authority, ctrl } = setup(t);
  const path = join(root, "folder");
  mkdirSync(path);
  mkdirSync(join(path, "nested"));
  writeFileSync(join(path, "top.txt"), "Top");
  writeFileSync(join(path, "nested", "secret.txt"), "Hidden");
  linkSync(join(path, "nested", "secret.txt"), join(path, "alias.txt"));
  const { dev, ino } = statSync(path, { bigint: true });
  authority.resource = () => ({ dev, ino, kind: "folder", root: path, path });
  const target = { ...member, resource: randomUUID() };
  rights.push({ ...target, operation: "knowledge.link", decision: "allow" });
  const answer = await invoke("knowledge.link", target, ctrl());
  assert.deepEqual(Object.keys(answer.result), ["id"]);
  assert.deepEqual(
    db.rows("documents").map((d) => d.title),
    ["top.txt"],
  );
});
test("v15 inspection is read only, migration fails atomically on collision and preserves RC8 data", (t) => {
  const { db, dir, project } = setup(t);
  db.sql.exec(
    "DROP TABLE application_events; PRAGMA user_version=15; CREATE TABLE application_events(fake TEXT)",
  );
  const inspect = new LocalDatabase(dir, "inspect");
  try {
    assert.equal(
      inspect.sql.prepare("PRAGMA user_version").get()?.user_version,
      15,
    );
    assert.throws(() => inspect.sql.exec("CREATE TABLE forbidden(value TEXT)"));
  } finally {
    inspect.close();
  }
  assert.throws(() => migrateApplicationAudit(db));
  assert.equal(db.sql.prepare("PRAGMA user_version").get()?.user_version, 15);
  db.sql.exec("DROP TABLE application_events");
  migrateApplicationAudit(db);
  assert.equal(db.get("projects", project)?.name, "One");
  assert.equal(
    db.sql.prepare("PRAGMA integrity_check").get()?.integrity_check,
    "ok",
  );
  assert.deepEqual(db.sql.prepare("PRAGMA foreign_key_check").all(), []);
});

test("grant-driven pages isolate projects, enforce revocation and work with listener off", async (t) => {
  const { db, rights, authority, grant } = setup(t);
  const { listApplication } = await import("../src/lib/local/application");
  const ids = Array.from({ length: 15 }, (_, i) =>
    String(db.put("projects", { name: "p" + i, tenant_id }).id),
  );
  ids.forEach((project, i) =>
    rights.push({
      operation: "projects.read",
      project,
      decision: i === 3 ? "deny" : i === 4 ? "ask" : "allow",
    }),
  );
  const page = await listApplication(db, authority, "projects.read");
  assert.equal(page.items.length, 12);
  assert.equal(page.next, 12);
  const tail = await listApplication(db, authority, "projects.read", page.next);
  assert.equal(tail.next, null);
  assert.deepEqual(
    [...page.items, ...tail.items].map((x) => x.target.project),
    ids.filter((_, i) => i !== 3 && i !== 4),
  );
  await assert.rejects(
    listApplication(db, authority, "projects.read", -1),
    denied,
  );
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    listApplication(db, authority, "projects.read", 0, ac.signal),
  );
  authority.current = () => ({ ...grant, expires: Date.now() - 1 });
  await assert.rejects(listApplication(db, authority, "projects.read"), denied);
});

test("native selection preserves other Actions, requires assistant execution, filters individual documents and shares the trace", async (t) => {
  const { db, project, assistant, member, rights, invoke, ctrl } = setup(t);
  const resource = "builtin:list-sources";
  const other = listActions(db).find((x) => x.execution === "instruction")!.id;
  await desktopApplication(db, request()).selectActions({
    project,
    ids: [other],
  });
  rights.push(
    { operation: "actions.assign", project, resource, decision: "allow" },
    { operation: "actions.execute", ...member, resource, decision: "allow" },
  );
  const toggle = (enabled: boolean) =>
    invoke("actions.assign", { project, resource, enabled }, ctrl());
  const run = () => invoke("actions.execute", { ...member, resource }, ctrl());
  await toggle(true);
  assert.deepEqual(db.get("projects", project)?.action_ids, [other, resource]);
  await assert.rejects(run(), denied);
  rights.push({
    operation: "assistants.execute",
    ...member,
    decision: "allow",
  });
  const add = () =>
    String(
      db.put("documents", {
        kind: "text",
        tenant_id,
        assistant_id: assistant,
        title: "hidden label",
        enabled: true,
        status: "ready",
      }).id,
    );
  const visible = add(),
    secret = add();
  rights.push(
    {
      operation: "knowledge.read",
      ...member,
      resource: visible,
      decision: "allow",
    },
    {
      operation: "knowledge.read",
      ...member,
      resource: secret,
      decision: "ask",
    },
  );
  const result = await run();
  assert.deepEqual(result.result, { documents: [visible] });
  assert.ok(
    db.sql
      .prepare("SELECT 1 FROM execution_events WHERE trace_id=?")
      .get(result.correlation),
  );
  assert.doesNotMatch(JSON.stringify(result), /hidden label/);
  await toggle(false);
  assert.deepEqual(db.get("projects", project)?.action_ids, [other]);
  await assert.rejects(run(), denied);
});

test("opaque destination selections reject directory replacement, unsupported inputs and links", async (t) => {
  const { root, db, rights, member, authority, invoke, ctrl } = setup(t);
  const { captureSelection } =
    await import("../src/lib/local/application-resources");
  const dir = join(root, "approved");
  mkdirSync(dir);
  const path = join(dir, "entry.txt");
  writeFileSync(path, "original");
  const selection = captureSelection(db, path, dir, "file");
  const target = { ...member, resource: randomUUID() };
  rights.push({ ...target, operation: "knowledge.link", decision: "allow" });
  authority.resource = () => selection;
  await assert.rejects(
    invoke("knowledge.link", { ...target, path } as never, ctrl()),
    { code: "invalid_input" },
  );
  renameSync(dir, dir + "-old");
  mkdirSync(dir);
  renameSync(join(dir + "-old", "entry.txt"), path);
  await assert.rejects(invoke("knowledge.link", target, ctrl()), denied);
  const alias = join(root, "link");
  symlinkSync(dir, alias);
  assert.throws(() =>
    captureSelection(db, join(alias, "entry.txt"), alias, "file"),
  );
  assert.throws(() => captureSelection(db, db.directory, root, "folder"));
  assert.equal(db.rows("documents").length, 0);
});

test("filtered membership and twelve-target receipt growth survive profile reopen", async (t) => {
  const { db, dir, project, rights, authority, events, assistant } = setup(t);
  const { listApplication } = await import("../src/lib/local/application");
  const other = String(db.put("projects", { name: "Other", tenant_id }).id);
  function add(p: string) {
    const id = String(
      db.put("assistants", { name: "Allowed", project_id: p, tenant_id }).id,
    );
    rights.push({
      operation: "assistants.read",
      project: p,
      assistant: id,
      decision: "allow",
    });
    return id;
  }
  add(other);
  rights.push({
    operation: "assistants.read",
    project,
    assistant,
    decision: "ask",
  });
  const ids = Array.from({ length: 12 }, () => add(project));
  const page = (p: string) =>
    listApplication(db, authority, "assistants.read", 0, undefined, p);
  await assert.rejects(page(randomUUID()), denied);
  await assert.rejects(page(""), denied);
  const size = () =>
    Number(db.sql.prepare("PRAGMA page_count").get()?.page_count) *
    Number(db.sql.prepare("PRAGMA page_size").get()?.page_size);
  const before = size(),
    offset = events().length;
  for (let i = 0; i < 32; i++) {
    const result = await page(project);
    assert.equal(result.next, null);
    assert.deepEqual(
      result.items.map((x) => x.target.assistant),
      ids,
    );
  }
  const added = events().length - offset;
  assert.equal(added, 32 * 12 * 2);
  assert(size() > before);
  t.diagnostic(
    JSON.stringify({
      lists: 32,
      added,
      beforeBytes: before,
      afterBytes: size(),
    }),
  );
  const reader = new LocalDatabase(dir);
  try {
    assert.equal(
      reader.sql.prepare("SELECT count(*) n FROM application_events").get()?.n,
      offset + added,
    );
    assert.throws(
      () => reader.sql.exec("DELETE FROM application_events"),
      /Immutable/,
    );
    assert.equal(
      reader.sql.prepare("PRAGMA integrity_check").get()?.integrity_check,
      "ok",
    );
  } finally {
    reader.close();
  }
});

test("catalog eligibility precedes paging, with live scoped reads and empty SDK discovery", async (t) => {
  const { db, member, project, assistant, rights, authority, grant, events } =
    setup(t);
  const { listApplication } = await import("../src/lib/local/application");
  const { dispatch } = await import("../src/lib/local/inbound/capabilities");
  const policy = {
    rules: [{ capability: "documents.read", decision: "allow" }],
  };
  db.put(
    "projects",
    { ...db.get("projects", project), permissions: policy },
    true,
  );
  const auth: Authority = {
    current: () => ({
      ...grant,
      kind: "mcp",
      enabled: true,
      scopes: ["knowledge.read", "actions.read", "skills.read"],
    }),
  };
  async function request(legacy: boolean, method: string, name?: string) {
    const version = legacy ? "2025-11-25" : "2026-07-28";
    const headers = new Headers({
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": version,
    });
    const params: Record<string, unknown> = name ? { name, arguments: {} } : {};
    if (!legacy) {
      headers.set("MCP-Method", method);
      if (name) headers.set("MCP-Name", name);
      params._meta = {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": { name: "fixture", version: "1" },
        "io.modelcontextprotocol/clientCapabilities": {},
      };
    }
    const reply = await dispatch(
      db,
      auth,
      new Request("https://127.0.0.1:8976/mcp", {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", method, id: 1, params }),
      }),
      legacy,
      name,
    );
    assert.equal(reply.status, 200);
    const rpc = JSON.parse(
      reply.body.toString().split("data: ").at(-1)!.trim(),
    );
    assert.equal(rpc.error, undefined);
    return rpc.result;
  }
  async function empty() {
    for (const legacy of [true, false]) {
      assert.deepEqual((await request(legacy, "tools/list")).tools, []);
      assert.deepEqual((await request(legacy, "resources/list")).resources, []);
    }
  }
  const docs = Array.from({ length: 13 }, () =>
    String(
      db.put("documents", {
        kind: "text",
        tenant_id,
        assistant_id: assistant,
        title: "Fixture",
        enabled: true,
        status: "ready",
      }).id,
    ),
  );
  for (const resource of docs)
    rights.push({
      operation: "knowledge.read",
      decision: "allow",
      ...member,
      resource,
    });
  const page = (i = 0) =>
    listApplication(db, authority, "knowledge.read", i, undefined, project);
  assert.equal((await page()).next, 12);
  for (const id of docs.slice(0, 12))
    db.put("documents", { ...db.get("documents", id), enabled: false }, true);
  const start = events().length;
  const first = await page();
  assert.deepEqual(
    first.items.map((i) => i.target.resource),
    docs.slice(12),
  );
  assert.equal(first.next, null);
  assert.equal(events().length - start, 2);
  assert.deepEqual(await page(12), { items: [], next: null });
  assert.equal((await request(false, "resources/list")).resources.length, 1);
  rights[12].decision = "ask";
  await empty();
  rights[12].decision = "deny";
  await empty();
  rights[12].decision = "allow";
  db.sql.prepare("DELETE FROM documents WHERE id=?").run(docs[12]);
  await empty();
  for (const legacy of [true, false]) {
    const answer = await request(legacy, "tools/call", "knowledge.list");
    assert.deepEqual(JSON.parse(answer.content[0].text), {
      items: [],
      next: null,
    });
  }
  const folder = String(
    db.put("knowledge_sources", {
      tenant_id,
      assistant_id: assistant,
      path: "fixture",
      status: "connected",
      enabled: false,
    }).id,
  );
  db.put(
    "documents",
    { ...db.get("documents", docs[0]), enabled: true, source_id: folder },
    true,
  );
  assert.deepEqual(await page(), { items: [], next: null });
  const skill = randomUUID(),
    action = "builtin:list-sources";
  rights.push(
    { operation: "skills.read", project, resource: skill, decision: "allow" },
    { operation: "actions.read", project, resource: action, decision: "allow" },
  );
  db.sql
    .prepare(
      "INSERT INTO project_skills(id,project_id,name,package) VALUES(?,?,?,?)",
    )
    .run(
      skill,
      project,
      "fixture",
      JSON.stringify({ slug: "fixture", digest: "a".repeat(64) }),
    );
  db.put(
    "projects",
    { ...db.get("projects", project), action_ids: [action] },
    true,
  );
  assert.equal(
    (await listApplication(db, authority, "actions.read")).items.length,
    1,
  );
  assert.equal(
    (await listApplication(db, authority, "skills.read")).items.length,
    1,
  );
  db.sql.prepare("DELETE FROM project_skills WHERE id=?").run(skill);
  db.put("projects", { ...db.get("projects", project), action_ids: [] }, true);
  for (const op of ["actions.read", "skills.read"] as const)
    assert.deepEqual(await listApplication(db, authority, op), {
      items: [],
      next: null,
    });
  await empty();
  db.put(
    "assistants",
    {
      ...db.get("assistants", assistant),
      project_id: db.put("projects", { name: "Other", tenant_id }).id,
    },
    true,
  );
  await assert.rejects(page(), denied);
  await empty();
});

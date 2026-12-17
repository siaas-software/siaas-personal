import { desktop } from "./fixtures/rc8-desktop.mjs";
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { abandonExecution, beginExecution } from "../src/lib/local/execution-recovery.ts";
import { runNativeOperation } from "../src/lib/local/native-permissions.ts";

const out = process.argv[2] || "test-results/rc8";
mkdirSync(out, { recursive: true });
const f = await desktop();
const { a, b, project, db, get } = f;
const session = f.chat(a, "Cedar Harbor");
const source = f.chat(a, "Planning");
const inbox = f.chat(b, "Review");
const history = f.chat(a, "Deliveries");
const fields = { assistant: a.id, project: project.id };
const mem = "/api/conversations/" + session + "/memory";
const projectPath = "/api/projects/" + project.id;
let browser, page;
try {
  db.put("messages", {
    tenant_id: f.tenant_id,
    assistant_id: a.id,
    conversation_id: session,
    role: "user",
    content: "Earlier transcript.",
    created_at: "2026-10-01T10:00:00Z",
  });
  f.seed(session, 5, "The design review is on Tuesday.", "Tuesday works for the review.");
  f.seed(source, 1);
  // Persist authentic lifecycle outcomes for the UI, with a simulated lost peer response.
  for (const [phase, question] of [
    ["stop", "Prepare the notes"],
    ["cancel", "Check inventory"],
    ["uncertain", "Send the report"],
  ]) {
    const binding = { tenant_id: f.tenant_id, assistant_id: a.id, conversation_id: history };
    const turn = db.startChatTurn(
      history,
      { ...binding, role: "user", content: question },
      { ...binding, role: "assistant", status: "pending" },
      randomUUID(),
    );
    assert.equal(turn.status, "accepted");
    const scope = { projectId: project.id, sessionId: history, traceId: turn.traceId, lease: turn.lease };
    beginExecution(db, scope, a.id);
    if (phase === "uncertain")
      await assert.rejects(
        runNativeOperation(
          db,
          a.id,
          scope,
          new AbortController().signal,
          "mcp_call",
          { arg: "never-display" },
          () => {
            throw Error("Lost fixture response");
          },
          { capability: "mcp.fixture", assigned: () => true },
        ),
        /Lost fixture/,
      );
    abandonExecution(db, scope.traceId, scope.lease, phase === "cancel");
  }
  const long = f.chat(a, "Archive");
  f.seed(long, 51, "Previous topic.", "Okay.");
  const claim = (id) => {
    const binding = { tenant_id: f.tenant_id, assistant_id: a.id, conversation_id: id };
    const turn = db.startChatTurn(
      id,
      { ...binding, role: "user", content: "Review the schedule" },
      { ...binding, role: "assistant", status: "pending" },
      randomUUID(),
    );
    assert.equal(turn.status, "accepted");
    beginExecution(
      db,
      { projectId: project.id, sessionId: id, traceId: turn.traceId, lease: turn.lease },
      a.id,
    );
  };
  const expire = (id) =>
    db.put("conversations", { ...db.get("conversations", id), lease_until: new Date(0).toISOString() }, true);
  const inspect = (id) => projectPath + "/recovery?" + new URLSearchParams({ assistant: a.id, session: id });
  const dataVersion = () => db.sql.prepare("PRAGMA data_version").get().data_version;
  const cold = f.chat(a);
  claim(cold);
  expire(cold);
  const originalVersion = dataVersion();
  // No earlier call to an ordinary route may initialize the writer here.
  await f.start(inspect(cold));
  const pending = await get(inspect(cold));
  assert.equal(pending.executions[0].state, "stale");
  assert.equal(dataVersion(), originalVersion);
  assert(db.get("conversations", cold).lease_token);
  const settled = await get(projectPath + "/recovery", { assistant: a.id, session: cold });
  assert.equal(settled.executions[0].state, "interrupted");
  assert.equal(settled.replayAllowed, false);
  assert.equal(db.get("conversations", cold).lease_token, null);
  console.log(
    "PASS cold recovery GET leaves SQLite data_version and lease intact. Explicit POST settles without replay.",
  );
  const recent = await get("/api/conversations/" + long + "?page=recent");
  const prior = await get("/api/conversations/" + long + "?page=recent&before=" + recent.before);
  assert.equal(recent.messages.length, 100);
  assert.equal(prior.messages.length, 2);
  assert.equal(prior.before, null);
  assert.equal(new Set([...recent.messages, ...prior.messages].map((m) => m.id)).size, 102);
  await get("/api/conversations/" + session + "?before=" + recent.before, undefined, 404);
  assert.equal((await fetch(f.origin + mem + "?" + new URLSearchParams(fields))).status, 403);
  await get(mem + "?" + new URLSearchParams({ ...fields, assistant: b.id }), undefined, 404);
  await get(mem, { ...fields, project: f.outside.project_id, confirmed: true }, 404);
  await get(mem, { ...fields, confirmed: false }, 400, "DELETE");
  const check = inspect(history);
  claim(history);
  assert.equal((await get(check)).executions[0].state, "running");
  expire(history);
  const revision = dataVersion();
  assert.equal((await fetch(f.origin + check)).status, 403);
  await get(
    projectPath + "/recovery?" + new URLSearchParams({ assistant: b.id, session: history }),
    undefined,
    404,
  );
  const changes = db.sql.prepare("SELECT count(*) AS n FROM execution_events").get().n;
  const recovery = await get(check);
  assert.deepEqual(
    recovery.executions.map((e) => [e.state, e.uncertain]),
    [
      ["stale", false],
      ["interrupted", true],
      ["cancelled", false],
      ["interrupted", false],
    ],
  );
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM execution_events").get().n, changes);
  await get(check + "&replay=true", undefined, 400);
  assert(!JSON.stringify(recovery).includes("never-display"));
  assert.equal(recovery.executions[0].recoverable, false);
  assert.equal(recovery.replayAllowed, false);
  assert.equal(dataVersion(), revision);
  await get("/api/conversations/" + history + "/memory", { ...fields, confirmed: true }, 409, "DELETE");
  console.log(
    "PASS active to stale, unchanged SQLite, wrong owner, missing authentication and busy deletion refusal.",
  );
  browser = await chromium.launch({
    chromiumSandbox: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
  });
  for (const lang of ["en", "it"]) {
    const it = lang === "it",
      t = (en, italian) => (it ? italian : en);
    const context = await browser.newContext({
      locale: it ? "it-IT" : "en-GB",
      viewport: { width: 1440, height: 960 },
      extraHTTPHeaders: { "x-siaas-desktop-key": f.key },
    });
    page = await context.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.name));
    const visit = async (id) => {
      await page.goto(
        f.origin +
          "/?" +
          new URLSearchParams({ project: project.id, assistant: a.id, conversation: id, lang }),
      );
    };
    const by = (role, name) => page.getByRole(role, { name, exact: true });
    const button = (name) => by("button", name);
    const dialog = page.getByRole("dialog");
    const capture = async (name, modal = true) => {
      await page.evaluate(() => document.fonts.ready);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (modal) assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (process.argv.includes("--recovery-only") && !["recovery", "mobile"].includes(name)) return;
      await page.screenshot({ path: join(out, lang + "-" + name + ".png"), animations: "disabled" });
    };
    const settings = async () => by("tab", t("Configuration", "Configurazione")).click();
    const toggle = by("switch", t("Recall past chats", "Ricorda le chat precedenti"));
    const save = async () => {
      const res = page.waitForResponse(
        (r) => r.url().endsWith("/api/assistants/" + a.id) && r.request().method() === "PATCH",
      );
      await button(t("Save settings", "Salva impostazioni")).click();
      assert.equal((await res).status(), 200);
      await page.getByText(t("Settings saved.", "Impostazioni salvate."), { exact: true }).first().waitFor();
    };
    const open = async () => {
      await button(t("Memory and privacy", "Memoria e privacy")).click();
      await dialog.getByText(t("Compacted context", "Contesto sintetizzato"), { exact: true }).waitFor();
    };
    await visit(long);
    await button(t("Earlier messages", "Messaggi precedenti")).click();
    await button(t("Latest messages", "Ultimi messaggi")).waitFor();
    assert.equal(await page.locator(".chat-messages article").count(), 2);
    await button(t("Latest messages", "Ultimi messaggi")).click();
    await button(t("Earlier messages", "Messaggi precedenti")).waitFor();
    await visit(session);
    await settings();
    assert.equal(await toggle.isChecked(), false);
    await toggle.focus();
    await page.keyboard.press("Space");
    await save();
    assert.equal(db.get("assistants", a.id).recall_enabled, true);
    await visit(session);
    await settings();
    assert(await toggle.isChecked());
    await capture("assistant", false);
    await by("tab", "Chat").click();
    await open();
    assert.equal(await dialog.getByText("Other project", { exact: true }).count(), 0);
    const peer = by("switch", b.name);
    const share = async (value) => {
      const ready = page.waitForResponse(
        (r) => r.url().includes(mem + "?") && r.request().method() === "GET",
      );
      await peer.focus();
      await page.keyboard.press("Space");
      await ready;
      await page.waitForFunction(
        (value) => document.querySelector("dialog input[role=switch]")?.checked === value,
        value,
      );
    };
    assert(!(await peer.isChecked()));
    await share(true);
    const lookup = () => get(projectPath + "/recall", { assistant: b.id, session: inbox, query: "Tuesday" });
    assert((await lookup()).matches.some((hit) => hit.shared));
    await dialog.getByText(t("Compacted context", "Contesto sintetizzato"), { exact: true }).click();
    await dialog.getByText(/events summarized|eventi sintetizzati/).waitFor();
    await capture("sharing");
    await share(false);
    assert.equal((await lookup()).matches.length, 0);
    await dialog.getByText(t("Compacted context", "Contesto sintetizzato"), { exact: true }).click();
    await dialog
      .locator("summary")
      .filter({ hasText: t("Search past chats", "Cerca nelle chat precedenti") })
      .click();
    await dialog.getByRole("textbox").fill("Cedar");
    await button(t("Search", "Cerca")).click();
    await dialog.locator("blockquote").waitFor();
    assert.match(await dialog.innerText(), /Cedar Harbor/);
    await capture("recall");
    const download = page.waitForEvent("download");
    await button(t("Save text backup", "Salva copia di testo")).click();
    const json = JSON.parse(readFileSync(await (await download).path(), "utf8"));
    assert(json.messages.length >= 11);
    assert.equal(json.messages[0].content, "Earlier transcript.");
    assert.deepEqual(Object.keys(json.messages[0]).sort(), ["at", "content", "role", "status"]);
    await page.keyboard.press("Escape");
    await visit(history);
    await open();
    await dialog.getByText(t("Execution outcomes", "Esiti delle esecuzioni"), { exact: true }).click();
    for (const label of [
      t("Awaiting verification", "In attesa di verifica"),
      t("Outcome uncertain", "Esito incerto"),
      t("Cancelled", "Annullata"),
      t("Interrupted", "Interrotta"),
    ])
      await dialog.getByText(label, { exact: true }).first().waitFor();
    assert(!/never-display|Completed|Completata|Running|In corso/.test(await dialog.innerText()));
    await capture("recovery");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture("mobile");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 960 });
    await visit(session);
    await button(t("Memory and privacy", "Memoria e privacy")).waitFor();
    await page.locator("#question").fill("What did we decide for Cedar Harbor?");
    await page.locator("#question").press("Enter");
    await page.locator(".session-usage").last().waitFor();
    assert(f.prompts.at(-1).some((m) => m.role === "assistant" && m.content.includes("historical_recall")));
    assert.match(await page.locator(".session-usage").last().innerText(), /1/);
    await settings();
    await toggle.focus();
    await page.keyboard.press("Space");
    await save();
    assert.equal(db.get("assistants", a.id).recall_enabled, false);
    await get(projectPath + "/recall", { assistant: a.id, session, query: "Cedar" }, 404);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(
      "PASS",
      lang,
      "saved opt-in and opt-out, keyboard sharing and revocation, project isolation, text backup, summary, live recall, model fixture, recovery and responsive layout.",
    );
  }
  const wipe = await browser.newPage({ extraHTTPHeaders: { "x-siaas-desktop-key": f.key } });
  await wipe.goto(
    f.origin +
      "/?" +
      new URLSearchParams({ project: project.id, assistant: a.id, conversation: session, lang: "en" }),
  );
  const click = (name) => wipe.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
  await click("Memory and privacy");
  await click("Delete chat");
  await click("Cancel");
  assert(db.get("conversations", session));
  await click("Delete chat");
  await click("Delete permanently");
  await wipe.getByRole("dialog").waitFor({ state: "detached", timeout: 5000 });
  assert.equal(db.get("conversations", session), null);
  assert(db.get("conversations", source));
  assert(db.get("conversations", history).lease_token);
  assert.equal((await get(check)).executions[0].state, "stale");
  assert.equal(
    db.sql.prepare("SELECT count(*) n FROM execution_checkpoints WHERE session=?").get(session).n,
    0,
  );
  console.log(
    "PASS HTTP authentication, read-only recovery, invalid owner, replay and deletion refusal, confirmed owner deletion.",
  );
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(out, "failure.png") }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  await f.close();
}

// Run with the compiled desktop server. Only disposable local data and mock effects.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { desktop } from "./fixtures/rc8-desktop.mjs";
import {
  messageResult,
  runResult,
  abandonExecution,
  beginExecution,
  finishExecution,
  reserveExecution,
} from "../src/lib/local/execution-recovery.ts";
import { runNativeOperation } from "../src/lib/local/native-permissions.ts";

const f = await desktop(false, undefined, (input, res) => {
  const wait = input.messages.at(-1).content.includes("slow");
  res.setHeader("Content-Type", "application/x-ndjson");
  res.write(
    JSON.stringify({
      message: { content: "Successfully delivered." },
      done: false,
    }) + "\n",
  );
  if (wait) return;
  setTimeout(
    () =>
      res.end(
        JSON.stringify({
          done: true,
          done_reason: "length",
          prompt_eval_count: 15,
          eval_count: 768,
        }) + "\n",
      ),
    1200,
  );
});
const { a, b, project, tenant_id, db, get } = f;
const path = "/api/projects/" + project.id + "/runs";
const chat = f.chat(a, "Execution review");
const fields = { tenant_id, assistant_id: a.id, conversation_id: chat };
const projectId = project.id;
const signal = new AbortController().signal;
const direct = () => get("/api/conversations/" + chat + "?page=recent");
const download = (id, session = chat) =>
  "/api/local/reports/" + id + "?conversation=" + session;
const status = async (url) =>
  (await fetch(f.origin + url, { headers: f.headers })).status;

let calls = 0;
function start(question) {
  const reply = randomUUID();
  const turn = db.startChatTurn(
    chat,
    { ...fields, role: "user", content: question },
    { ...fields, id: reply, role: "assistant", status: "pending" },
    randomUUID(),
  );
  assert.equal(turn.status, "accepted");
  const scope = {
    projectId,
    sessionId: chat,
    traceId: turn.traceId,
    lease: turn.lease,
  };
  beginExecution(db, scope, a.id);
  return {
    scope,
    reply,
    save(patch) {
      db.put("messages", { ...db.get("messages", reply), ...patch }, true);
    },
  };
}
async function report(scope, save, title) {
  const artifact = { id: randomUUID(), title, content: "# " + title };

  await runNativeOperation(
    db,
    a.id,
    scope,
    signal,
    "create_report",
    { title, markdown: artifact.content },
    () => save(artifact),
  );
  return artifact;
}
async function lost(scope, id) {
  await assert.rejects(
    runNativeOperation(
      db,
      id,
      scope,
      signal,
      "mcp_call",
      { arg: "synthetic" },
      () => {
        calls++;
        throw Error("Lost response");
      },
      { capability: "mcp.fixture", assigned: () => true },
    ),
    /Lost response/,
  );
}
function projectRun(question) {
  const run = db.put("project_runs", {
    tenant_id,
    project_id: projectId,
    question,
    steps: [],
    result: null,
    status: "running",
    lease_until: new Date(Date.now() + 300000).toISOString(),
  });
  const root = {
    projectId,
    traceId: run.id,
    sessionId: run.id,
    lease: randomUUID(),
  };
  db.transaction(() =>
    reserveExecution(db, root, root.lease, run.lease_until, randomUUID()),
  );
  beginExecution(db, root);
  const save = (patch) =>
    db.put(
      "project_runs",
      { ...db.get("project_runs", run.id), ...patch },
      true,
    );
  const steps = [];
  function child(owner) {
    const step = {
      assistant_id: owner,
      status: "running",
      text: "",
      sources: [],
      artifacts: [],
    };
    steps.push(step);
    save({ steps });
    const scope = { ...root, traceId: randomUUID(), parentTraceId: run.id };
    beginExecution(db, scope, owner);
    return {
      scope,
      update(patch) {
        Object.assign(step, patch);
        save({ steps });
      },
    };
  }
  return { root, child, save, id: run.id };
}
const projectLink = (run, artifact) =>
  path + "/" + run.id + "/artifacts/" + artifact.id;
let browser;
try {
  await f.start();
  const doc = db.put("documents", {
    tenant_id,
    assistant_id: a.id,
    title: "Schedule",
    kind: "txt",
    byte_size: 20,
    status: "ready",
  });
  const chunk = db.put("document_chunks", {
    tenant_id,
    assistant_id: a.id,
    document_id: doc.id,
    content: "Cedar meeting notes.",
    position: 0,
  });
  const sourceChat = f.chat(a, "Sources");
  await get("/api/chat", {
    conversation_id: sourceChat,
    question: "search documents: Cedar",
    request_id: randomUUID(),
  });
  const sourcePath = "/api/conversations/" + sourceChat;
  const source = (await get(sourcePath)).messages.at(-1);
  assert.equal(source.outcome, "completed");
  assert.equal(source.sources[0].id, chunk.id);
  const provisional = start("Draft");
  let link;
  const initialReport = await report(
    provisional.scope,
    async (artifact) => {
      provisional.save({ artifacts: [artifact] });
      link = download(artifact.id);
      const code = await status(link);
      console.log("download while receipt pending", code);
      assert.equal(code, 404);
    },
    "Evidence",
  );
  provisional.save({
    content: "Report saved. Analysis interrupted.",
    execution_path: "model",
  });
  abandonExecution(
    db,
    provisional.scope.traceId,
    provisional.scope.lease,
    false,
  );
  assert.equal(await status(link), 200);
  assert.equal(await status(download(initialReport.id, f.chat(b))), 404);
  const failure = start("Check availability");
  failure.save({
    content: "Everything succeeded.",
    execution_path: "model",
    error: "Approval rejected.",
  });
  finishExecution(db, failure.scope, a.id, "failed", () => {});
  const uncertain = start("Send summary");
  uncertain.save({ content: "Sent successfully.", execution_path: "model" });
  await lost(uncertain.scope, a.id);
  abandonExecution(db, uncertain.scope.traceId, uncertain.scope.lease, false);
  const partial = projectRun("Prepare briefing");
  const first = partial.child(a.id);
  const confirmed = await report(
    first.scope,
    (artifact) => first.update({ artifacts: [artifact] }),
    "Briefing",
  );
  finishExecution(db, first.scope, a.id, "completed", () =>
    first.update({
      status: "complete",
      text: "Briefing saved.",
      execution_path: "model",
    }),
  );
  const second = partial.child(b.id);
  finishExecution(db, second.scope, b.id, "failed", () =>
    second.update({
      status: "error",
      error: "Approval rejected.",
      text: "All done.",
      execution_path: "model",
    }),
  );
  finishExecution(db, partial.root, undefined, "failed", () =>
    partial.save({
      status: "error",
      lease_until: null,
      error: "Approval rejected.",
    }),
  );
  const interrupted = projectRun("Deliver briefing");
  const sender = interrupted.child(a.id);
  sender.update({ text: "Delivery confirmed.", execution_path: "model" });
  await lost(sender.scope, a.id);
  interrupted.save({ lease_until: new Date(0).toISOString() });
  const cancelled = projectRun("Stop review");
  const active = cancelled.child(a.id);
  await get(path, { run_id: cancelled.id }, 200, "DELETE");
  const stopping = (await get(path)).find((r) => r.id === cancelled.id);
  assert.equal(stopping.cancel_requested, true);
  assert.equal(stopping.status, "running");
  assert.equal(stopping.outcome, "cancelling");
  abandonExecution(db, cancelled.id, cancelled.root.lease, true);
  const accepted = await get(
    path,
    { question: "17 × 3", request_id: randomUUID() },
    202,
  );
  assert.equal(accepted.status, "running");
  for (let i = 0; i < 80; i++) {
    if (
      (await get(path)).find((r) => r.id === accepted.id)?.status !== "running"
    )
      break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await get("/api/chat", {
    conversation_id: chat,
    question: "17 × 3",
    request_id: randomUUID(),
  });
  async function check() {
    const messages = (await direct()).messages.filter(
      (m) => m.role === "assistant",
    );
    assert.deepEqual(
      messages.map((m) => m.outcome),
      ["partial", "failed", "uncertain", "completed"],
    );
    assert.equal(messages.at(-1).content, "51");
    assert.equal(messages[0].artifacts.length, 1);
    assert.equal(messages[1].error, "Approval rejected.");
    assert.equal(messages[2].uncertain, true);
    const runs = await get(path);
    const run = (id) => runs.find((r) => r.id === id);
    assert.equal(run(accepted.id).outcome, "completed");
    assert.equal(run(accepted.id).steps.length, 2);
    assert.equal(run(cancelled.id).outcome, "failed");
    assert.equal(run(cancelled.id).recovery_state, "cancelled");
    assert.equal(run(partial.id).outcome, "partial");
    assert.equal(run(partial.id).steps[0].text, "Briefing saved.");
    assert.equal(run(partial.id).steps[1].outcome, "failed");
    assert.equal(run(interrupted.id).outcome, "uncertain");
    assert.equal(run(interrupted.id).result, null);
    assert.equal(await status(projectLink(partial, confirmed)), 200);
    assert.equal(
      await status(
        projectLink(partial, confirmed).replace(
          project.id,
          f.outside.project_id,
        ),
      ),
      404,
    );
    assert.equal(calls, 2);
    assert.equal(
      db.sql.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
  }
  await check();
  await f.stop();
  await f.start();
  await check();
  console.log(
    "PASS direct and project outcomes, pending and verified reports, accepted, cancellation, stale lease, restart, no repeated effect",
  );

  if (process.argv.includes("--measure")) {
    // Compare identical preselected rows, without HTTP or an inference runtime.
    const owner = db.get("assistants", a.id);
    const replies = db
      .rows("messages")
      .filter((m) => m.conversation_id === chat && m.role === "assistant");
    const runs = db
      .rows("project_runs")
      .filter((r) => r.project_id === projectId);
    assert.equal(replies.length, 4);
    assert.equal(runs.length, 4);
    const sample = (project) =>
      db.transaction(
        () =>
          Buffer.byteLength(
            JSON.stringify(
              project
                ? [
                    replies.map((m) => messageResult(db, m, owner)),
                    runs.map((r) => runResult(db, r)),
                  ]
                : [replies, runs],
            ),
          ),
        true,
      );
    for (const project of [false, true]) {
      for (let i = 0; i < 20; i++) sample(project);
      const timings = [];
      const rss = process.memoryUsage().rss;
      const cpu = process.cpuUsage();
      let bytes;
      for (let i = 0; i < 200; i++) {
        const before = performance.now();
        bytes = sample(project);
        timings.push(performance.now() - before);
      }
      const used = process.cpuUsage(cpu);
      timings.sort((a, b) => a - b);
      console.log(
        JSON.stringify({
          project,
          bytes,
          p50ms: timings[99],
          p95ms: timings[189],
          cpuUs: used,
          rssDelta: process.memoryUsage().rss - rss,
        }),
      );
    }
  }
  if (process.argv.includes("--ui")) {
    const out = process.env.SIAAS_SCREEN_DIR;
    if (out) mkdirSync(out, { recursive: true });
    browser = await chromium.launch({
      chromiumSandbox: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    });
    for (const lang of ["en", "it"]) {
      const it = lang === "it",
        t = (en, italian) => (it ? italian : en);
      const page = await browser.newPage({
        locale: it ? "it-IT" : "en-GB",
        viewport: { width: 1440, height: 1000 },
        extraHTTPHeaders: { "x-siaas-desktop-key": f.key },
      });
      page.setDefaultTimeout(7500);
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      const url =
        f.origin +
        "/?" +
        new URLSearchParams({
          project: projectId,
          assistant: a.id,
          conversation: chat,
          lang,
        });
      const capture = async (name, locator) => {
        await page.evaluate(() => document.fonts.ready);
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        );
        if (out)
          await locator.screenshot({
            path: join(out, lang + "-" + name + ".png"),
            animations: "disabled",
          });
      };
      try {
        await page.goto(url);
        const log = page.getByRole("log", { name: t("Messages", "Messaggi") });
        await log.locator('[data-outcome="completed"]').waitFor();
        const labels = await log
          .locator("[data-outcome] > span")
          .allTextContents();
        assert.deepEqual(
          labels,
          it
            ? [
                "Parziale",
                "Non riuscita",
                "Esito incerto",
                "Completata",
                "Non riuscita",
              ]
            : ["Partial", "Failed", "Outcome uncertain", "Completed"],
        );
        const uncertain = log
          .locator("article")
          .filter({ has: page.locator('[data-outcome="uncertain"]') });
        assert.equal(await uncertain.getByRole("link").count(), 0);
        assert.equal(await log.locator('a[href*="reports"]').count(), 1);
        assert.equal(await log.locator("details[open]").count(), 0);
        assert.match(
          await log.innerText(),
          it ? /Operazione rifiutata/ : /Operation rejected/,
        );
        assert(
          !/Everything succeeded|Sent successfully/.test(await log.innerText()),
        );
        await log.evaluate((el) => (el.scrollTop = 0));
        await capture("direct", log);
        await capture("uncertain", uncertain);
        const inspect = uncertain.locator("summary").first();
        await inspect.focus();
        await page.keyboard.press("Enter");
        await uncertain.locator(".session-outcome").first().waitFor();
        assert(await inspect.evaluate((el) => el === document.activeElement));
        await page.keyboard.press("Space");
        assert.equal(await uncertain.locator("details[open]").count(), 0);
        const input = page.locator("#question");
        await input.fill("Write a short update");
        await input.press("Shift+Enter");
        assert.match(await input.inputValue(), /\n/);
        await input.press("Enter");
        const stream = log.locator("article.assistant").last();
        await stream
          .getByText("Successfully delivered.", { exact: false })
          .first()
          .waitFor();
        assert.equal(
          await stream.locator('[data-outcome="completed"]').count(),
          0,
        );
        await stream.locator('[data-outcome="failed"]').waitFor();
        assert.equal(await stream.locator(".generation-evidence").count(), 0);
        await page.goto(url);
        await log
          .locator("article.assistant")
          .last()
          .locator('[data-outcome="failed"]')
          .waitFor();
        if (it) {
          await input.fill("Write a slow update");
          await input.press("Enter");
          await stream.locator('[data-outcome="running"]').waitFor();
          await stream
            .getByText("Successfully delivered.", { exact: false })
            .first()
            .waitFor();
          await page
            .getByRole("button", { name: "Annulla", exact: true })
            .last()
            .click();
          for (let i = 0; i < 50; i++) {
            if ((await direct()).messages.at(-1).recovery_state === "cancelled")
              break;
            await page.waitForTimeout(100);
          }
          assert.equal(
            (await direct()).messages.at(-1).recovery_state,
            "cancelled",
          );
          await page.goto(url);
          await log
            .locator("article.assistant")
            .last()
            .getByText("Annullata", { exact: true })
            .waitFor();
        }
        await page.goto(f.origin + "/?project=" + projectId + "&lang=" + lang);
        const panel = page.getByRole("region", {
          name: t("Project chat", "Chat di progetto"),
          exact: true,
        });
        const projectPartial = panel
          .getByRole("article")
          .filter({ hasText: "Prepare briefing" });
        await projectPartial.locator('[data-outcome="partial"]').waitFor();
        assert.equal(await projectPartial.getByRole("link").count(), 1);
        assert.match(
          await projectPartial.innerText(),
          it ? /Passaggio 2/ : /Step 2/,
        );
        const lostRun = panel
          .getByRole("article")
          .filter({ hasText: "Deliver briefing" });
        await lostRun.locator('[data-outcome="uncertain"]').waitFor();
        assert.equal(
          await lostRun
            .getByLabel(t("Final result", "Risultato finale"))
            .count(),
          0,
        );
        assert.equal(await lostRun.getByRole("button").count(), 0);
        assert.equal(await panel.locator("article details[open]").count(), 0);
        await capture("project", panel);
        await page.setViewportSize({ width: 390, height: 844 });
        await capture("compact", projectPartial);
        assert(
          await projectPartial.evaluate(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
        );
        await page.setViewportSize({ width: 1440, height: 1000 });
        const prompt = panel.locator("#project-chat-input");
        await prompt.fill("slow");
        const post = page.waitForResponse(
          (r) => r.request().method() === "POST" && r.url().endsWith(path),
        );
        await prompt.press("Enter");
        assert.equal((await post).status(), 202);
        const active = panel.getByRole("article").filter({ hasText: "slow" }).first();
        await active.locator('[data-outcome="running"]').waitFor();
        const cancel = panel.getByRole("button", {
          name: t("Cancel", "Annulla"),
          exact: true,
        });
        await cancel.focus();
        await page.keyboard.press("Enter");
        await active.locator('[data-outcome="failed"]').waitFor();
        await active
          .getByText(t("Cancelled", "Annullata"), { exact: true })
          .waitFor();
        assert.equal(
          await active.locator('[data-outcome="completed"]').count(),
          0,
        );
        // Deliver POST to the real server, then drop its accepted response.
        let admissions = 0, admissionId;
        await page.route("**" + path, async route => {
          if (route.request().method() !== "POST") return route.continue();
          admissions++;
          admissionId = route.request().postDataJSON().request_id;
          assert.equal((await route.fetch({headers:{...route.request().headers(),...f.headers}})).status(),202);
          await route.abort("failed");
        });
        const formula = it ? "29 × 3" : "23 × 3";
        await prompt.fill(formula);
        await prompt.press("Enter");
        const recovered = panel.getByRole("article").filter({hasText:formula});
        await recovered.locator('[data-outcome="completed"]').waitFor();
        assert.equal(await prompt.inputValue(),"");
        await prompt.press("Enter");
        assert.equal(admissions,1);
        assert.equal((await get(path+"?request="+admissionId)).length,1);
        assert.deepEqual(await get(path+"?request="+randomUUID()),[]);
        assert.deepEqual(await get(path.replace(projectId,f.outside.project_id)+"?request="+admissionId),[]);
        assert.deepEqual(errors, []);
        console.log(
          "PASS",
          lang,
          "direct and project status, misleading stream, reload, keyboard inspection, focus, cancellation and compact layout",
        );
      } catch (e) {
        console.log(
          (await page.locator("body").innerText()).slice(-1800),
          errors,
        );
        throw e;
      } finally {
        await page.close();
      }
    }
  }
  const intact = start("Save minutes");
  const minutes = await report(
    intact.scope,
    (artifact) => intact.save({ artifacts: [artifact] }),
    "Minutes",
  );
  finishExecution(db, intact.scope, a.id, "completed", () =>
    intact.save({
      content: "Saved.",
      status: "complete",
      execution_path: "model",
    }),
  );
  assert.equal((await direct()).messages.at(-1).outcome, "completed");
  assert.equal(await status(download(minutes.id)), 200);
  intact.save({ artifacts: [] });
  assert.equal((await direct()).messages.at(-1).outcome, "failed");
  assert.equal(await status(download(minutes.id)), 404);
  const saved = db.get("messages", provisional.reply);
  provisional.save({ artifacts: [...saved.artifacts, ...saved.artifacts] });
  assert.equal(
    (await direct()).messages.find((m) => m.id === saved.id).artifacts.length,
    1,
  );
  provisional.save({
    artifacts: [{ ...saved.artifacts[0], content: "modified" }],
  });
  assert.equal(await status(link), 404);
  assert.equal(
    (await direct()).messages.find((m) => m.id === saved.id).artifacts,
    undefined,
  );
  provisional.save({ artifacts: [] });
  assert.equal(
    (await direct()).messages.find((m) => m.id === saved.id).missing_artifact,
    true,
  );
  db.put("documents", { ...doc, enabled: false }, true);
  const removed = (await get(sourcePath)).messages.at(-1);
  assert.equal(removed.outcome, "failed");
  assert(!JSON.stringify(removed).includes("Cedar meeting"));
  const legacy=f.chat(a,"Prior project prompt");
  for (const role of ["user","assistant"]) db.put("messages",{...fields,conversation_id:legacy,role,content:"Prior project text",status:"complete"});
  const listPath="/api/conversations?assistant="+a.id;
  assert((await get(listPath)).some(row=>row.id===legacy));
  db.put(
    "assistants",
    { ...db.get("assistants", a.id), project_id: f.outside.project_id },
    true,
  );
  assert(!JSON.stringify(await get("/api/conversations/"+legacy)).includes("Prior project text"));
  assert(!(await get(listPath)).some(row=>row.id===chat || row.id===legacy));
  assert.equal(await status(projectLink(partial, confirmed)), 404);
  assert(
    !JSON.stringify(
      (await get(path)).find((r) => r.id === partial.id),
    ).includes("Briefing saved."),
  );
  assert(!JSON.stringify(await direct()).includes("Sent successfully."));
  assert.equal(calls, 2);
  console.log(
    "PASS source identity and removal, duplicate, altered and missing artifacts, isolation and no replay",
  );
} finally {
  await browser?.close();
  await f.close();
}

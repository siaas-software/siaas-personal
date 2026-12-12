import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

export async function verifyWorkbench({ page, origin, headers }) {
  const post = async (path, body) => {
    const response = await fetch(origin + path, {
      method: "POST",
      headers: { ...headers, origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert(response.ok, await response.clone().text());
    return response.json();
  };
  const capture = async (name) => {
    const directory = process.env.SIAAS_SCREENSHOT_DIR;
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    await page.screenshot({
      path: join(directory, name + ".png"),
      animations: "disabled",
    });
  };
  const project = await post("/api/projects", { name: "Maintenance handbook" });
  const assistant = await post("/api/assistants", {
    project_id: project.id,
    name: "Service assistant",
    model_id: null,
  });
  const note = await post("/api/documents", {
    assistant_id: assistant.id,
    kind: "text",
    title: "Inspection schedule",
    text: "Check the intake filter every 500 hours.",
  });
  await page.goto(origin + "/?assistant=" + assistant.id);
  const title = page.getByRole("button", {
    name: "Inspection schedule",
    exact: true,
  });
  await title.waitFor();
  const panel = page.getByRole("complementary", {
    name: "Context panel",
    includeHidden: true,
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture("assistant");
  assert.equal(await page.locator("#assistant-context").isVisible(), false);
  const reads = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.includes("/api/documents/" + note.id))
      reads.push(r.url());
  });
  await title.click();
  await panel.getByRole("heading", { name: "Resource Inspector" }).waitFor();
  assert.deepEqual(
    reads,
    [],
    "Selecting a resource must not request its content",
  );
  const use = panel.getByRole("switch", { name: "Use in chat" });
  assert(await use.isChecked());
  const persisted = page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url().endsWith("/api/local/knowledge"),
  );
  await use.click();
  assert((await persisted).ok());
  await page.waitForFunction(
    () => !document.querySelector("#assistant-context [role=switch]").checked,
  );
  await capture("inspector");
  await panel.getByRole("button", { name: "Close panel" }).focus();
  await page.keyboard.press("Escape");
  assert(await title.evaluate((node) => document.activeElement === node));
  const knowledge = page.getByRole("button", {
    name: "Knowledge Base",
    exact: true,
  });
  await knowledge.click();
  await page.getByRole("button", { name: "Shortcuts", exact: true }).click();
  await panel
    .getByRole("heading", { name: "Shortcuts", exact: true })
    .first()
    .waitFor();
  assert.equal(await title.isVisible(), false);
  await panel.getByRole("button", { name: "Close panel" }).click();
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Reflow at " + width,
    );
  }
  await capture("assistant-narrow");
  await page.reload();
  await knowledge.click();
  await title.click();
  assert(
    !(await use.isChecked()),
    "Resource preference persists across reload",
  );
  console.log(
    "PASS: default-closed context, metadata-only inspection, scoped toggle and persistence, focus return, independent shortcuts, 768/390/320 px reflow",
  );
}

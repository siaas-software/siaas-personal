// Run the same review driver against the two production standalone builds.
// Use AXE_PATH for an optional local axe-core script. No external runtime requests.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

async function discoverTool(api, project) {
  const fixture = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const msg = JSON.parse(Buffer.concat(parts));
    if (msg.id === undefined) return res.writeHead(202).end();
    const result =
      msg.method === "initialize"
        ? {
            protocolVersion: "2025-11-25",
            serverInfo: { name: "Service", version: "1" },
            capabilities: { tools: {} },
          }
        : {
            tools: [
              {
                name: "inspection_schedule",
                description: "Read the inspection schedule.",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          };
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ id: msg.id, jsonrpc: "2.0", result }));
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  try {
    const path = "/api/projects/" + project.id + "/mcp";
    const { id } = await api(path, {
      op: "save",
      name: "Workshop service",
      config: {
        transport: "http",
        endpoint: "http://127.0.0.1:" + fixture.address().port + "/mcp",
        allowLoopback: true,
      },
    });
    await api(path, { op: "connect", id });
    return path;
  } finally {
    fixture.closeAllConnections();
    fixture.close();
  }
}

export async function reviewSurfaces({
  page,
  origin,
  headers,
  output,
  baseline,
}) {
  page.setDefaultTimeout(12000);
  const api = async (path, body) => {
    const response = await fetch(origin + path, {
      headers,
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    });
    assert(response.ok, path + " " + response.status);
    return response.json();
  };
  const main = await readFile("desktop/main.cjs", "utf8");
  const policy = main.match(/"Content-Security-Policy":\s*\[\s*"([^"]+)"/)[1];
  await page.route(
    (url) => url.origin === origin,
    async (route) => {
      if (route.request().resourceType() !== "document")
        return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), "content-security-policy": policy },
      });
    },
  );
  const project = await api("/api/projects", {
    name: "Service handbook",
    description: "Service schedules and maintenance records",
  });
  const assistant = await api("/api/assistants", {
    project_id: project.id,
    name: "Service assistant",
    description: "Maintenance and spare parts",
    instructions:
      "Use the inspection schedule. Include service intervals and cite the source.",
    model_id: null,
    research: {
      version: 2,
      websites: [{ url: "https://example.org/service", scope: "section" }],
      websitesConfirmed: true,
    },
  });
  await api("/api/documents", {
    assistant_id: assistant.id,
    kind: "text",
    title: "Inspection schedule",
    text: "Inspect the intake filter every 500 hours.",
  });
  const mcp = await discoverTool(api, project);
  const cdp = await page.context().newCDPSession(page);
  let screen = [1440, 900, 1];
  const size = async (width, height, zoom = 1) => {
    screen = [width, height, zoom];
    await page.setViewportSize({
      width: Math.round(width / zoom),
      height: Math.round(height / zoom),
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: Math.round(width / zoom),
      height: Math.round(height / zoom),
      deviceScaleFactor: zoom,
      mobile: false,
    });
  };
  const role = (role, name, root = page) =>
    root.getByRole(role, { name, exact: true });
  const button = (name, root) => role("button", name, root);
  const report = [];
  const axe =
    process.env.AXE_PATH && !baseline
      ? await readFile(process.env.AXE_PATH, "utf8")
      : null;
  async function shot(name, audit = false) {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((animation) =>
            Number.isFinite(animation.effect?.getComputedTiming().endTime),
          )
          .map((animation) => animation.finished),
      );
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
    });
    await page.mouse.move(1, 1);
    const capture = await cdp.send("Page.captureScreenshot", { format: "png" });
    const png = Buffer.from(capture.data, "base64");
    assert.deepEqual(
      [png.readUInt32BE(16), png.readUInt32BE(20)],
      screen.slice(0, 2),
    );
    await writeFile(join(output, name + ".png"), png);
    const stats = await page.evaluate(() => {
      const visible = (selector) =>
        Array.from(document.querySelectorAll(selector)).filter(
          (el) => el.clientWidth,
        );
      const overflow = visible(
        "html, .settings-page, .ds-settings, .project-config, .settings-panel, .ds-context, .ds-knowledge, .chat-panel, .assistant-editor, .knowledge-panel, .ds-project-policy",
      )
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.className, el.clientWidth, el.scrollWidth]);
      const bounds = (selector) => {
        const node = document.querySelector(selector);
        return node && node.clientWidth
          ? [node.clientWidth, node.clientHeight]
          : null;
      };
      return {
        viewport: [innerWidth, innerHeight],
        chat: bounds(".workbench-chat"),
        banner: bounds(".assistant-chat-setup"),
        scale: devicePixelRatio,
        lang: document.documentElement.lang,
        overflow,
      };
    });
    assert.equal(stats.scale, screen[2]);
    let violations = [];
    if (audit && axe) {
      if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axe);
      violations = await page.evaluate(async () => {
        const result = await window.axe.run({
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
          },
        });
        return result.violations.map((v) => [
          v.id,
          v.nodes.map((n) => [n.target, n.failureSummary]),
        ]);
      });
    }
    const row = { name, ...stats, audited: Boolean(axe && audit), violations };
    console.log(JSON.stringify(row));
    report.push(row);
  }
  const assistantURL = origin + "/?assistant=" + assistant.id;
  const projectsURL = origin + "/?project=" + project.id;
  await page.goto(projectsURL);
  await button("Project actions").click();
  await role("menuitem", "Configuration").click();
  const dialog = role(baseline ? "dialog" : "region", "Project settings");
  await dialog.getByLabel("Name", { exact: true }).waitFor();
  if (!baseline) {
    assert.equal(await page.getByRole("dialog").count(), 0);
    await shot("project", true);
    await button("Permissions", dialog).click();
  }
  await button("Add rule", dialog).click();
  const capability = dialog.getByLabel("Capability", { exact: true }).last();
  if (baseline) await capability.fill("documents.read");
  else await capability.selectOption("documents.read");
  await role("radio", "Ask", dialog).last().check();
  if (baseline) {
    await dialog.getByLabel("Name", { exact: true }).focus();
    await shot("project");
  } else {
    await shot("permissions");
    await button("MCP", dialog).click();
    await dialog.getByText("Workshop service", { exact: true }).waitFor();
    await dialog
      .locator("summary")
      .filter({ hasText: "inspection_schedule" })
      .click();
    const toggle = role("switch", "Available to selected assistant", dialog);
    await toggle.scrollIntoViewIfNeeded();
    assert(await toggle.isDisabled());
    await shot("assignment-disabled");
    await dialog
      .getByLabel("Assign tools to assistant")
      .selectOption(assistant.id);
    for (const enabled of [true, false]) {
      const posted = page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith("/mcp"),
      );
      await toggle.click();
      assert((await posted).ok());
      await page.waitForFunction(
        (value) =>
          document.querySelector("#project-connections input[role=switch]")
            ?.checked === value,
        enabled,
      );
      const state = await api(mcp + "?assistant=" + assistant.id);
      const tool = state.servers[0].tools[0];
      assert.equal(state.assignments[tool.capability] === tool.digest, enabled);
      if (enabled) {
        await dialog.locator('input[role="switch"]:enabled:checked').waitFor();
        await shot("assignment-enabled", true);
      }
    }
    await button("Actions", dialog).click();
    await shot("project-actions", true);
    await button("Permissions", dialog).click();
    assert.equal(await capability.inputValue(), "documents.read");
    assert(await role("radio", "Ask", dialog).last().isChecked());
    await size(1280, 720);
    await shot("project-1280");
    await size(390, 844);
    await button("Permissions", dialog).click();
    await shot("project-390", true);
    await size(1440, 900);
  }
  const saved = page.waitForResponse(
    (r) => r.request().method() === "PUT" && r.url().includes("/permissions"),
  );
  await button("Save rules", dialog).click();
  assert((await saved).ok());
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  if (!baseline)
    await page.waitForFunction(() =>
      document.activeElement?.classList.contains("project-actions-trigger"),
    );
  await page.goto(assistantURL);
  const title = button("Inspection schedule");
  await title.waitFor();
  assert(!(await page.locator("#assistant-context").isVisible()));
  const question = page.getByPlaceholder("Type a message…");
  await question.fill("1250 + 500");
  await question.press("Enter");
  await page
    .getByText("Local response · no model used", { exact: true })
    .waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot("workbench", true);
  await title.click();
  await role("heading", "Resource Inspector").waitFor();
  await shot("inspector", true);
  if (!baseline) {
    await size(1024, 768);
    await shot("inspector-1024");
    await size(1440, 900);
    await page.keyboard.press("Escape");
    assert(await title.evaluate((el) => document.activeElement === el));
    const knowledge = button("Knowledge Base");
    await knowledge.click();
    await button("Shortcuts").click();
    await shot("shortcuts-compact", true);
    await page.keyboard.press("Escape");
    assert.equal(await knowledge.getAttribute("aria-expanded"), "false");
    await knowledge.click();
    await size(1280, 720);
    await shot("chat-1280");
    await size(1440, 900);
  }
  if (baseline) await role("tab", "Configuration").click();
  else {
    await role("tab", "Chat").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(
      await role("tab", "Configuration").getAttribute("aria-selected"),
      "true",
    );
  }
  const url = page.getByLabel("Website URL 1");
  await url.waitFor();
  await shot("assistant", true);
  if (!baseline) {
    const consent = role("switch", "Consult configured websites");
    const savedAssistant = async () =>
      (await api("/api/workspace")).assistants.find(
        (a) => a.id === assistant.id,
      );
    assert(await consent.isChecked());
    await consent.focus();
    await page.keyboard.press("Space");
    assert(!(await consent.isChecked()));
    await shot("assistant-draft");
    assert((await savedAssistant()).research.websitesConfirmed);
    await button("Profile and instructions").click();
    await shot("assistant-profile", true);
    await button("Sources").click();
    assert(!(await consent.isChecked()));
    await button("Cancel").click();
    assert(await consent.isChecked());
    await consent.click();
    let resume;
    const pending = new Promise((resolve) => {
      resume = resolve;
    });
    await page.route(
      "**/api/assistants/" + assistant.id,
      async (route) => {
        await pending;
        await route.continue();
      },
      { times: 1 },
    );
    await button("Save settings").click();
    await page.getByText("Saving…", { exact: true }).waitFor();
    assert(await button("Save settings").isDisabled());
    await shot("assistant-saving");
    resume();
    await page.getByText("Settings saved.", { exact: true }).waitFor();
    const persisted = (await savedAssistant()).research;
    assert.equal(persisted.websitesConfirmed, false);
    assert.equal(persisted.websites[0].scope, "section");
    await page.reload();
    await role("tab", "Configuration").click();
    await url.waitFor();
    assert(!(await consent.isChecked()));
    await button("Research limits and source selection").click();
    await button("Save settings").scrollIntoViewIfNeeded();
    await shot("assistant-advanced");
    await size(1024, 768);
    await shot("assistant-1024");
    await size(1440, 900);
  }
  await page.goto(assistantURL);
  await button("Settings").click();
  await role("heading", "About").waitFor();
  await shot("global", true);
  if (baseline) return;
  let release;
  const loading = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/licenses",
    async (route) => {
      await loading;
      await route.continue();
    },
    { times: 1 },
  );
  await button("View Third-Party Notices").click();
  await page.getByText("Reading local files…").waitFor();
  await shot("licenses-loading");
  release();
  await page.locator(".license-text").waitFor();
  await page.keyboard.press("Escape");
  await button("Local media").click();
  await page
    .getByRole("switch", {
      name: /Enable local CPU processing|Enable the local Media Engine/,
    })
    .waitFor();
  await shot("global-media", true);
  await size(1280, 720, 1.25);
  await page.goto(assistantURL + "&lang=it");
  await title.waitFor();
  await shot("chat-it-125", true);
  await role("tab", "Configurazione").click();
  await page.getByLabel("URL del sito 1").waitFor();
  await shot("assistant-it-125", true);
  await size(1440, 900, 1.5);
  await button("Impostazioni").click();
  await role("heading", "Informazioni").waitFor();
  await shot("global-it-150", true);
  await size(1280, 720);
  await page.goto(projectsURL + "&lang=it");
  await button("Azioni progetto").click();
  await role("menuitem", "Configurazione").click();
  const progetto = role("region", "Impostazioni progetto");
  await progetto.getByLabel("Nome", { exact: true }).waitFor();
  await shot("project-it-1280", true);
  await page.keyboard.press("Escape");
  await progetto.waitFor({ state: "hidden" });
  await size(768, 900);
  await page.goto(assistantURL + "&lang=it");
  await role("tab", "Configurazione").click();
  await page.getByLabel("URL del sito 1").waitFor();
  await shot("assistant-it-768");
  await size(390, 844);
  await shot("assistant-it-390", true);
  await size(320, 800);
  await page.goto(assistantURL);
  await role("tab", "Chat").waitFor();
  await page.locator('.ds-workbench[data-knowledge="closed"]').waitFor();
  await shot("chat-320", true);
  await button("Knowledge Base").click();
  await title.click();
  await shot("inspector-320", true);
  await page.keyboard.press("Escape");
  await size(1440, 900);
  await page.goto(assistantURL);
  await page.getByLabel("Source URI").fill("https://127.0.0.1/private");
  const rejected = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/local/knowledge/web") &&
      r.request().method() === "POST",
  );
  await button("Add URI").click();
  assert.equal((await rejected).status(), 400);
  await page
    .getByRole("alert")
    .filter({ hasText: /Unable to read|public/ })
    .waitFor();
  await shot("knowledge-error");
  assert.deepEqual(
    report.filter((row) => row.overflow.length || row.violations.length),
    [],
  );
}

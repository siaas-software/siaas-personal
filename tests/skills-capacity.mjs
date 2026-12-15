import { fixtureEnv } from "./rc71-profile.mjs";
// Opt-in desktop HTTP + Chromium measurement. Run after desktop:build with tsx.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtemp, rm, stat, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import JSZip from "jszip";
import { chromium } from "playwright";
import { LocalDatabase } from "../src/lib/local/database.ts";
import { LOCAL_USER_ID } from "../src/lib/runtime.ts";
import { installSkill, assignSkill } from "../src/lib/local/project-skills.ts";
import { inspectSkillArchive } from "../src/lib/local/skill-archive.ts";

const count = Number(process.argv[2]);
assert(Number.isInteger(count) && count >= 1 && count <= 500);
const directory = await mkdtemp(join(tmpdir(), "siaas-skills-capacity-"));
const db = new LocalDatabase(fixtureEnv(directory).SIAAS_DATA_DIR);
let server, exited, browser;
try {
  const project = db.put("projects", {
    name: "Capacity",
    tenant_id: LOCAL_USER_ID,
  });
  const assistant = db.put("assistants", {
    name: "Reader",
    project_id: project.id,
    tenant_id: LOCAL_USER_ID,
  });
  const zip = new JSZip();
  zip.file(
    "capacity/SKILL.md",
    "---\nname: capacity\ndescription: Capacity sample\n---\n" +
      "Read local guidance. ".repeat(750),
  );
  zip.file("capacity/references/example.md", "Reference. ".repeat(2400));
  const pack = await inspectSkillArchive(
    await zip.generateAsync({ type: "nodebuffer" }),
  );
  for (let i = 0; i < count; i++) {
    const id = installSkill(db, project.id, pack, "copy");
    assignSkill(db, project.id, assistant.id, id, pack.digest, true);
  }
  db.sql.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const dbBytes = (await stat(join(fixtureEnv(directory).SIAAS_DATA_DIR, "siaas.sqlite"))).size;
  const packageBytes = db.sql
    .prepare(
      "SELECT sum(length(CAST(package AS BLOB))) AS n FROM project_skills",
    )
    .get().n;
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((done) => listener.close(done));
  const origin = "http://127.0.0.1:" + port;
  const key = "isolated-skill-capacity-test-key-000000";
  server = spawn(process.execPath, ["server.js"], {
    cwd: resolve(".next/standalone"),
    stdio: "ignore",
    env: {
      ...process.env,
      ...fixtureEnv(directory),
      SIAAS_RUNTIME: "desktop",
      SIAAS_DESKTOP_KEY: key,
      SIAAS_DESKTOP_ORIGIN: origin,
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      NODE_ENV: "production",
    },
  });
  exited = once(server, "exit");
  for (let i = 0; i < 100; i++) {
    if ((await fetch(origin).catch(() => null))?.ok) break;
    await delay(100);
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
  });
  const page = await browser.newPage({
    extraHTTPHeaders: { "x-siaas-desktop-key": key },
  });
  page.setDefaultTimeout(15000);
  await page.goto(origin + "/?project=" + project.id);
  await page
    .getByRole("button", { name: "Project actions", exact: true })
    .click();
  const before = performance.now();
  await page
    .getByRole("menuitem", { name: "Configuration", exact: true })
    .click();
  await page.getByRole("button", { name: "Skills", exact:true }).click();
  const group = page.getByRole("group", { name: "Procedural Skills" });
  const boxes = group.getByRole("checkbox");
  await boxes.nth(count - 1).waitFor({ state: "attached" });
  const openMs = Math.round(performance.now() - before);
  const select = group.getByRole("combobox");
  const start = performance.now();
  await select.selectOption(assistant.id);
  await page.waitForFunction(
    (n) =>
      document.querySelectorAll("fieldset input[type=checkbox]:checked")
        .length >= n,
    count,
  );
  assert.equal(await group.locator("input:checked").count(), count);
  const selectMs = Math.round(performance.now() - start);
  const endpoint =
    origin +
    "/api/projects/" +
    project.id +
    "/skill-packages?assistant=" +
    assistant.id;
  const times = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    const res = await fetch(endpoint, {
      headers: { "x-siaas-desktop-key": key },
    });
    assert(res.ok);
    assert.equal((await res.json()).enabled.length, count);
    times.push(Math.round(performance.now() - start));
  }
  const status = await readFile("/proc/" + server.pid + "/status", "utf8");
  const rssKiB = Number(status.match(/^VmHWM:\s+(\d+)/m)[1]);
  console.log(
    JSON.stringify({
      count,
      packageBytes,
      dbBytes,
      openMs,
      selectMs,
      httpMs: times,
      serverPeakRssKiB: rssKiB,
    }),
  );
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null)
    server.kill();
  if (exited) await exited;
  db.close();
  await rm(directory, { recursive: true, force: true });
}

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { arch, platform, release, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron } from "playwright";

const [output, left, right] = process.argv.slice(2);
assert(
  output && left && right,
  "Provide result.json, baseline checkout and candidate checkout.",
);
const report = {
  platform: platform(),
  architecture: arch(),
  osRelease: release(),
  node: process.version,
  samples: [],
  revisions: {},
  status: "running",
};
const save = () => writeFile(output, JSON.stringify(report, null, 2) + "\n");
const roots = { baseline: resolve(left), candidate: resolve(right) };
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function measure(label, checkDialog) {
  const root = roots[label];
  const require = createRequire(join(root, "package.json"));
  const profile = await mkdtemp(join(tmpdir(), "siaas-fluent-profile-"));
  const env = {
    ...process.env,
    SIAAS_NODE_EXECUTABLE: process.execPath,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    const start = performance.now();
    app = await electron.launch({
      executablePath: require("electron"),
      args: ["--user-data-dir=" + profile, join(root, "desktop/main.cjs")],
      cwd: root,
      env,
      timeout: 90000,
    });
    const page = await app.firstWindow({ timeout: 60000 });
    const newProject = page
      .getByRole("button", { name: "New project", exact: true })
      .first();
    await newProject.waitFor();
    const startupMs = performance.now() - start;
    const activeProfile = await app.evaluate(({ app }) =>
      app.getPath("userData"),
    );
    assert.equal(
      await realpath(activeProfile),
      await realpath(profile),
      "Unexpected Electron profile",
    );
    await newProject.click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.waitFor();
    const interactiveMs = performance.now() - start;
    const memory = await app.evaluate(({ app, BrowserWindow }) => {
      const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
      const renderer = app.getAppMetrics().find((p) => p.pid === pid);
      return {
        kib: renderer?.memory.workingSetSize,
        sandboxed: renderer?.sandboxed,
      };
    });
    assert(
      Number.isFinite(memory.kib) && memory.kib > 0,
      "Renderer working set unavailable",
    );
    if (checkDialog) {
      await dialog
        .getByLabel("Project name", { exact: true })
        .fill("Fluent qualification");
      await dialog
        .getByRole("button", { name: "Create project", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Project actions", exact: true })
        .click();
      await page
        .getByRole("menuitem", { name: "Configuration", exact: true })
        .click();
      const settings = page
        .getByRole("dialog", { name: "Project settings" })
        .or(page.getByRole("region", { name: "Project settings" }));
      await settings.getByLabel("Name", { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await settings.waitFor({ state: "hidden" });
      await page
        .getByRole("heading", { name: "Fluent qualification." })
        .waitFor();
    }
    return {
      label,
      startupMs,
      interactiveMs,
      rendererWorkingSetKiB: memory.kib,
      rendererSandboxed: memory.sandboxed,
      dialogChecked: checkDialog,
    };
  } finally {
    try {
      await app?.close();
    } finally {
      await rm(profile, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 250,
      });
    }
  }
}

try {
  for (const [label, root] of Object.entries(roots)) {
    const require = createRequire(join(root, "package.json"));
    report.revisions[label] = {
      commit: execFileSync("git", ["-C", root, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
      electron: require("electron/package.json").version,
    };
  }
  await save();
  for (let pair = 0; pair < 5; pair++) {
    for (const label of pair % 2
      ? ["candidate", "baseline"]
      : ["baseline", "candidate"]) {
      console.log(`Run ${pair + 1}/5, ${label}`);
      report.samples.push(await measure(label, pair === 4));
      await save();
    }
  }
  report.medians = Object.fromEntries(
    Object.keys(roots).map((label) => {
      const samples = report.samples.filter((sample) => sample.label === label);
      return [
        label,
        Object.fromEntries(
          ["startupMs", "interactiveMs", "rendererWorkingSetKiB"].map((key) => [
            key,
            median(samples.map((sample) => sample[key])),
          ]),
        ),
      ];
    }),
  );
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error.message;
  throw error;
} finally {
  await save();
  console.log("Evidence:", output);
}

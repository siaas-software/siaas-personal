import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCAL_USER_ID } from "../src/lib/runtime";
import { LocalDatabase } from "../src/lib/local/database";
import { verifyVulkanPlacement } from "../src/lib/local/media/generator";
import { saveMedia } from "../src/lib/local/media/service";

test("Vulkan placement verifier rejects absent, mixed and ambiguous evidence", () => {
  const weights =
    "total params memory size = 651.92MB (VRAM 651.92MB, RAM 0.00MB): text_encoders 159.13MB(VRAM), diffusion_model 488.12MB(VRAM), vae 4.67MB(VRAM)";
  const split = "## SPLIT #0: Vulkan0 # 2 inputs";
  const buffers = ["clip", "unet", "taesd"].map(
    (name) =>
      name +
      " compute buffer size: 16.00 MB(VRAM) on Vulkan0 (peak across 1 segment)",
  );
  const log = [weights, split, ...buffers].join("\n");
  verifyVulkanPlacement(log);
  verifyVulkanPlacement(log.replace(split, ""));
  for (const bad of [
    log.replace(split, "").replace("16.00 MB", "0.00 MB"),
    log.replace(split, "").replace("on Vulkan0", "on CPU"),
    log.replace("taesd", "other"),
    log.replace("4.67MB(VRAM)", "0.00MB(VRAM)"),
    log.replace("159.13MB(VRAM)", "159.13MB(RAM)"),
    log.replace("on Vulkan0", "on CPU"),
    log + "\n## SPLIT #1: CPU # 1 inputs",
    log + "\n## SPLIT #1: unknown device # 1 inputs",
    log + "\n" + weights,
  ])
    assert.throws(() => verifyVulkanPlacement(bad), /placement/);
});

test("qualification measurements publish atomically and are removed with the scoped artifact", () => {
  const directory = mkdtempSync(join(tmpdir(), "siaas-media-metrics-"));
  const db = new LocalDatabase(directory);
  try {
    const p = db.put("projects", {
      tenant_id: LOCAL_USER_ID,
      name: "Project",
    }).id;
    const a = db.put("assistants", {
      tenant_id: LOCAL_USER_ID,
      project_id: p,
      name: "Assistant",
    }).id;
    const data = Buffer.from("opaque");
    const store = (wallMs: number) =>
      saveMedia(db, p, a, "image/png", data, undefined, {
        peakJobCommitBytes: 1000,
        wallMs,
      });
    assert.throws(() => store(90001), /CHECK/);
    assert.equal(
      db.sql.prepare("SELECT count(*) AS n FROM media_files").get()?.n,
      0,
    );
    const id = store(2500);
    assert.equal(
      db.sql
        .prepare("SELECT wall_ms FROM media_qualification WHERE file_id=?")
        .get(id)?.wall_ms,
      2500,
    );
    db.sql.prepare("DELETE FROM media_files WHERE id=?").run(id);
    assert.equal(
      db.sql.prepare("SELECT count(*) AS n FROM media_qualification").get()?.n,
      0,
    );
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

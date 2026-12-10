import { strict as assert } from "node:assert";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  existsSync,
  writeFileSync,
} from "node:fs";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { LocalDatabase } from "../src/lib/local/database";
import { claimMediaStaging, workerArgs, mediaProfiles } from "../src/lib/local/media/worker";
import { mediaDownload } from "../src/lib/media-download";

test(
  "desktop keeps live staging and deletes abandoned media without replay",
  { skip: process.platform !== "linux" },
  () => {
    const dir = mkdtempSync(join(tmpdir(), "siaas-media-owner-"));
    const db = new LocalDatabase(dir);
    try {
      const live = claimMediaStaging(db);
      const name = basename(live).split("_");
      name[2] = "2147483647";
      name[4] = randomUUID();
      const abandoned = join(dirname(live), name.join("_"));
      mkdirSync(abandoned);
      writeFileSync(join(abandoned, "prompt.txt"), "example prompt");
      const second = new LocalDatabase(dir);
      try {
        assert(!existsSync(abandoned));
        assert(existsSync(live));
        assert.throws(() => claimMediaStaging(second), /already active/);
        assert.equal(
          second.sql.prepare("SELECT count(*) AS n FROM media_files").get()?.n,
          0,
        );
        rmSync(live, { recursive: true });
        assert(existsSync(claimMediaStaging(second)));
      } finally {
        second.close();
      }
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
test("only a native result for the selected assistant can render its download", () => {
  const a = randomUUID(),
    url = "/api/assistants/" + a + "/media?file=" + randomUUID(),
    result = "[Download / Scarica](" + url + ")";
  assert.equal(mediaDownload(result, a), url);
  for (const text of [
    result + " extra",
    result.replace(url, "https://example.com"),
    result.replace("media?file", "media?other"),
  ])
    assert.equal(mediaDownload(text, a), undefined);
  assert.equal(mediaDownload(result), undefined);
  assert.equal(mediaDownload(result, randomUUID()), undefined);
});

test("worker limits stay specific to the verified operation", () => {
  const image = workerArgs("sdxsCpu", "sd-cli", []);
  const processing = workerArgs("ffmpeg", "ffmpeg", []);
  assert.ok(image.includes("--as=4831838208") && image.includes("--cpu=100"));
  assert.ok(processing.includes("--as=1610612736") && processing.includes("--cpu=40"));
  assert.equal(mediaProfiles.sdxsCpu.wallMs, 90000);
  assert.equal(mediaProfiles.ffmpeg.wallMs, 30000);
});

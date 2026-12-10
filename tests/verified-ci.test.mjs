import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepareArchives } from "../scripts/verified-ci.mjs";

test("verified input acquisition retains authenticated bytes across cache replacement", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "verified-deps-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = join(root, "cache");
  const url = "https://registry.npmjs.org/example/-/example-1.tgz";
  const bytes = Buffer.from("bounded archive fixture");
  const digest = createHash("sha512").update(bytes).digest();
  const entry = {
    resolved: url,
    integrity: "sha512-" + digest.toString("base64"),
  };
  await writeFile(
    join(root, "package-lock.json"),
    JSON.stringify({
      lockfileVersion: 3,
      packages: { "": {}, "node_modules/example": entry },
    }),
  );
  const offline = async () => {
    throw Error("offline");
  };
  await assert.rejects(
    prepareArchives(root, cache, { download: offline }),
    /offline/,
  );
  await assert.rejects(
    prepareArchives(root, cache, {
      download: async () => Buffer.from("incorrect"),
    }),
    /integrity mismatch/,
  );
  await prepareArchives(root, cache, { download: async () => bytes });
  const prepared = await prepareArchives(root, cache, { download: offline });
  await writeFile(
    join(cache, digest.toString("hex")),
    "changed after verification",
  );
  assert.deepEqual(prepared.get(url).bytes, bytes);
  await assert.rejects(
    prepareArchives(root, cache, { download: offline }),
    /integrity mismatch/,
  );
});

// Rehearse consumer adoption from Git objects without modifying either checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [checkout, ref] = process.argv.slice(2);
assert(checkout && /^[0-9a-f]{40}$/.test(ref), "Supply a local Templates checkout and full commit");
const root = fileURLToPath(new URL("../", import.meta.url));
const raw = execFileSync("git", ["-C", resolve(checkout), "show", ref + ":catalog.json"]);
const hash = data => createHash("sha256").update(data).digest("hex");
assert.equal(hash(raw), "e5ca323a76ea46580202dadd5797e076ea592bf1dca580dbfd7c89052183a838", "Review changed catalog");
const config = JSON.parse(await readFile(join(root,"templates-source.json")));
const original = JSON.parse(await readFile(join(root,config.output)));
config.templateIds = [...new Set([...config.templateIds, "business-launch-plan", "ai-video-studio"])];
assert.equal(config.templateIds.length,10);
const temp = await mkdtemp(join(tmpdir(),"rc7-catalog-"));
try {
  for (const path of ["package.json","scripts/sync-templates.mjs","src/lib/project-colors.ts"]) {
    await mkdir(dirname(join(temp,path)),{recursive:true});
    await copyFile(join(root,path),join(temp,path));
  }
  await symlink(join(root,"node_modules"),join(temp,"node_modules"),"junction");
  await writeFile(join(temp,"catalog.json"),raw);
  await writeFile(join(temp,"templates-source.json"),JSON.stringify(config));
  execFileSync(process.execPath, ["--import","tsx","scripts/sync-templates.mjs","--ref",ref,"--catalog","catalog.json"],{cwd:temp});
  const generated = await readFile(join(temp,config.output));
  const snapshot = JSON.parse(generated);
  assert.deepEqual(Object.keys(snapshot),config.templateIds);
  for (const [id,entry] of Object.entries(original)) assert.deepEqual(snapshot[id],entry);
  assert.equal(hash(generated),"5e3e23be33e6c842b3ccc27d6fe48615fbcf877977f7cf5e751df2ca42a8293a");
  console.log("Reviewed ten presets verified at " + ref);
} finally { await rm(temp,{recursive:true,force:true}); }

import { verifyServerFiles } from "../scripts/lib/server-files.mjs";
import { verifyHeadlessNotices, packageRoots } from "../scripts/lib/headless-notices.mjs";
import { build } from "esbuild";
// Inspect the actual staged or unpacked resources; never launch the desktop.
import assert from 'node:assert/strict';
import asar from '@electron/asar';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const root=resolve(process.argv[2] || '.desktop/resources');
const manifest=JSON.parse(await readFile(join(root,'helpers/dependencies.json'),'utf8'));
assert.equal(manifest.tar.version,'8.2.2');
assert(manifest.tar.inputs.length>0);
const helper=await readFile(join(root,'helpers/install-ollama.cjs'));
assert(helper.includes(Buffer.from('node_modules/tar/')));
assert(!helper.includes(Buffer.from('node_modules/app-builder-lib/')));
assert(!helper.includes(Buffer.from('node_modules/node-gyp/')));
for (const [packaged, upstream] of [
  ['server/licenses/zod/LICENSE', 'node_modules/zod/LICENSE'],
  ['server/licenses/react-markdown/license', 'node_modules/react-markdown/license'],
  ['server/licenses/@langchain/core/LICENSE', 'node_modules/@langchain/core/LICENSE'],
  ['server/licenses/@fluentui/react-components/LICENSE', 'node_modules/@fluentui/react-components/LICENSE'],
  ['server/licenses/@griffel/react/LICENSE.md', 'node_modules/@griffel/react/LICENSE.md'],
  ...['fluent-system-icons-2.0.348-LICENSE', 'embla-carousel-8.6.0-LICENSE'].map(file => [
    'server/docs/licensing/notices/' + file, 'docs/licensing/notices/' + file,
  ]),
  ['server/node_modules/next/license.md', 'node_modules/next/license.md'],
  ['server/node_modules/react/LICENSE', 'node_modules/react/LICENSE'],
  ['server/node_modules/yauzl/LICENSE', 'node_modules/yauzl/LICENSE'],
  ['server/node_modules/pend/LICENSE', 'node_modules/pend/LICENSE'],
  ['server/scripts/structured-licenses/node_modules_isarray/README.md', 'node_modules/isarray/README.md'],
  ['server/scripts/structured-licenses/node_modules_saxes/LICENSE', 'docs/licensing/notices/saxes-5.0.1-LICENSE'],
  ['helpers/tar-LICENSE.md', 'node_modules/tar/LICENSE.md'],
]) {
  assert.deepEqual(await readFile(join(root, packaged)), await readFile(upstream), packaged);
}
// Compare the entire upstream license set independently of Next's file trace.
// The supplemental directory must never introduce executables or package stubs.
const upstream = resolve('node_modules/next/dist/compiled');
const supplemental = join(root, 'server/licenses/next-compiled');
const expected = (await readdir(upstream, {recursive:true}))
  .filter(path => /(^|[\\/])LICENSE$/.test(path)).sort();
assert.equal(expected.length, 131, 'Review compiled notices when changing the pinned Next.js package');
const actual = [];
async function collectNotices(folder = '') {
  for (const entry of await readdir(join(supplemental, folder), {withFileTypes:true})) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await collectNotices(path);
    else {
      assert(entry.isFile(), path);
      actual.push(path);
    }
  }
}
await collectNotices();
assert.deepEqual(actual.sort(), expected, 'Unexpected Next.js compiled notice set');
for (const path of expected) {
  assert.deepEqual(await readFile(join(supplemental, path)), await readFile(join(upstream, path)), path);
}
for (const icon of ['icon.png', 'icon.ico', 'icon.icns', 'icon-provenance.json']) {
  assert.deepEqual(await readFile(join(root,'branding',icon)), await readFile(join('build',icon)), icon);
}
const review = new Set(["glob","exceljs","archiver","archiver-utils","zip-stream","@electron/asar","@electron/universal","app-builder-lib","dmg-builder","electron-builder","electron-builder-squirrel-windows","electron-winstaller","temp","rimraf","node-gyp"]);
const server = join(root,"server");
// Compare against this build's standalone entry, independently of staging.
const bound = await readFile(".next/standalone/server-bound.js");
const entry = await readFile(join(server, "server.js"));
const guardPrefix = Buffer.from('import rc71Guard from "./rc71-packaged.cjs";\nrc71Guard.start(import.meta.url);\n');
assert(entry.equals(Buffer.concat([guardPrefix, bound])), "Packaged server entry mismatch");
assert((await readFile(join(server,"rc71-packaged.cjs"))).equals(
  await readFile("scripts/lib/rc71-packaged.cjs")), "Packaged guard mismatch");
console.log(JSON.stringify({
  boundSha256: createHash("sha256").update(bound).digest("hex"),
  serverSha256: createHash("sha256").update(entry).digest("hex"),
}));
verifyServerFiles(server,true);
const rebuilt = await build({entryPoints:["scripts/installed-headless.ts"],bundle:true,format:"cjs",platform:"node",target:"node24",legalComments:"eof",write:false,metafile:true});
assert.deepEqual(Buffer.from(rebuilt.outputFiles[0].contents),await readFile(join(server,"headless.cjs")));
const {packages,sha256}=verifyHeadlessNotices(server);
assert.deepEqual(packages.map(p=>p.path),packageRoots(rebuilt.metafile.inputs));
const parser=JSON.parse(await readFile(join(server,"scripts/structured-licenses/manifest.json")));
for(const p of [...packages,...parser]) assert(!review.has(p.name) || (p.name==="exceljs" && parser.includes(p)),p.name);
for(const name of review) assert(!helper.includes(Buffer.from("node_modules/"+name+"/")),name);
console.log(JSON.stringify({headless:packages.length,sha256,parser:parser.length,review:[...review]}));
const vulnerable=[];
async function scan(dir){
 for(const ent of await readdir(dir,{withFileTypes:true})){
  const path=join(dir,ent.name);
  assert.doesNotMatch(ent.name, /^(?:sharp|libvips)(?:$|[-.])/i, path);
  if(ent.isDirectory())await scan(path);
  else if(ent.name==='package.json'){
   const pkg=JSON.parse(await readFile(path,'utf8'));
   assert.doesNotMatch(pkg.name ?? "", /^(?:sharp|@img\/sharp-.*|libvips)$/i, path);
   if(pkg.name==="exceljs"){
     assert.equal(pkg.version,"4.4.0");
     const traced = await readdir(join(path,'..'),{recursive:true});
     assert(!traced.some(f=>f.replaceAll('\\','/').startsWith('lib/stream/')));
   } else if(pkg.name==='tar'||review.has(pkg.name))vulnerable.push([pkg.name,pkg.version??null,path.slice(root.length+1).replaceAll('\\','/')]);
  }
 }
}
await scan(root);
for(const file of ["server/server.js","server/.next/required-server-files.json"]) {
 const config=await readFile(join(root,file),"utf8");
 assert(!config.includes(JSON.stringify(process.cwd())),file);
}
let compiledTarDigest = null;
if (process.argv.includes('--managed')) {
 // Check the installed archive in its actual host path. Include both positive
 // entries and the absence of tooling, node_modules and the raw helper.
 const archive = join(root, 'app.asar');
 assert.deepEqual(asar.extractFile(archive,"THIRD_PARTY_NOTICES.md"),await readFile("THIRD_PARTY_NOTICES.md"));
 for (const name of review) assert(!asar.extractFile(archive,"desktop/main.cjs").includes(Buffer.from("node_modules/"+name+"/")),name);
 const files = asar.listPackage(archive).map(path => path.replaceAll('\\','/').replace(/^\//,''))
   .filter(path => !asar.statFile(archive, path).files).sort();
 assert.deepEqual(files, [
   'LICENSE','THIRD_PARTY_NOTICES.md','desktop/connection-copy.cjs','desktop/main.cjs',
   'desktop/ollama-assets.json',
   'desktop/ollama-manager.cjs','desktop/preload.cjs','desktop/safe-zip.cjs','desktop/updates.cjs',
   'package.json'
 ], 'Unexpected selection in installed application archive');
 const copyHelper = 'desktop/connection-copy.cjs';
 assert.deepEqual(asar.extractFile(archive, copyHelper), await readFile(copyHelper),
   'Installed connection copy helper differs from source');
}
// Developer and managed builds now enforce the same acquisition policy.
assert.deepEqual(vulnerable, [], 'Server must exclude build tools and compiler archive parser');
const guard = await readFile(join(root,'server/node_modules/next/dist/lib/download-swc.js'),'utf8');
assert.equal(guard,'throw new Error("Compiler archive acquisition disabled in managed installation");\n');
const native = 'docs/licensing/notices/native';
const hashes = JSON.parse(await readFile(join(native, 'sha256.json')));
for (const [file, digest] of Object.entries(hashes)) {
 const bytes = await readFile(join(root, 'server', native, file));
 assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, file);
}
console.log(JSON.stringify({tar:manifest.tar.version,tarInputs:manifest.tar.inputs.length,helperSha256:createHash('sha256').update(helper).digest('hex'),additionalTarInventory:vulnerable, nextCompiledTarSha256:compiledTarDigest,result:'PASS'}));

// Inspect the actual staged or unpacked resources; never launch the desktop.
import assert from 'node:assert/strict';
import asar from '@electron/asar';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const root=resolve(process.argv[2] || '.desktop/resources');
const manifest=JSON.parse(await readFile(join(root,'helpers/dependencies.json'),'utf8'));
assert.equal(manifest.tar.version,'8.0.5');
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
if (process.platform === 'win32' && process.arch === 'x64') {
  const binding = 'node_modules/@img/sharp-win32-x64';
  const installed = join(root, 'server', binding);
  for (const file of ['package.json', 'index.cjs', 'LICENSE', 'README.md', 'versions.json',
    'lib/sharp-win32-x64-0.35.5.node', 'lib/libvips-42.dll', 'lib/libvips-cpp-8.18.7.dll']) {
    assert.deepEqual(await readFile(join(installed, file)), await readFile(join(binding, file)), file);
  }
}
const vulnerable=[];
async function scan(dir){
 for(const ent of await readdir(dir,{withFileTypes:true})){
  const path=join(dir,ent.name);
  if(ent.isDirectory())await scan(path);
  else if(ent.name==='package.json'){
   const pkg=JSON.parse(await readFile(path,'utf8'));
   if(['tar','glob','node-gyp','app-builder-lib'].includes(pkg.name))vulnerable.push([pkg.name,pkg.version??null,path.slice(root.length+1).replaceAll('\\','/')]);
  }
 }
}
await scan(root);
let compiledTarDigest = null;
if (process.argv.includes('--managed')) {
 // Check the installed archive in its actual host path. Include both positive
 // entries and the absence of tooling, node_modules and the raw helper.
 const archive = join(root, 'app.asar');
 const files = asar.listPackage(archive).map(path => path.replaceAll('\\','/').replace(/^\//,''))
   .filter(path => !asar.statFile(archive, path).files).sort();
 assert.deepEqual(files, [
   'LICENSE','THIRD_PARTY_NOTICES.md','desktop/main.cjs','desktop/ollama-assets.json',
   'desktop/ollama-manager.cjs','desktop/preload.cjs','desktop/safe-zip.cjs','desktop/updates.cjs',
   'package.json'
 ], 'Unexpected selection in installed application archive');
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

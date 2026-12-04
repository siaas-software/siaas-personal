// Inspect the actual staged or unpacked resources; never launch the desktop.
import assert from 'node:assert/strict';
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
const vulnerable=[];
async function scan(dir){
 for(const ent of await readdir(dir,{withFileTypes:true})){
  const path=join(dir,ent.name);
  if(ent.isDirectory())await scan(path);
  else if(ent.name==='package.json'){
   const pkg=JSON.parse(await readFile(path,'utf8'));
   if(['tar','node-gyp','app-builder-lib'].includes(pkg.name))vulnerable.push([pkg.name,pkg.version??null,path.slice(root.length+1).replaceAll('\\','/')]);
  }
 }
}
await scan(root);
assert.deepEqual(vulnerable,[['tar',null,'server/node_modules/next/dist/compiled/tar/package.json']],'Unexpected packaged tar/build tooling');
const compiledTar=await readFile(join(root,'server/node_modules/next/dist/compiled/tar/index.min.js'));
assert.deepEqual(compiledTar,await readFile('node_modules/next/dist/compiled/tar/index.min.js'));
console.log(JSON.stringify({tar:manifest.tar.version,tarInputs:manifest.tar.inputs.length,helperSha256:createHash('sha256').update(helper).digest('hex'),additionalTarInventory:vulnerable, nextCompiledTarSha256:createHash('sha256').update(compiledTar).digest('hex'),result:'PASS'}));

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { runtimeAsset } from '../scripts/lib/distribution.mjs';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
test('managed source installation stages updates, retains matching rollback, and preserves state after failed builds', {skip:process.platform!=='linux'}, () => {
 const base=mkdtempSync(join(tmpdir(),'siaas-manager-')),root=join(base,'Application space'),runtimeFolder=join(root,'runtimes',`node-v${process.versions.node}-linux-${process.arch}`);
 try {
  mkdirSync(join(runtimeFolder,'bin'),{recursive:true});
  const node=join(runtimeFolder,'bin/node'),npm=join(runtimeFolder,'npm-fixture.mjs');copyFileSync(process.execPath,node);
  writeFileSync(npm,`import {readFileSync} from 'node:fs'; const pkg=JSON.parse(readFileSync('package.json')); if(pkg.failBuild) process.exit(17); if(process.env.SIAAS_SOURCE_NODE!==process.execPath)throw Error('Wrong runtime'); if(process.env.NPM_CONFIG_PREFIX)throw Error('Global npm prefix leaked');`);
  writeFileSync(join(runtimeFolder,'runtime.json'),JSON.stringify({folder:runtimeFolder,node,npm,version:process.versions.node,binarySha256:hash(readFileSync(node))}));
  const env={...process.env,SIAAS_INSTALL_DIR:root,NPM_CONFIG_PREFIX:'/do-not-touch',NVM_DIR:join(base,'nvm')};
  delete env.NODE_OPTIONS;delete env.NODE_PATH;
  const hook=join(base,'home-hook.mjs');writeFileSync(hook,`import os from 'node:os';import {syncBuiltinESMExports} from 'node:module';os.homedir=()=>${JSON.stringify(base)};syncBuiltinESMExports();`);
  const run=(script,args)=>spawnSync(node,['--import',hook,script,...args],{env,encoding:'utf8',timeout:20000});
  const manager=resolve('scripts/source-manager.mjs');
  function install(version,failBuild=false){
   const source=join(base,'source-'+version),prepared=join(base,'prepared-'+version);mkdirSync(source);mkdirSync(prepared);
   cpSync(resolve('scripts'),join(source,'scripts'),{recursive:true});
    // This black-box manager fixture records invocations with a synthetic npm.
    // The verified-ci integration suite exercises the real pinned npm separately.
    writeFileSync(join(source, "scripts/verified-ci.mjs"), `import {pathToFileURL} from "node:url";
      const [, , npm, source] = process.argv;
      process.argv=[process.execPath,npm,"--prefix",source,"--global=false","ci","--ignore-scripts","--include=dev","--include=optional","--no-audit","--no-fund"];
      await import(pathToFileURL(npm));`);

   mkdirSync(join(source,'.desktop'));
   mkdirSync(join(source,'node_modules/electron-builder'),{recursive:true});
   writeFileSync(join(source,'node_modules/electron-builder/cli.js'),`const fs=require('node:fs');fs.mkdirSync('dist/unpacked',{recursive:true});fs.writeFileSync('dist/unpacked/siaas','#!/bin/sh\\nexit 0\\n',{mode:0o755});`);
   writeFileSync(join(source,'package.json'),JSON.stringify({version,failBuild}));writeFileSync(join(source,'runtime.json'),JSON.stringify({nodeVersion:process.versions.node}));
   const archive=join(prepared,'source.zip');assert.equal(spawnSync('zip',['-qr',archive,'.'],{cwd:source}).status,0);
   const bytes=readFileSync(archive),name=`SIAAS-Personal-${version}-source.zip`;
   const m={schemaVersion:1,version,platform:process.platform,arch:process.arch,name,size:bytes.length,sha256:hash(bytes),downloadUrl:`https://github.com/siaas-software/siaas-personal/releases/download/v${version}/${name}`,runtime:{version:process.versions.node,...runtimeAsset(process.versions.node,process.platform,process.arch),sha256:'a'.repeat(64)}};
   writeFileSync(join(prepared,'manifest.json'),JSON.stringify(m));
   return run(manager,['install','--prepared',prepared,'--manifest',join(prepared,'manifest.json')]);
  }
  let result=install('1.2.0');assert.equal(result.status,0,result.stdout+result.stderr);
  const current=()=>JSON.parse(readFileSync(join(root,'current.json'),'utf8'));
  const first=current();assert.equal(first.runtime.node,node);assert(existsSync(join(base,'.local/share/applications/siaas-personal.desktop')));
  writeFileSync(join(root,'personal.txt'),'preserve');
  result=install('1.0.0');assert.notEqual(result.status,0);assert.match(result.stderr,/automatic downgrade is refused/);assert.deepEqual(current(),first);assert.equal(readFileSync(join(root,'personal.txt'),'utf8'),'preserve');
  result=install('1.3.0');assert.equal(result.status,0,result.stdout+result.stderr);assert.equal(current().previous.folder,first.folder);
  result=run(join(root,'source-manager.mjs'),['rollback']);assert.equal(result.status,0,result.stderr);assert.equal(current().version,'1.2.0');
  result=run(join(root,'source-manager.mjs'),['rollback']);assert.equal(result.status,0,result.stderr);assert.equal(current().version,'1.3.0');
  const before=current();result=install('1.4.0',true);assert.notEqual(result.status,0);assert.deepEqual(current(),before);
  result=install('1.5.0');assert.equal(result.status,0,result.stdout+result.stderr);assert(!existsSync(join(root,'versions',first.folder)));assert.equal(current().previous.version,'1.3.0');
  assert.equal(readFileSync(join(root,'personal.txt'),'utf8'),'preserve');assert(!existsSync(join(base,'nvm')));assert(!existsSync(join(root,'.operation-lock')));
  const stableLauncher=join(base,'.local/share/applications/siaas-personal.desktop'), launcherBefore=readFileSync(stableLauncher,'utf8');
  result=install('1.6.0-rc.1');assert.equal(result.status,0,result.stdout+result.stderr);
  assert.equal(current().profile,join(root,'profile'));assert(existsSync(join(root,'launch-rc.sh')));
  assert.equal(readFileSync(stableLauncher,'utf8'),launcherBefore);
  mkdirSync(current().profile,{recursive:true});writeFileSync(join(current().profile,'retained.txt'),'private test data');
  result=install('1.6.0-rc.2');assert.equal(result.status,0,result.stdout+result.stderr);
  result=run(join(root,'source-manager.mjs'),['rollback']);assert.equal(result.status,0,result.stderr);assert.equal(current().version,'1.6.0-rc.1');
  result=run(join(root,'source-manager.mjs'),['uninstall']);assert.equal(result.status,0,result.stderr);
  assert(!existsSync(join(root,'launch-rc.sh')));assert.equal(readFileSync(stableLauncher,'utf8'),launcherBefore);
  assert.equal(readFileSync(join(root,'profile','retained.txt'),'utf8'),'private test data');
 } finally {rmSync(base,{recursive:true,force:true});}
});

test("RC7.1 rollback refuses to launch RC7 against a shared profile", () => {
  const root = mkdtempSync(join(tmpdir(), "rc71-refuse-"));
  try {
    const profile = join(root, "profile");
    mkdirSync(profile);
    writeFileSync(join(profile, "new.txt"), "newer changes");
    const current = join(root, "current.json");
    const before = JSON.stringify({
      version: "1.1.0-rc.7.1", folder: "new", profile,
      previous: { version: "1.1.0-rc.7", folder: "old", profile },
    });
    writeFileSync(current, before);
    const result = spawnSync(process.execPath, ["scripts/source-manager.mjs", "rollback"], {
      env: { ...process.env, SIAAS_INSTALL_DIR: root }, encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /separate verified pre-upgrade profile/);
    assert.equal(readFileSync(current, "utf8"), before);
    assert.equal(readFileSync(join(profile, "new.txt"), "utf8"), "newer changes");
    assert(!existsSync(join(root, ".operation-lock")));
  } finally { rmSync(root, {recursive:true, force:true}); }
});

for (const old of ["1.1.0-rc.7.1", "1.1.0-rc.7.2", "1.1.0-rc.7.2.1", "1.1.0-rc.8"]) test(`RC9 manager leaves partial ${old} roots untouched`, () => {
  const home = mkdtempSync(join(tmpdir(), "previous-isolated-"));
  const root = join(home, ".siaas-personal-" + old);
  try {
    mkdirSync(root);
    const sentinel = join(root, "launch-rc.sh");
    writeFileSync(sentinel, "preserve");
    const result = spawnSync(process.execPath, ["scripts/source-manager.mjs", "uninstall"], {
      env: { ...process.env, SIAAS_INSTALL_DIR: root }, encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /fresh, private installation/);
    assert.equal(readFileSync(sentinel, "utf8"), "preserve");
    assert(!existsSync(join(root, ".operation-lock")));
  } finally { rmSync(home, {recursive:true, force:true}); }
});

// Two independently warmed samplers observe a disposable D3D11 allocation.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createInterface} from "node:readline";
import {copyFile, mkdir, writeFile, readFile, open} from "node:fs/promises";
import {join, resolve} from "node:path";
import {randomUUID} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
const [dir,binary,observer]=process.argv.slice(2);
const profile=join(dir,"probe-profile"),job=join(profile,"media-staging-windows","1_"+randomUUID());
await mkdir(job,{recursive:true});
const stop=join(dir,"stop-fixture"), children=[];
function launch(exe,args,stderr) {
  const cmd=spawn(exe,args,{stdio:["ignore","pipe",stderr]});
  children.push(cmd);
  const closed=once(cmd,"close");
  closed.catch(()=>{});
  return {cmd,closed,lines:createInterface({input:cmd.stdout})[Symbol.asyncIterator]()};
}
async function event(child,kind,ms) {
  const abort=new AbortController();
  try {
    const item=await Promise.race([child.lines.next(),delay(ms,null,{signal:abort.signal}).then(()=>{throw Error("Timed out: "+kind)})]);
    assert(!item.done); const value=JSON.parse(item.value); assert.equal(value.event,kind);return value;
  } finally {abort.abort()}
}
const errors=await open(join(dir,"probe-errors.log"),"wx");
try {
 const args=["-NoProfile","-File",resolve(observer),"-ProfileDir",profile];
 const sources=[launch("pwsh.exe",[...args,"-Independent"],errors.fd),launch("pwsh.exe",args,errors.fd)];
 await Promise.all(sources.map(s=>event(s,"ready",30000)));
 const procs=[];
 for(const [name,mode] of [["windows-media-worker","idle"],["sd-cli","gpu"]]) {
   const exe=join(job,name+".exe");await copyFile(binary,exe);procs.push(launch(exe,[mode,stop],errors.fd));
 }
 const pids=procs.map(p=>p.cmd.pid).sort();
 const live=await Promise.all(sources.map(s=>event(s,"live",45000)));
 for(const x of live) assert.deepEqual(x.pids.sort(),pids);
 assert.equal(live[0].instance,live[1].instance);
 const action=Date.now();await writeFile(stop,"stop",{flag:"wx"});
 for(const s of sources) {
   const exits=[await event(s,"exit",10000),await event(s,"exit",10000)];
   assert.deepEqual(exits.map(e=>e.pid).sort(),pids);
   assert(exits.every(e=>Date.parse(e.utc)>=action));
   assert.equal((await s.closed)[0],0);
 }
 for(const p of procs) assert.equal((await p.closed)[0],0);
 assert((await readFile(join(dir,"gpu-samples-pdh.csv"),"utf8")).includes(live[0].instance));
 console.log("PASS independent PDH observers, scoped helper/backend, enrolled adapter and both exits");
} finally {
 for(const p of children) if(p.exitCode===null && p.signalCode===null) p.kill();
 await errors.close();
}

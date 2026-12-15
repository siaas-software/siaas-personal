import { fixtureEnv } from "./rc71-profile.mjs";
// Real standalone desktop routes and SQLite, isolated from the user's workspace.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const ollama = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(req.url === '/api/show'
    ? {capabilities:['completion'],details:{parameter_size:'1.5B'}}
    : {models:[{name:'qwen2.5:1.5b',digest:'a'.repeat(64)}]}));
});
await new Promise(resolve => ollama.listen(0,'127.0.0.1',resolve));
const directory = await mkdtemp(join(tmpdir(), 'siaas-template-api-'));
const probe = createServer();
await new Promise(r => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise(r => probe.close(r));
const origin = `http://127.0.0.1:${port}`;
const key = 'isolated-template-api-test-key-000000';
const headers = { 'Content-Type': 'application/json', origin, 'x-siaas-desktop-key': key };
let logs = '';
const server = spawn(process.execPath, [resolve('.next/standalone/server.js')], {
  env: { ...process.env, NODE_ENV: 'production', HOSTNAME: '127.0.0.1', PORT: String(port), SIAAS_RUNTIME: 'desktop',
    SIAAS_DESKTOP_DEV: '1', SIAAS_DESKTOP_KEY: key, SIAAS_DESKTOP_ORIGIN: origin, ...fixtureEnv(directory),
    VERCEL: '0', OLLAMA_BASE_URL: `http://127.0.0.1:${ollama.address().port}`, NEXT_TELEMETRY_DISABLED: '1', }, stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', d => logs += d); server.stderr.on('data', d => logs += d);
async function request(path, method = 'GET', body) {
  return fetch(origin + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function api(path, method = 'GET', body) {
  const r = await request(path, method, body); const text = await r.text();
  assert(r.ok, `${path}: ${r.status} ${text}\n${logs}`); return JSON.parse(text);
}
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await request('/')).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  const presets = await api('/api/templates');
  assert.deepEqual(presets.map(t => t.name), ['Computer Science Study', 'Production Planning', 'Personal Finance', 'Construction Cost Analysis', 'Technical Documentation', 'Materials & Procurement', 'PDF Maintenance Acceptance Review', 'Spreadsheet Purchase Order Reconciliation', 'Business Launch & Business Plan']);
  for (const kind of ["image","video"]) {
    assert.equal((await request("/api/projects","POST",{template_id:"ai-"+kind+"-studio"})).status,404);
    const bundle = {format:"siaas-project-v2", project:{name:kind==="image"?"AI Image Studio":"AI Video Studio", assistants:[], orchestration:{}}};
    assert.equal((await request("/api/templates","POST",bundle)).status,400);
  }
  const project = await api('/api/projects', 'POST', { template_id: presets[0].id });
  const workspace = await api('/api/workspace');
  assert.match(workspace.version, /^\d+\.\d+\.\d+/);
  const assistants = workspace.assistants.filter(a => a.project_id === project.id);
  assert.equal(assistants.length, 3);
  for (const assistant of assistants) {
    const docs = await api(`/api/documents?assistant=${assistant.id}`);
    assert.equal(docs.length, 1); assert.equal(docs[0].enabled, true); assert(docs[0].source_url);
  }
  const a = assistants[0];
  assert.equal((await request(`/api/assistants/${a.id}/export`)).status, 404);
  assert.equal((await request(`/api/assistants/${a.id}/export`, 'POST', {})).status, 404);
  const selected = await api(`/api/assistants/${a.id}`, 'PATCH', {...a, model_id:'ollama/qwen2.5:1.5b'});
  assert.equal(selected.model_id,'ollama/qwen2.5:1.5b');
  await api(`/api/assistants/${a.id}`, 'PATCH', {...selected, description:'Edited configuration'});
  assert.equal((await api('/api/workspace')).assistants.find(item=>item.id===a.id).model_id,'ollama/qwen2.5:1.5b');
  const doc = (await api(`/api/documents?assistant=${a.id}`))[0];
  await api('/api/local/knowledge/web', 'POST', { action: 'toggle', assistant_id: a.id, document_id: doc.id, enabled: false });
  assert.equal((await api(`/api/documents?assistant=${a.id}`))[0].enabled, false);
  assert.equal((await request('/api/local/knowledge/web', 'POST', { action: 'toggle', assistant_id: assistants[1].id, document_id: doc.id, enabled: true })).status, 400);
  await api('/api/documents', 'POST', { assistant_id: a.id, kind: 'text', title: 'Private notes', text: 'SECRET_LOCAL_TEXT_123' });
  const projectConfigured = await api(`/api/projects/${project.id}`, 'PATCH', {
    name: project.name,
    orchestration: {
      enabled: true, instructions: 'Coordinate test tutors', share_results: true,
      assistant_ids: [assistants[2].id, assistants[0].id], max_steps: 2,
    },
  });
  assert.equal(projectConfigured.orchestration.enabled, true);
  const exported = await api(`/api/project/export?project=${project.id}`);
  assert.equal(exported.format, 'siaas-project-v2');
  assert.equal(exported.project.orchestration.enabled, true);
  // Workspace lists newest first, portable export lists oldest first.
  // Verify participant identity, not coincidental equal-millisecond ordering.
  const selectedNames = [assistants[2].name, assistants[0].name];
  assert.deepEqual(exported.project.orchestration.assistant_indices.map(i => exported.project.assistants[i].name), selectedNames);
  assert(!JSON.stringify(exported.project.orchestration).includes(assistants[0].id));
  assert(exported.project.assistants.every(a => a.sources.length === 1 && a.model === null && !('color' in a)));
  assert(!JSON.stringify(exported).includes('SECRET_LOCAL_TEXT_123'));
  assert(!JSON.stringify(exported).includes('listing'));
  assert.equal((await api(`/api/documents?assistant=${a.id}`)).length, 2);
  const saved = await api(`/api/projects/${project.id}/template`, 'POST', { name: 'Saved portable' });
  assert(saved.assistants.every(a => a.sources.length === 1));
  const catalogDownload = await api(`/api/templates/${saved.id}`);
  assert.deepEqual(catalogDownload.project.assistants, exported.project.assistants);
  const empty = await api('/api/projects', 'POST', { name: 'Empty' });
  const imported = await api(`/api/project/import?project=${empty.id}`, 'POST', exported);
  assert.equal(imported.sources, 3);
  assert.equal((await request(`/api/project/import?project=${empty.id}`, 'POST', exported)).status, 409);
  const fresh = (await api('/api/workspace')).assistants.filter(a => a.project_id === empty.id);
  assert.equal(fresh.length, 3);
  const importedConfig = (await api("/api/workspace")).projects.find(p => p.id === empty.id).orchestration;
  assert.deepEqual(importedConfig.assistant_ids.map(id => fresh.find(a => a.id === id)?.name), selectedNames);
  assert(importedConfig.assistant_ids.every(id => !assistants.some(a => a.id === id)));
  assert.equal(importedConfig.enabled, true);
  assert.equal(importedConfig.share_results, true);
  for (const assistant of fresh) assert.equal((await api(`/api/documents?assistant=${assistant.id}`))[0].enabled, true);
  const legacy = await api('/api/templates', 'POST', { format: 'siaas-project-v1', listing: { title: 'Old' }, project: { name: 'Legacy', assistants: [{ name: 'Old assistant', model: 'old', color: '#123456' }] } });
  const old = await api('/api/projects', 'POST', { template_id: legacy.id });
  const oldAssistant = (await api('/api/workspace')).assistants.find(a => a.project_id === old.id);
  assert.equal(oldAssistant.model_id, null);
  assert.equal((await api(`/api/documents?assistant=${oldAssistant.id}`)).length, 0);
  for (const preset of presets) {
    const bundle = await api(`/api/templates/${encodeURIComponent(preset.id)}`);
    const importedTemplate = await api('/api/templates', 'POST', {
      ...bundle, project: { ...bundle.project, color: '#123456' },
    });
    assert.equal(importedTemplate.palette, preset.palette);
    assert.equal(importedTemplate.color, preset.color);
    const created = await api('/api/projects', 'POST', { template_id: importedTemplate.id });
    assert.equal(created.color, preset.color);
    assert.equal(created.palette, undefined);
    const updated = await api(`/api/projects/${created.id}`, 'PATCH', { name: created.name, color: '#123456' });
    assert.equal(updated.color, '#123456');
    const customExport = await api(`/api/project/export?project=${created.id}`);
    assert.equal(customExport.project.color, '#123456');
    assert.equal(customExport.project.palette, undefined);
  }
  assert.equal((await request('/api/templates', 'POST', {
    format: 'siaas-project-v1', project: { name: 'Bad key', palette: 'unknown', assistants: [] },
  })).status, 400);
  if (process.env.SIAAS_TEST_RC7_TEMPLATES) {
    for (const [slug, count] of [['business-launch-plan',5]]) {
      const bundle=JSON.parse(await readFile(join(process.env.SIAAS_TEST_RC7_TEMPLATES,'templates',slug+'.json'),'utf8'));
      const destination=await api('/api/projects','POST',{name:slug});
      await api('/api/project/import?project='+destination.id,'POST',bundle);
      const portable=await api('/api/project/export?project='+destination.id);
      assert.equal(portable.project.assistants.length,count);
      assert.deepEqual(portable.project.assistants,bundle.project.assistants);
      assert.deepEqual(portable.project.orchestration,bundle.project.orchestration);
      assert.equal(portable.project.orchestration.enabled,false);
      assert.equal(portable.project.orchestration.share_results,false);
      assert.equal(portable.project.requested_tools,undefined);
      assert.deepEqual((await api('/api/projects/'+destination.id+'/mcp')).servers,[]);
      const assistants=(await api('/api/workspace')).assistants.filter(a=>a.project_id===destination.id);
      for(const assistant of assistants){
        assert.equal(assistant.model_id,null);
      }
      if(slug==='business-launch-plan'){
        const analyst=assistants.find(a=>a.name==='Financial Scenario Analyst');
        assert(analyst);
        const title='financial-scenarios.csv';
        const bytes=await readFile(join(process.env.SIAAS_TEST_RC7_TEMPLATES,'examples','business-launch-plan',title));
        const doc=await api('/api/documents','POST',{assistant_id:analyst.id,title,kind:'csv',byte_size:bytes.length});
        assert((await fetch(origin+'/api/local/files/'+doc.id,{method:'PUT',headers,body:bytes})).ok);
        await api('/api/documents/'+doc.id+'/process','POST');
        const [dataset]=(await api('/api/local/structured?assistant='+analyst.id)).datasets;
        await api('/api/local/structured','POST',{assistantId:analyst.id,action:'mapping',id:dataset.id,value:{...dataset.mapping,confirmed:true}});
        const derived=(as,operator,left,right)=>({op:'derive',as,operator,left:{column:left},right:{column:right}});
        const value={stages:[{id:'forecast',datasetId:dataset.id,steps:[
          derived('revenue','multiply','c3','c4'),derived('variable','multiply','c3','c5'),
          derived('margin','subtract','revenue','variable'),derived('operating','subtract','margin','c6'),
          derived('net','subtract','operating','c7'),
          {op:'group',by:['c2'],aggregates:[{as:'net_eur',fn:'sum',column:'net'},{as:'sales_eur',fn:'sum',column:'revenue'}]}
        ]}],output:'forecast'};
        const result=await api('/api/local/structured','POST',{assistantId:analyst.id,action:'query',value});
        assert.deepEqual(result.rows.map(r=>[r.c2,r.sales_eur,r.net_eur]).sort(),[['base','4500','-300'],['stress','2875','-1275']]);
        assert(result.evidence.length);
        const peer=assistants.find(a=>a.id!==analyst.id);
        assert.equal((await api('/api/local/structured?assistant='+peer.id)).datasets.length,0);
        console.log('PASS Business Launch fixture via desktop financial analyst: base EUR -300, stress EUR -1275 with source evidence.');
      }
      console.log('PASS official draft template import/export, assistant isolation and inactive capabilities: '+slug);
    }
  }
  console.log('PASS: actual desktop APIs, version metadata, assistant/model persistence, removed export endpoint, 9 presets, source ownership/toggles, portable exports, saved templates, import and legacy compatibility with simulated Ollama discovery.');
} finally {
  server.kill('SIGKILL'); await new Promise(r => server.once('exit', r));
  await new Promise(resolve => ollama.close(resolve));
  await rm(directory, { recursive: true, force: true });
}

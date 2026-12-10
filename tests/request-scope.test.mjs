import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { RequestScope } from './request-scope.mjs';

test('cleanup settles a pending streamed request before stopping its HTTP server', async () => {
  const scope = new RequestScope();
  const server = createServer((_, response) => { response.writeHead(200); response.write('pending'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let received;
  const ready = new Promise(resolve => { received = resolve; });
  const request = scope.track(async () => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}`, {signal:scope.signal});
    received();
    try { await response.text(); } catch (error) {
      if (scope.signal.aborted && error.name === 'AbortError') throw scope.signal.reason;
      throw error;
    }
  });
  try {
    await ready;
    const primary = new Error('geometry assertion');
    let observed;
    try { throw primary; } catch (error) { observed = error; } finally {
      assert.deepEqual(await scope.close(), []);
    }
    assert.equal(observed, primary);
    await assert.rejects(request, error => error === scope.reason);
    assert.equal(scope.pending.size, 0);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('unexpected connection resets remain failures, even before the caller awaits', async () => {
  const scope = new RequestScope();
  const reset = Object.assign(new Error('unexpected reset'), {code:'ECONNRESET'});
  const request = scope.track(() => { throw reset; });
  await delay(0);
  assert.deepEqual(await scope.close(), [reset]);
  await assert.rejects(request, error => error === reset);
});

test('cleanup also cancels fixture polling and retry waits', async () => {
  const scope = new RequestScope();
  scope.track(() => delay(60000, undefined, {signal:scope.signal}));
  await delay(0);
  assert.deepEqual(await scope.close(), []);
  assert.equal(scope.pending.size, 0);
});

test('legacy shutdown can mask a primary assertion with an unobserved streamed-body rejection', async () => {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import {createServer} from 'node:http';
    import {setTimeout as delay} from 'node:timers/promises';
    const server=createServer((_,res)=>{res.writeHead(200);res.write('pending');});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const response=await fetch('http://127.0.0.1:'+server.address().port);
    const directTrial=response.text();
    try { throw new Error('PRIMARY_GEOMETRY_SENTINEL'); }
    finally { server.closeAllConnections(); await delay(50); }
  `], {stdio:['ignore','ignore','pipe']});
  let stderr=''; child.stderr.on('data', data => {stderr+=data;});
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
  assert.notEqual(code,0);
  assert.match(stderr,/terminated|UND_ERR_SOCKET|ECONNRESET/);
  assert.doesNotMatch(stderr,/Error: PRIMARY_GEOMETRY_SENTINEL/);
});

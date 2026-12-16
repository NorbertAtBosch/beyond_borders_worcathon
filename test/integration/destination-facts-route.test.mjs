import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../../server/app.mjs';
import { createFakeRuntime } from '../../server/agent/fakeRuntime.mjs';
import { AgentError } from '../../server/agent/runtime.mjs';

let gmode = 'ok';
const grounding = {
  async lookup() {
    if (gmode === 'throw') throw new Error('wiki down');
    if (gmode === 'null') return null;
    return { text: 'Lisbon history', title: 'Lisbon', url: 'https://en.wikipedia.org/wiki/Lisbon' };
  },
};
let calls = 0;
let release;
const gate = new Promise((r) => { release = r; });
const runtime = createFakeRuntime(undefined, {
  facts: async (input) => {
    calls++;
    if (input.destination.startsWith('Gate')) await gate;
    if (input.destination === 'Boom') throw new AgentError('agent_timeout', 'slow', { detail: 'http://u:p@proxy' });
    if (input.destination === 'Plain') throw new Error('oops');
    return { facts: ['a', 'b', 'c'] };
  },
});

let server;
let base;
before(async () => {
  server = await startServer(0, { factsRuntime: runtime, factsGrounding: grounding });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { release(); return new Promise((r) => server.close(r)); });

const post = (body, headers = {}) => fetch(`${base}/api/destination-facts`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});

test('200 returns facts and source from grounding', async () => {
  gmode = 'ok';
  const res = await post({ destination: 'Lisbon' });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.deepEqual(j.facts, ['a', 'b', 'c']);
  assert.equal(j.aiWritten, true);
  assert.equal(j.destination, 'Lisbon');
  assert.deepEqual(j.source, { title: 'Lisbon', url: 'https://en.wikipedia.org/wiki/Lisbon' });
});

test('source is null when grounding returns null or throws', async () => {
  for (const m of ['null', 'throw']) {
    gmode = m;
    const res = await post({ destination: 'Porto' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).source, null);
  }
});

test('400 for bad requests', async () => {
  for (const b of [{}, { destination: 'x'.repeat(101) }, { destination: 'Rome', startDate: '2026-13-45' }]) {
    const res = await post(b);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'bad_request');
  }
});

test('405 for GET', async () => {
  const res = await fetch(`${base}/api/destination-facts`);
  assert.equal(res.status, 405);
  assert.equal((await res.json()).error, 'method_not_allowed');
});

test('403 for cross-origin POST', async () => {
  const res = await post({ destination: 'Rome' }, { origin: 'http://evil.test' });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'forbidden_origin');
});

test('502 with AgentError code and no detail leaked', async () => {
  const res = await post({ destination: 'Boom' });
  assert.equal(res.status, 502);
  const text = await res.text();
  const j = JSON.parse(text);
  assert.equal(j.error, 'agent_timeout');
  assert.equal(j.message, 'Facts could not be written right now.');
  assert.ok(!text.includes('proxy'));
  const r2 = await post({ destination: 'Plain' });
  assert.equal(r2.status, 502);
  assert.equal((await r2.json()).error, 'facts_failed');
});

test('same destination shares one call; third distinct destination is busy', async () => {
  gmode = 'ok';
  const before = calls;
  const a1 = post({ destination: 'GateA' });
  const a2 = post({ destination: 'gatea' });
  const b = post({ destination: 'GateB' });
  await new Promise((r) => setTimeout(r, 200));
  const c = await post({ destination: 'GateC' });
  assert.equal(c.status, 503);
  assert.equal((await c.json()).error, 'busy');
  release();
  const rs = await Promise.all([a1, a2, b]);
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
  assert.equal(calls - before, 2);
});

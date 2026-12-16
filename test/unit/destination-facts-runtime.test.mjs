import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClaudeRuntime, AgentError } from '../../server/agent/runtime.mjs';
import { createFakeRuntime, FAKE_FACTS } from '../../server/agent/fakeRuntime.mjs';

const stub = `${process.execPath} ${new URL('../fixtures/fake-claude.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')}`;

function runtime(mode, extra = {}) {
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'fcf-'));
  const files = { count: join(dir, 'count'), stdin: join(dir, 'stdin'), args: join(dir, 'args') };
  Object.assign(process.env, { FAKE_CLAUDE_MODE: mode, FAKE_CLAUDE_COUNT: files.count, FAKE_CLAUDE_STDIN: files.stdin, FAKE_CLAUDE_ARGS: files.args });
  return { rt: createClaudeRuntime({ command: stub, timeoutMs: 10000, ...extra }), files };
}

async function quiet(fn) {
  const origErr = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = origErr; }
}

test('claude runtime facts() returns validated facts', async () => {
  const { rt, files } = runtime('facts');
  const r = await rt.facts({ destination: 'Lisbon' });
  assert.equal(r.facts.length, 3);
  assert.match(readFileSync(files.stdin, 'utf8'), /Lisbon/);
});

test('facts() throws agent_invalid_output after two bad replies', async () => {
  const { rt, files } = runtime('facts_bad');
  await quiet(() => assert.rejects(rt.facts({ destination: 'Lisbon' }), { code: 'agent_invalid_output' }));
  assert.equal(readFileSync(files.count, 'utf8'), '2');
});

test('facts() times out with agent_timeout', async () => {
  const { rt } = runtime('hang', { factsTimeoutMs: 300 });
  await assert.rejects(rt.facts({ destination: 'Lisbon' }), { code: 'agent_timeout' });
});

test('turn() still ignores objects without kind', async () => {
  const { rt } = runtime('facts');
  await quiet(() => assert.rejects(rt.turn([{ role: 'user', text: 'x' }]), { code: 'agent_invalid_output' }));
});

test('fake runtime facts: default list mentions destination, __force_error__ throws, custom fn used', async () => {
  const f = createFakeRuntime();
  const r = await f.facts({ destination: 'Lisbon' });
  assert.deepEqual(r.facts, FAKE_FACTS('Lisbon'));
  assert.ok(r.facts.every((x) => x.includes('Lisbon')));
  await assert.rejects(f.facts({ destination: 'x __force_error__' }), (e) => e instanceof AgentError && e.code === 'agent_failed');
  const custom = createFakeRuntime(undefined, { facts: (i) => ({ facts: [i.destination] }) });
  assert.deepEqual(await custom.facts({ destination: 'Rome' }), { facts: ['Rome'] });
});

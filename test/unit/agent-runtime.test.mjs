import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClaudeRuntime, resolveSpawn, AgentError } from '../../server/agent/runtime.mjs';
import { createFakeRuntime } from '../../server/agent/fakeRuntime.mjs';
import { createAgentRoutes } from '../../server/routes/agent.mjs';

const stub = `${process.execPath} ${new URL('../fixtures/fake-claude.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')}`;
const conv = [{ role: 'user', text: 'Lisbon in March' }];

function runtime(mode, extra = {}, timeoutMs = 10000) {
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'fc-'));
  const files = { count: join(dir, 'count'), stdin: join(dir, 'stdin'), args: join(dir, 'args') };
  Object.assign(process.env, { FAKE_CLAUDE_MODE: mode, FAKE_CLAUDE_COUNT: files.count, FAKE_CLAUDE_STDIN: files.stdin, FAKE_CLAUDE_ARGS: files.args });
  return { rt: createClaudeRuntime({ command: stub, timeoutMs, ...extra }), files };
}

test('good JSON, prompt on stdin, tools disabled', async () => {
  const { rt, files } = runtime('good');
  const t = await rt.turn(conv);
  assert.equal(t.kind, 'ready');
  assert.match(readFileSync(files.stdin, 'utf8'), /Lisbon in March/);
  const args = JSON.parse(readFileSync(files.args, 'utf8'));
  assert.ok(args.includes('-p') && args.includes('--tools'));
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(!args.some((a) => a.includes('Lisbon')));
});

test('help without --tools falls back to --disallowedTools and omits unknown flags', async () => {
  process.env.FAKE_CLAUDE_HELP = 'Usage: claude [options]';
  try {
    const { rt, files } = runtime('good', { command: `${stub} --legacy` });
    assert.equal((await rt.turn(conv)).kind, 'ready');
    const args = JSON.parse(readFileSync(files.args, 'utf8'));
    assert.ok(!args.includes('--tools') && !args.includes('--strict-mcp-config'));
    assert.match(args[args.indexOf('--disallowedTools') + 1], /Bash/);
  } finally {
    delete process.env.FAKE_CLAUDE_HELP;
  }
});

test('win32: a .cmd shim is run through cmd.exe and stdin still reaches the CLI', { skip: process.platform !== 'win32' }, async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'fc-cmd-'));
  const shim = join(dir, 'claude.cmd');
  const script = fileURLToPath(new URL('../fixtures/fake-claude.mjs', import.meta.url));
  writeFileSync(shim, `@"${process.execPath}" "${script}" %*\r\n`);
  const { rt, files } = runtime('good', { command: shim });
  assert.equal((await rt.turn(conv)).kind, 'ready');
  assert.match(readFileSync(files.stdin, 'utf8'), /Lisbon in March/);
});

test('resolveSpawn: non-shim commands are passed through', () => {
  assert.deepEqual(resolveSpawn(process.execPath, ['a']), { file: process.execPath, args: ['a'], options: {} });
});

test('prose around JSON is tolerated', async () => {
  const { rt } = runtime('prose');
  assert.equal((await rt.turn(conv)).kind, 'ready');
});

test('invalid then valid retries once with the error appended', async () => {
  const { rt, files } = runtime('retry');
  assert.equal((await rt.turn(conv)).kind, 'ready');
  assert.equal(readFileSync(files.count, 'utf8'), '2');
  assert.match(readFileSync(files.stdin, 'utf8'), /previous reply was rejected/);
});

test('invalid twice -> agent_invalid_output', async () => {
  const { rt } = runtime('invalid');
  await assert.rejects(rt.turn(conv), { code: 'agent_invalid_output' });
});

test('non-zero exit -> agent_failed', async () => {
  const { rt } = runtime('fail');
  const origErr = console.error;
  console.error = () => {};
  try { await assert.rejects(rt.turn(conv), { code: 'agent_failed' }); } finally { console.error = origErr; }
});

test('hang -> agent_timeout', async () => {
  const { rt } = runtime('hang', {}, 300);
  await assert.rejects(rt.turn(conv), { code: 'agent_timeout' });
});

test('missing command -> claude_missing', async () => {
  const rt = createClaudeRuntime({ command: 'definitely-not-a-real-cmd-xyz', timeoutMs: 5000 });
  await assert.rejects(rt.turn(conv), { code: 'claude_missing' });
});

test('fake runtime: default script and __force_error__', async () => {
  const f = createFakeRuntime();
  assert.equal((await f.turn(conv)).kind, 'clarify');
  assert.equal((await f.turn(conv)).kind, 'clarify');
  assert.equal((await f.turn([...conv, { role: 'agent', text: 'q' }, { role: 'user', text: 'a' }])).kind, 'ready');
  const once = [{ role: 'user', text: '__force_error_once__' }];
  await assert.rejects(f.turn(once), { code: 'agent_failed' });
  assert.equal((await f.turn(once)).kind, 'clarify');
  await assert.rejects(f.turn([{ role: 'user', text: 'x __force_error__' }]), (e) => e instanceof AgentError && e.code === 'agent_failed');
});

function fakeRes() {
  return { status: 0, body: null, headersSent: false, writeHead(s) { this.status = s; }, end(d) { this.body = JSON.parse(d); } };
}
function fakeReq(body) {
  const { Readable } = globalThis.__r ??= { Readable: null };
  return { method: 'POST', on(ev, cb) { if (ev === 'data') setImmediate(() => cb(Buffer.from(JSON.stringify(body)))); if (ev === 'end') setTimeout(cb, 5); return this; } };
}

test('route: validation and error mapping', async () => {
  const handler = createAgentRoutes({ agentRuntime: { turn: async () => { throw new AgentError('claude_missing'); } } });
  const url = new URL('http://x/api/agent/turn');
  let res = fakeRes();
  assert.equal(await handler(fakeReq({ conversation: [] }), res, url), true);
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'conversation must be a non-empty list of messages');
  res = fakeRes();
  await handler(fakeReq({ conversation: conv }), res, url);
  assert.equal(res.status, 502);
  assert.equal(res.body.error, 'claude_missing');
  assert.match(res.body.message, /Claude CLI was not found/);
  assert.equal(await handler({ method: 'GET' }, fakeRes(), new URL('http://x/other')), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClaudeRuntime, resolveSpawn, AgentError, classifyCliFailure, extractJsonCandidates } from '../../server/agent/runtime.mjs';
import { createFakeRuntime } from '../../server/agent/fakeRuntime.mjs';
import { resolveProxyConfig } from '../../server/net/proxy.mjs';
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

async function quiet(fn) {
  const origErr = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = origErr; }
}

test('invalid twice -> agent_invalid_output with detail of the last reply and errors', async () => {
  const { rt } = runtime('invalid');
  await quiet(() => assert.rejects(rt.turn(conv), (e) =>
    e.code === 'agent_invalid_output' && /nope/.test(e.detail) && /errors:/.test(e.detail)));
});

test('proxy refusal -> agent_failed reason network, detail carries the CLI result', async () => {
  const { rt } = runtime('proxy');
  await assert.rejects(rt.turn(conv), (e) =>
    e.code === 'agent_failed' && e.reason === 'network' && /ERR_PROXY_TUNNEL/.test(e.detail));
});

test('not signed in -> reason not_signed_in', async () => {
  const { rt } = runtime('nologin');
  await assert.rejects(rt.turn(conv), { code: 'agent_failed', reason: 'not_signed_in' });
});

test('unknown model -> reason model_unavailable', async () => {
  const { rt } = runtime('badmodel');
  await assert.rejects(rt.turn(conv), { code: 'agent_failed', reason: 'model_unavailable' });
});

test('unsupported flag -> reason cli_incompatible, detail includes stderr', async () => {
  const { rt } = runtime('badflag');
  await assert.rejects(rt.turn(conv), (e) =>
    e.reason === 'cli_incompatible' && /unknown option/.test(e.detail));
});

test('is_error at exit 0 -> agent_failed reason rate_limited', async () => {
  const { rt } = runtime('busy0');
  await assert.rejects(rt.turn(conv), { code: 'agent_failed', reason: 'rate_limited' });
});

test('classifyCliFailure: table', () => {
  const env = (o) => JSON.stringify({ is_error: true, ...o });
  const cases = [
    [{ stdout: env({ api_error: 'no_credential', result: 'x' }) }, 'not_signed_in'],
    [{ stdout: env({ api_error_status: 401, result: 'x' }) }, 'not_signed_in'],
    [{ stdout: env({ api_error: 'connection_failed', result: 'x' }) }, 'network'],
    [{ stdout: env({ result: 'getaddrinfo ENOTFOUND api' }) }, 'network'],
    [{ stdout: env({ api_error_status: 404, result: 'x' }) }, 'model_unavailable'],
    [{ stdout: env({ result: 'x' }), stderr: '[claude-code:unrecognized_model]' }, 'model_unavailable'],
    [{ stdout: env({ api_error_status: 429, result: 'x' }) }, 'rate_limited'],
    [{ stdout: env({ result: 'Overloaded, usage limit' }) }, 'rate_limited'],
    [{ stdout: '', stderr: "error: unknown option '--x'" }, 'cli_incompatible'],
    [{ stdout: 'not json', stderr: '' }, 'cli_error'],
    [{ stdout: '', stderr: '' }, 'cli_error'],
    [{ stdout: env({ api_error: 'connection_failed', result: 'API Error: Proxy authentication required (407)' }) }, 'network'],
    [{ stdout: env({ api_error: 'connection_failed', result: 'blocked, sign in at https://proxy.corp/login' }) }, 'network'],
    [{ stdout: env({ result: 'Proxy authentication required' }) }, 'network'],
    // a JSON-looking turn inside a failure envelope still classifies as a failure
    [{ stdout: env({ api_error: 'connection_failed', result: '{"kind":"ready"}' }) }, 'network'],
  ];
  for (const [input, reason] of cases) {
    assert.equal(classifyCliFailure({ exitCode: 1, stderr: '', ...input }).reason, reason, JSON.stringify(input));
  }
  const big = classifyCliFailure({ exitCode: 1, stdout: 'z'.repeat(5000), stderr: '' });
  assert.ok(big.detail.length < 700);
  assert.match(big.detail, /exit=1/);
});

test('prose with stray braces before the JSON is tolerated', async () => {
  const { rt, files } = runtime('braces');
  assert.equal((await rt.turn(conv)).kind, 'ready');
  assert.equal(readFileSync(files.count, 'utf8'), '1');
});

test('fenced JSON is tolerated', async () => {
  const { rt, files } = runtime('fenced');
  assert.equal((await rt.turn(conv)).kind, 'ready');
  assert.equal(readFileSync(files.count, 'utf8'), '1');
});

test('extractJsonCandidates: fenced first, then balanced blocks, in order', () => {
  const text = 'a {x} b\n```json\n{"kind":"f"}\n```\nthen {"kind":"g","n":{"m":1}} end';
  assert.deepEqual(extractJsonCandidates(text), ['{"kind":"f"}', '{x}', '{"kind":"g","n":{"m":1}}']);
  assert.deepEqual(extractJsonCandidates('none'), []);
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

async function callRoute(err) {
  const handler = createAgentRoutes({ agentRuntime: { turn: async () => { throw err; } } });
  const res = fakeRes();
  await quiet(() => handler(fakeReq({ conversation: conv }), res, new URL('http://x/api/agent/turn')));
  return res;
}

test('route: reason-specific messages, detail never leaked', async () => {
  for (const reason of ['not_signed_in', 'network', 'model_unavailable', 'rate_limited', 'cli_incompatible', 'spawn_failed']) {
    const res = await callRoute(new AgentError('agent_failed', 'x', { reason, detail: 'SECRET-proxy-user:pw' }));
    assert.equal(res.status, 502);
    assert.equal(res.body.error, 'agent_failed');
    assert.equal(res.body.reason, reason);
    assert.ok(res.body.message.length > 20);
    assert.ok(!/try again or rephrase/i.test(res.body.message), reason);
    assert.ok(!JSON.stringify(res.body).includes('SECRET'));
  }
  const res = await callRoute(new AgentError('agent_failed', 'x', { reason: 'network', detail: 'SECRET' }));
  assert.match(res.body.message, /proxy/i);
});

test('route: agent_invalid_output and reason-less agent_failed messages', async () => {
  let res = await callRoute(new AgentError('agent_invalid_output', 'bad'));
  assert.match(res.body.message, /could not be understood/);
  res = await callRoute(new AgentError('agent_failed', 'forced error'));
  assert.equal(res.body.message, 'The agent could not process this request. Try again or rephrase.');
  assert.ok(!('reason' in res.body));
  res = await callRoute(new AgentError('agent_failed', 'x', { reason: 'cli_error', detail: 'd' }));
  assert.match(res.body.message, /try again or rephrase/i);
});

test('route: logs one [agent] turn failed line with code, reason and detail', async () => {
  const lines = [];
  const origErr = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try {
    const handler = createAgentRoutes({ agentRuntime: { turn: async () => { throw new AgentError('agent_failed', 'x', { reason: 'network', detail: 'exit=1 api_error=connection_failed' }); } } });
    await handler(fakeReq({ conversation: conv }), fakeRes(), new URL('http://x/api/agent/turn'));
  } finally { console.error = origErr; }
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[agent\] turn failed: code=agent_failed reason=network exit=1 api_error=connection_failed/);
});

const PROXY_SENTINELS = { HTTPS_PROXY: 'http://corp.invalid:8080', https_proxy: 'http://corp.invalid:8080' };
async function withSentinels(fn) {
  const saved = {};
  for (const k of [...Object.keys(PROXY_SENTINELS), 'FAKE_CLAUDE_ENV']) saved[k] = process.env[k];
  Object.assign(process.env, PROXY_SENTINELS);
  try { await fn(); } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}
const envDump = (dir) => join(dir, 'env');

test('APP_PROXY_URL overrides inherited proxy env in the CLI child', async () => {
  await withSentinels(async () => {
    process.env.FAKE_CLAUDE_ENV = envDump(mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'fc-env-')));
    const { rt } = runtime('good', { command: `${stub} --proxy-help-probe`, proxy: resolveProxyConfig({ APP_PROXY_URL: 'localhost:3128' }) });
    assert.equal((await rt.turn(conv)).kind, 'ready');
    for (const file of [process.env.FAKE_CLAUDE_ENV, process.env.FAKE_CLAUDE_ENV + '.help']) {
      const d = JSON.parse(readFileSync(file, 'utf8'));
      for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy']) assert.equal(d[k], 'http://localhost:3128', k);
      assert.equal(d.NO_PROXY, 'localhost,127.0.0.1');
      assert.equal(d.no_proxy, 'localhost,127.0.0.1');
      const six = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy'];
      assert.deepEqual(d.keys.filter((k) => !six.includes(k)), [], 'no stray case variant in the child env');
    }
  });
});

for (const [name, value] of [['unset', undefined], ['invalid', 'socks5://x:1']]) {
  test(`${name} APP_PROXY_URL ${name === 'unset' ? 'leaves the inherited proxy env untouched' : 'falls back to inherited env'}`, async () => {
    await withSentinels(async () => {
      process.env.FAKE_CLAUDE_ENV = envDump(mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'fc-env-')));
      const { rt } = runtime('good', { proxy: resolveProxyConfig(value === undefined ? {} : { APP_PROXY_URL: value }) });
      assert.equal((await rt.turn(conv)).kind, 'ready');
      const d = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_ENV, 'utf8'));
      assert.equal(d.HTTPS_PROXY ?? d.https_proxy, 'http://corp.invalid:8080');
    });
  });
}

test('route log redacts proxy credentials', async () => {
  const lines = [];
  const origErr = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  let res;
  try {
    const detail = 'exit=1 api_error=connection_failed stderr="proxy http://alice:s3cret@proxy.corp:8080 refused"';
    const handler = createAgentRoutes({ agentRuntime: { turn: async () => { throw new AgentError('agent_failed', 'x', { reason: 'network', detail }); } } });
    res = fakeRes();
    await handler(fakeReq({ conversation: conv }), res, new URL('http://x/api/agent/turn'));
  } finally { console.error = origErr; }
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[agent\] turn failed: code=agent_failed reason=network/);
  assert.ok(lines[0].includes('http://***@proxy.corp:8080'));
  assert.ok(!/s3cret|alice/.test(lines[0]));
  assert.ok(!/s3cret|alice/.test(JSON.stringify(res.body)));
});

test('prompt on stdin carries the injected date and the defaults', async () => {
  const { rt, files } = runtime('good', { clock: () => new Date(2026, 11, 16, 9) });
  await rt.turn(conv);
  const s = readFileSync(files.stdin, 'utf8');
  assert.ok(s.includes('Today is 2026-12-16 (Wednesday).'));
  assert.match(s, /adults 1, children 0/);
  assert.ok(s.includes('{"amount":1000,"currency":"EUR"}'));
});

test('ready reply missing travellers/budget is normalised, not retried', async () => {
  const { rt, files } = runtime('partial');
  const t = await rt.turn(conv);
  assert.deepEqual(t.request.travellers, { adults: 1, children: 0 });
  assert.deepEqual(t.request.budget, { amount: 1000, currency: 'EUR' });
  assert.equal(readFileSync(files.count, 'utf8'), '1');
  assert.ok(t.summary.startsWith('Vienna trip'));
  assert.match(t.summary, /1000 EUR/);
});

test("good reply keeps the model's travellers and gains the default budget", async () => {
  const { rt } = runtime('good');
  const t = await rt.turn(conv);
  assert.equal(t.request.travellers.adults, 2);
  assert.deepEqual(t.request.budget, { amount: 1000, currency: 'EUR' });
});

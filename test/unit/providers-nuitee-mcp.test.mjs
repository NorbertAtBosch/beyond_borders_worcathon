import test from 'node:test';
import assert from 'node:assert/strict';
import { createNuiteeClient, ALLOWED_TOOLS, FORBIDDEN_TOOL_PATTERN, NuiteeError } from '../../server/search/real/nuiteeMcp.mjs';
import { startFakeMcp, RECORDED_TOOLS } from '../helpers/fakeMcpServer.mjs';
import { startForwardProxy } from '../helpers/forwardProxy.mjs';

const KEY = 'test-key-NOT-REAL-123';
const echo = { post_hotels_rates: (a) => ({ echo: a }) };

async function withFake(opts, fn) {
  const fake = await startFakeMcp(opts);
  try { return await fn(fake); } finally { await fake.close(); }
}
const client = (fake, extra = {}) => createNuiteeClient({ apiKey: KEY, endpoint: fake.url, env: {}, ...extra });
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof NuiteeError && e.code === code);

test('sends the key in a header, never in the URL', () => withFake({ tools: echo }, async (fake) => {
  const out = await client(fake).callTool('post_hotels_rates', { a: 1 });
  assert.deepEqual(out, { echo: { a: 1 } });
  for (const c of fake.calls) {
    assert.equal(c.headers['x-api-key'], KEY);
    assert.ok(!c.url.includes('?') && !c.url.includes(KEY));
    assert.match(c.headers.accept, /text\/event-stream/);
  }
}));

test('parses JSON responses and multi-line data events', async () => {
  await withFake({ tools: echo, mode: 'json' }, async (fake) => {
    assert.deepEqual(await client(fake).callTool('post_hotels_rates', {}), { echo: {} });
  });
  const raw = `event: message\ndata: {"jsonrpc":"2.0","id":2,\ndata: "result":{"structuredContent":{"ok":true}}}\n\n`;
  await withFake({ tools: { get_data_places: () => ({ raw }) } }, async (fake) => {
    assert.deepEqual(await client(fake).callTool('get_data_places', {}), { ok: true });
  });
});

test('initialize runs once for two calls', () => withFake({ tools: echo }, async (fake) => {
  const c = client(fake);
  await c.callTool('post_hotels_rates', {});
  await c.callTool('post_hotels_rates', {});
  assert.equal(fake.calls.filter((x) => x.method === 'initialize').length, 1);
  assert.equal(fake.calls.filter((x) => x.method === 'notifications/initialized').length, 1);
}));

test('HTTP status mapping, redirects are not followed', async () => {
  for (const [httpStatus, code] of [[401, 'unauthorized'], [403, 'unauthorized'], [429, 'rate_limited'], [500, 'upstream_unavailable']]) {
    await withFake({ tools: { post_hotels_rates: () => ({ httpStatus }) } }, async (fake) => {
      await assert.rejects(client(fake).callTool('post_hotels_rates', {}), (e) => {
        assert.equal(e.code, code);
        assert.equal(e.tool, 'post_hotels_rates');
        assert.equal(e.status, httpStatus);
        return true;
      });
    });
  }
  await withFake({ tools: { post_hotels_rates: () => ({ httpStatus: 302, location: 'http://127.0.0.1:1/x' }) } }, async (fake) => {
    await rejects(client(fake).callTool('post_hotels_rates', {}), 'upstream_unavailable');
    assert.equal(fake.toolCalls().length, 1);
  });
});

test('isError text and RPC error mapping', async () => {
  const cases = [
    [{ isError: true, text: 'Error: API request failed: 401 \n{}' }, 'unauthorized'],
    [{ isError: true, text: 'Error: API request failed: 429 \n{}' }, 'rate_limited'],
    [{ isError: true, text: 'something else' }, 'upstream_unavailable'],
    [{ rpcError: { code: -32602, message: 'secret body text' } }, 'upstream_unavailable'],
  ];
  for (const [out, code] of cases) {
    await withFake({ tools: { post_hotels_rates: () => out } }, async (fake) => {
      await assert.rejects(client(fake).callTool('post_hotels_rates', {}), (e) => {
        assert.equal(e.code, code);
        assert.equal(e.tool, 'post_hotels_rates');
        assert.ok(!e.message.includes('secret') && !e.message.includes('{}'));
        return true;
      });
    });
  }
});

test('recorded unauthorized answer maps to unauthorized', () => withFake({ requireKey: 'other' }, async (fake) => {
  await rejects(client(fake).callTool('search_experience_tours', {}), 'unauthorized');
}));

test('a body over maxBytes is upstream_unavailable', () => withFake({ tools: { post_hotels_rates: () => ({ big: 'x'.repeat(5000) }) } }, async (fake) => {
  await rejects(client(fake, { maxBytes: 1000 }).callTool('post_hotels_rates', {}), 'upstream_unavailable');
}));

test('allow-list: non-allowed tools are refused before any I/O', () => withFake({}, async (fake) => {
  const c = client(fake);
  const names = new Set(['post_rates_book', 'post_rates_prebook', 'put_bookings_bookingid', 'post_flights_bookings',
    'prebook_experience_tour', 'create_experience_booking', 'cancel_experience_booking', 'charge_flight_extra_charges',
    'get_esimply_destinations', ...RECORDED_TOOLS.map((t) => t.name).filter((n) => !ALLOWED_TOOLS.includes(n))]);
  for (const name of names) {
    await assert.rejects(c.callTool(name, {}), (e) => e instanceof NuiteeError && e.code === 'tool_not_allowed' && e.tool === name);
  }
  assert.equal(fake.calls.length, 0);
  assert.ok(Object.isFrozen(ALLOWED_TOOLS));
  for (const n of ALLOWED_TOOLS) assert.ok(!FORBIDDEN_TOOL_PATTERN.test(n), n);
}));

test('abort mid-call maps to aborted', () => withFake({ tools: echo, delayMs: 300 }, async (fake) => {
  const ctl = new AbortController();
  const p = client(fake).callTool('post_hotels_rates', {}, { signal: ctl.signal });
  setTimeout(() => ctl.abort(), 50);
  await rejects(p, 'aborted');
}));

test('own timeout is upstream_unavailable', () => withFake({ tools: echo, delayMs: 300 }, async (fake) => {
  await rejects(client(fake, { timeoutMs: 50 }).callTool('post_hotels_rates', {}), 'upstream_unavailable');
}));

test('APP_PROXY_URL proxy carries the request', () => withFake({ tools: echo }, async (fake) => {
  const fp = await startForwardProxy({ targetPort: fake.port });
  try {
    const c = createNuiteeClient({ apiKey: KEY, endpoint: 'http://nuitee.test/api/mcp', env: {}, proxy: { url: fp.url } });
    assert.deepEqual(await c.callTool('post_hotels_rates', {}), { echo: {} });
    assert.ok(fp.hits.length >= 1);
  } finally { await fp.close(); }
}));

test('inherited HTTP(S)_PROXY carries the request', () => withFake({ tools: echo }, async (fake) => {
  const fp = await startForwardProxy({ targetPort: fake.port });
  try {
    const env = { HTTPS_PROXY: fp.url, HTTP_PROXY: fp.url };
    const c = createNuiteeClient({ apiKey: KEY, endpoint: 'http://nuitee.test/api/mcp', env, proxy: { url: null } });
    assert.deepEqual(await c.callTool('post_hotels_rates', {}), { echo: {} });
    assert.ok(fp.hits.length >= 1);
  } finally { await fp.close(); }
}));

test('a loopback endpoint bypasses a dead proxy', () => withFake({ tools: echo }, async (fake) => {
  const c = createNuiteeClient({ apiKey: KEY, endpoint: fake.url, env: {}, proxy: { url: 'http://127.0.0.1:9' } });
  assert.deepEqual(await c.callTool('post_hotels_rates', {}), { echo: {} });
}));

test('plain http to a remote host without a proxy is refused', async () => {
  const c = createNuiteeClient({ apiKey: KEY, endpoint: 'http://nuitee.test/api/mcp', env: {} });
  await rejects(c.callTool('post_hotels_rates', {}), 'upstream_unavailable');
});

test('an empty key is a TypeError', () => {
  assert.throws(() => createNuiteeClient({ apiKey: '  ' }), TypeError);
});

test('the key never leaks into errors', async () => {
  const outs = [{ httpStatus: 500 }, { isError: true, text: `boom ${KEY}` }, { rpcError: { code: 1, message: KEY } }, { raw: `data: ${KEY}\n\n` }];
  for (const out of outs) {
    await withFake({ tools: { post_hotels_rates: () => out } }, async (fake) => {
      await assert.rejects(client(fake).callTool('post_hotels_rates', {}), (e) => {
        assert.ok(!e.message.includes(KEY) && !String(e).includes(KEY));
        return true;
      });
    });
  }
});

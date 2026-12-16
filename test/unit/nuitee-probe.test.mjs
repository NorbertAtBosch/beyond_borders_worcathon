import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runProbe, PROBE_TOOLS } from '../../scripts/nuitee-probe.mjs';
import { ALLOWED_TOOLS } from '../../server/search/real/nuiteeMcp.mjs';
import { startFakeMcp } from '../helpers/fakeMcpServer.mjs';

// The proxy path (APP_PROXY_URL / HTTP(S)_PROXY) is covered by providers-nuitee-mcp.test.mjs; the probe passes `env` straight to the client.
const fx = (n) => JSON.parse(readFileSync(new URL(`../fixtures/nuitee/${n}.json`, import.meta.url), 'utf8'));
const TOOLS = () => ({
  get_data_places: () => fx('places'),
  get_data_flights_airports: () => fx('airports'),
  post_hotels_rates: () => fx('hotels-rates'),
  post_flights_rates: () => fx('flights-rates'),
  search_experience_tours: () => fx('experiences'),
});
const KEY = 'sand_PROBE-NOT-REAL';

async function probe({ tools = TOOLS(), env = { NUITEE_API_KEY: KEY }, argv = [] } = {}) {
  const fake = await startFakeMcp({ tools });
  const lines = [];
  try {
    const code = await runProbe({ env, argv, out: (l) => lines.push(l), clientOptions: { endpoint: fake.url } });
    return { code, lines, text: lines.join('\n'), fake };
  } finally { await fake.close(); }
}

test('PROBE_TOOLS is a subset of ALLOWED_TOOLS', () => {
  for (const t of PROBE_TOOLS) assert.ok(ALLOWED_TOOLS.includes(t), t);
});

test('probe without NUITEE_API_KEY returns 2 and makes no call', async () => {
  const r = await probe({ env: {} });
  assert.equal(r.code, 2);
  assert.match(r.text, /NUITEE_API_KEY is not set/);
  assert.equal(r.fake.calls.length, 0);
});

test('probe calls each allowed tool exactly once in order and prints status, keys and a truncated sample', async () => {
  const r = await probe({ argv: ['--max-sample', '50'] });
  assert.equal(r.code, 0);
  assert.deepEqual(r.fake.toolCalls().map((c) => c.name), [...PROBE_TOOLS]);
  for (const t of PROBE_TOOLS) assert.ok(r.lines.includes(`== ${t}`), t);
  assert.ok(r.lines.includes('top-level keys: data[]'));
  assert.ok(r.lines.some((l) => l.startsWith('first item keys: ')));
  assert.ok(r.lines.includes('parser: firstIata -> FRA'));
  assert.ok(r.lines.some((l) => /^parser: \d+ offer\(s\)$/.test(l)));
  const samples = r.lines.filter((l) => l.startsWith('sample: '));
  assert.equal(samples.length, 5);
  for (const s of samples) assert.ok(s.length <= 'sample: '.length + 51, s);
});

test('probe reports unauthorized with HTTP status and returns 1, still calling the remaining tools', async () => {
  const tools = { ...TOOLS(), post_flights_rates: () => ({ httpStatus: 401 }), search_experience_tours: () => ({ httpStatus: 401 }) };
  const r = await probe({ tools });
  assert.equal(r.code, 1);
  assert.match(r.text, /status: unauthorized \(HTTP 401\)/);
  assert.equal(r.fake.toolCalls().length, 5);
});

test('probe never prints the key', async () => {
  const tools = { ...TOOLS(), get_data_places: () => ({ data: [{ placeId: `echo-${KEY}` }] }), search_experience_tours: () => ({ isError: true, text: `x ${KEY}` }) };
  const r = await probe({ tools });
  assert.ok(!r.text.includes('PROBE-NOT-REAL'));
  assert.ok(r.text.includes('[redacted]'));
  assert.ok(r.lines.includes('key: sandbox (sand_…)'));
});

test('probe skips post_hotels_rates without a placeId and honours --place-id', async () => {
  const noPlace = { ...TOOLS(), get_data_places: () => ({ data: [] }) };
  const skipped = await probe({ tools: noPlace });
  assert.match(skipped.text, /post_hotels_rates: skipped \(no placeId; pass --place-id\)/);
  assert.ok(!skipped.fake.toolCalls().some((c) => c.name === 'post_hotels_rates'));
  const given = await probe({ tools: noPlace, argv: ['--place-id', 'pX'] });
  assert.equal(given.fake.toolCalls().find((c) => c.name === 'post_hotels_rates').args.placeId, 'pX');
});

test('probe rejects malformed CLI arguments with 2 and no call', async () => {
  for (const argv of [['--start', '10/03/2027'], ['--adults', 'two'], ['--currency', 'EURO'], ['--from-iata', 'FR'], ['--bogus', '1']]) {
    const r = await probe({ argv });
    assert.equal(r.code, 2, argv.join(' '));
    assert.equal(r.fake.calls.length, 0);
  }
  assert.match((await probe({ argv: ['--start', 'x'] })).text, /nuitee-probe: invalid --start/);
});

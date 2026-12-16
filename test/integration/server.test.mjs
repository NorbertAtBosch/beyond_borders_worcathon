import { test, before, after } from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOST, startServer } from '../../server/app.mjs';
import { createFixtureAdapter } from '../../server/search/fixtureAdapter.mjs';
import { createGeocoder } from '../../server/geo/nominatim.mjs';
import { resolveProxyConfig } from '../../server/net/proxy.mjs';

// Keep this suite off real travel sites whatever the default provider becomes.
process.env.TRAVEL_PROVIDERS = 'fixture';

let server;
let base;

before(async () => {
  server = await startServer(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((r) => server.close(r)));

test('startServer binds to 127.0.0.1 only', () => {
  assert.equal(HOST, '127.0.0.1');
  assert.equal(server.address().address, '127.0.0.1');
});

function rawRequest(method, headers, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/agent/turn', method, headers }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('foreign Host header is refused (DNS rebinding)', async () => {
  const r = await rawRequest('GET', { host: 'evil.example' });
  assert.equal(r.status, 403);
  assert.equal(JSON.parse(r.body).error, 'forbidden_origin');
});

test('POST must be JSON and same-origin', async () => {
  const host = `127.0.0.1:${server.address().port}`;
  const body = JSON.stringify({ conversation: [] });
  const plain = await rawRequest('POST', { host, 'content-type': 'text/plain' }, body);
  assert.equal(plain.status, 403);
  const cross = await rawRequest('POST', { host, 'content-type': 'application/json', origin: 'http://evil.example' }, body);
  assert.equal(cross.status, 403);
  const ok = await rawRequest('POST', { host, 'content-type': 'application/json', origin: `http://${host}` }, body);
  assert.equal(ok.status, 400); // passes the guard, fails conversation validation
});

test('GET /api/health returns the documented shape', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(['found', 'missing'].includes(body.claudeCli));
  assert.ok(Array.isArray(body.providers));
  assert.ok(body.providers.includes('fixture'));
  assert.equal(body.fallback, null);
  assert.deepEqual(body.termsExceptions, []);
});

test('POST /api/search with a failing fake adapter returns errors with label and a labelled fallback', async () => {
  const failing = { id: 'flaky', label: 'Flaky Flights', kinds: ['flight'], search: async () => { throw Object.assign(new Error('down'), { code: 'blocked' }); } };
  const srv = await startServer(0, { adapters: [failing], fallback: createFixtureAdapter() });
  try {
    const port = srv.address().port;
    const request = { destination: 'Lisbon', startDate: '2027-05-01', endDate: '2027-05-05', travellers: { adults: 1, children: 0 }, interests: [] };
    const res = await fetch(`http://127.0.0.1:${port}/api/search`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.errors.map((e) => [e.providerId, e.label, e.code]), [['flaky', 'Flaky Flights', 'blocked']]);
    assert.deepEqual(body.fallback.kinds, ['flight']);
    assert.ok(body.offers.length > 0);
    assert.ok(body.offers.every((o) => o.kind === 'flight' && o.details.sampleData === true));
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('serves index.html', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(await res.text(), /<main id="view">/);
});

test('serves leaflet assets', async () => {
  const res = await fetch(`${base}/vendor/leaflet/leaflet.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
});

test('unknown API path returns 404 error shape', async () => {
  const res = await fetch(`${base}/api/nope`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'not_found', message: 'No such endpoint.' });
});

test('path traversal is refused', async () => {
  const res = await fetch(`${base}/vendor/leaflet/..%2F..%2Fpackage.json`);
  assert.equal(res.status, 404);
});

test('geocode 502 body never contains proxy credentials', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'geo-srv-'));
  const geocoder = createGeocoder({
    baseUrl: 'http://nominatim.test', cacheFile: join(dir, 'g.json'), minIntervalMs: 0,
    proxy: resolveProxyConfig({ APP_PROXY_URL: 'http://alice:s3cret@127.0.0.1:1' }),
  });
  const srv = await startServer(0, { geocoder });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/geocode?q=x`);
    const text = await res.text();
    assert.equal(res.status, 502);
    assert.equal(JSON.parse(text).error, 'geocoder_unavailable');
    assert.ok(!/s3cret|alice/.test(text));
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

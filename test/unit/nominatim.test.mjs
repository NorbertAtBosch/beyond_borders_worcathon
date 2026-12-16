import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createGeocoder, createFixtureGeocoder } from '../../server/geo/nominatim.mjs';

function startStub(reply) {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push({ at: Date.now(), url: req.url, ua: req.headers['user-agent'] });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply(req.url)));
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, calls, baseUrl: `http://127.0.0.1:${server.address().port}` }),
    ),
  );
}

function tmpCache() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'geo-')), 'geocode.json');
}

test('spaces uncached calls, sends User-Agent, caches hits', async () => {
  const stub = await startStub(() => [{ display_name: 'Lisbon, Portugal', lat: '38.72', lon: '-9.14' }]);
  try {
    const geocoder = createGeocoder({ baseUrl: stub.baseUrl, cacheFile: tmpCache(), minIntervalMs: 1100 });
    const [a, b] = await Promise.all([geocoder.geocode('Lisbon'), geocoder.geocode('Porto')]);
    assert.equal(a.lat, 38.72);
    assert.equal(a.lon, -9.14);
    assert.equal(a.name, 'Lisbon, Portugal');
    assert.ok(b);
    assert.equal(stub.calls.length, 2);
    assert.ok(stub.calls[1].at - stub.calls[0].at >= 1090);
    assert.equal(stub.calls[0].ua, 'beyond-borders-prototype/0.1');
    await geocoder.geocode('lisbon');
    assert.equal(stub.calls.length, 2);
  } finally {
    stub.server.close();
  }
});

test('cache persists across instances', async () => {
  const stub = await startStub(() => [{ display_name: 'Vienna', lat: '48.2', lon: '16.37' }]);
  const cacheFile = tmpCache();
  try {
    await createGeocoder({ baseUrl: stub.baseUrl, cacheFile, minIntervalMs: 0 }).geocode('Vienna');
    const r = await createGeocoder({ baseUrl: stub.baseUrl, cacheFile, minIntervalMs: 0 }).geocode('Vienna');
    assert.equal(r.lat, 48.2);
    assert.equal(stub.calls.length, 1);
  } finally {
    stub.server.close();
  }
});

test('empty upstream result gives null', async () => {
  const stub = await startStub(() => []);
  try {
    const g = createGeocoder({ baseUrl: stub.baseUrl, cacheFile: tmpCache(), minIntervalMs: 0 });
    assert.equal(await g.geocode('Nowhereville'), null);
  } finally {
    stub.server.close();
  }
});

test('upstream failure rejects', async () => {
  const g = createGeocoder({ baseUrl: 'http://127.0.0.1:1', cacheFile: tmpCache(), minIntervalMs: 0 });
  await assert.rejects(g.geocode('x'));
});

test('a hung upstream times out and does not block later lookups', async () => {
  let hang = true;
  const server = http.createServer((req, res) => {
    if (hang) return; // never answers
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify([{ display_name: 'Porto', lat: '41.15', lon: '-8.61' }]));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const g = createGeocoder({ baseUrl: `http://127.0.0.1:${server.address().port}`, cacheFile: tmpCache(), minIntervalMs: 0, timeoutMs: 200 });
    await assert.rejects(g.geocode('Lisbon'));
    hang = false;
    assert.equal((await g.geocode('Porto')).lat, 41.15);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('fixture geocoder resolves known cities', async () => {
  const g = createFixtureGeocoder();
  const r = await g.geocode('Lisbon');
  assert.equal(r.name, 'Lisbon');
  assert.equal(await g.geocode('zzz'), null);
});

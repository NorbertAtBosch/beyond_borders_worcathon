import { test, before, after } from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { startServer } from '../../server/app.mjs';
import { PhotoUnavailableError } from '../../server/photos/wikimedia.mjs';

const KEY = 'abcdef0123456789';
const BODY = Buffer.from([1, 2, 3, 4]);
const META = {
  key: KEY, name: 'Lisbon', title: 'Lisbon', src: `/api/destination-photo/image/${KEY}`,
  width: 800, height: 600, alt: 'Lisbon', author: 'A', licence: 'CC BY 4.0',
  licenceUrl: 'https://x.test/l', sourceUrl: 'https://x.test/s', ext: 'jpg', contentType: 'image/jpeg',
};
let mode = 'ok';
const photoService = {
  async lookup(name) {
    if (mode === 'throw') throw new PhotoUnavailableError('down');
    if (mode === 'boom') throw new Error('boom');
    return name === 'Lisbon' ? META : null;
  },
  async landmarks(name) {
    if (name !== 'Lisbon') return [];
    return [
      { ...META, key: '1111111111111111', landmark: 'Belem Tower' },
      { ...META, key: '2222222222222222', landmark: 'Alfama' },
    ];
  },
  async readImage(key) {
    return key === KEY ? { contentType: 'image/jpeg', body: BODY } : null;
  },
};

let server;
let base;
before(async () => {
  server = await startServer(0, { photoService });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

test('200 returns meta without ext/contentType', async () => {
  mode = 'ok';
  const res = await fetch(`${base}/api/destination-photo?name=Lisbon`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const j = await res.json();
  assert.equal(j.key, KEY);
  assert.equal(j.licenceUrl, 'https://x.test/l');
  assert.ok(!('ext' in j) && !('contentType' in j));
});

test('400 for missing or over-long name', async () => {
  for (const q of ['', '?name=', '?name=%20%20', `?name=${'a'.repeat(101)}`]) {
    const res = await fetch(`${base}/api/destination-photo${q}`);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'bad_request');
  }
});

test('404 when no photo', async () => {
  const res = await fetch(`${base}/api/destination-photo?name=Nowhere`);
  assert.equal(res.status, 404);
  const j = await res.json();
  assert.equal(j.error, 'not_found');
  assert.equal(j.message, "No photo found for 'Nowhere'.");
});

test('502 when the service throws', async () => {
  for (mode of ['throw', 'boom']) {
    const res = await fetch(`${base}/api/destination-photo?name=Lisbon`);
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error, 'photo_unavailable');
  }
  mode = 'ok';
});

test('image route serves bytes with headers', async () => {
  const res = await fetch(`${base}/api/destination-photo/image/${KEY}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'private, max-age=604800');
  assert.equal(res.headers.get('content-length'), '4');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), BODY);
});

test('image 404 for unknown, malformed and traversal keys', async () => {
  for (const k of ['0000000000000000', 'xyz', '..%2F..%2Fpackage.json', `${KEY}0`, KEY.toUpperCase()]) {
    const res = await fetch(`${base}/api/destination-photo/image/${k}`);
    assert.equal(res.status, 404, k);
    assert.equal((await res.json()).error, 'not_found');
  }
});

test('foreign Host header is refused', async () => {
  const status = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: server.address().port, path: '/api/destination-photo?name=Lisbon', headers: { host: 'evil.test' } },
      (res) => { res.resume(); resolve(res.statusCode); },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('landmarks route returns hero and landmarks without ext/contentType', async () => {
  mode = 'ok';
  const res = await fetch(`${base}/api/destination-photos?name=%20Lisbon%20`);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.name, 'Lisbon');
  assert.equal(j.hero.key, KEY);
  assert.equal(j.landmarks.length, 2);
  assert.equal(j.landmarks[0].landmark, 'Belem Tower');
  for (const p of [j.hero, ...j.landmarks]) assert.ok(!('ext' in p) && !('contentType' in p));
});

test('landmarks route 400 for missing or over-long name', async () => {
  for (const q of ['', '?name=', `?name=${'a'.repeat(101)}`]) {
    const res = await fetch(`${base}/api/destination-photos${q}`);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'bad_request');
  }
});

test('landmarks route 404 with no hero and no landmarks', async () => {
  const res = await fetch(`${base}/api/destination-photos?name=Nowhere`);
  assert.equal(res.status, 404);
  const j = await res.json();
  assert.equal(j.error, 'not_found');
  assert.equal(j.message, "No photos found for 'Nowhere'.");
});

test('landmarks route 502 when hero throws and no landmarks; 200 with hero null when landmarks exist', async () => {
  mode = 'throw';
  let res = await fetch(`${base}/api/destination-photos?name=Nowhere`);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'photo_unavailable');
  res = await fetch(`${base}/api/destination-photos?name=Lisbon`);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.hero, null);
  assert.equal(j.landmarks.length, 2);
  mode = 'ok';
});

test('landmarks route works with a service lacking landmarks()', async () => {
  const bare = await startServer(0, { photoService: { lookup: async () => META, readImage: async () => null } });
  try {
    const res = await fetch(`http://127.0.0.1:${bare.address().port}/api/destination-photos?name=Lisbon`);
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.hero.key, KEY);
    assert.deepEqual(j.landmarks, []);
  } finally {
    await new Promise((r) => bare.close(r));
  }
});

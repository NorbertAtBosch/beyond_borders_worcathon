import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OutboundError } from '../../server/net/outboundFetch.mjs';
import { createWikimediaPhotoService, photoKey, PhotoUnavailableError } from '../../server/photos/wikimedia.mjs';

const fx = (n) => JSON.parse(fs.readFileSync(new URL(`../fixtures/wikimedia/${n}`, import.meta.url), 'utf8'));
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20, 1)]);
const notFound = () => new OutboundError('upstream_status', 'nf', { status: 404 });

/** routes: [[substring, value|fn]]; first match wins. */
function makeFetcher(routes, image = JPEG) {
  const calls = [];
  return {
    calls,
    async getJson(url) {
      calls.push(url);
      const r = routes.find(([s]) => url.includes(s));
      if (!r) throw new Error(`unrouted ${url}`);
      const v = typeof r[1] === 'function' ? r[1]() : r[1];
      return v;
    },
    async get(url) {
      calls.push(url);
      if (image instanceof Error) throw image;
      return { status: 200, url, contentType: 'image/jpeg', body: image };
    },
  };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'photos-'));
const svc = (fetcher, extra = {}) =>
  createWikimediaPhotoService({ fetcher, cacheDir: extra.cacheDir ?? tmp(), minIntervalMs: 0, ...extra });
const lisbonRoutes = () => [
  ['page/summary/', fx('summary-lisbon.json')],
  ['titles=File', fx('imageinfo-lisbon.json')],
];

test('photoKey is 16 hex and stable across case/whitespace', () => {
  assert.match(photoKey('Lisbon'), /^[a-f0-9]{16}$/);
  assert.equal(photoKey('  LISBON '), photoKey('lisbon'));
  assert.equal(photoKey('New   York'), photoKey('new york'));
  assert.notEqual(photoKey('Lisbon'), photoKey('Porto'));
});

test('uses the article lead image when free and bitmap', async () => {
  const f = makeFetcher(lisbonRoutes());
  const meta = await svc(f).lookup('Lisbon');
  assert.equal(meta.title, 'Lisbon');
  assert.equal(meta.author, 'Jane & Co');
  assert.equal(meta.licence, 'CC BY-SA 4.0');
  assert.equal(meta.licenceUrl, 'https://creativecommons.org/licenses/by-sa/4.0');
  assert.equal(meta.sourceUrl, 'https://commons.wikimedia.org/wiki/File:Lisbon_panorama.jpg');
  assert.equal(meta.src, `/api/destination-photo/image/${photoKey('Lisbon')}`);
  assert.equal(meta.alt, 'Photo of Lisbon');
  assert.equal(meta.ext, 'jpg');
  assert.equal(meta.contentType, 'image/jpeg');
  assert.equal(meta.width, 1280);
  assert.ok(f.calls[0].includes('/page/summary/Lisbon?redirect=true'));
});

test('falls back to Commons search for a disambiguation page', async () => {
  const f = makeFetcher([
    ['page/summary/', fx('summary-disambiguation.json')],
    ['generator=search', fx('search-porto.json')],
  ]);
  const meta = await svc(f).lookup('Porto');
  assert.equal(meta.sourceUrl, 'https://commons.wikimedia.org/wiki/File:Porto_river.jpg');
  assert.equal(meta.title, 'Porto');
});

test('skips non-free licence and SVG then uses search', async () => {
  for (const bad of ['imageinfo-nonfree.json', 'imageinfo-svg.json']) {
    const f = makeFetcher([
      ['page/summary/', fx('summary-lisbon.json')],
      ['titles=File', fx(bad)],
      ['generator=search', fx('search-porto.json')],
    ]);
    const meta = await svc(f).lookup('Lisbon');
    assert.match(meta.sourceUrl, /Porto_river/, bad);
  }
});

test('missing Commons page and summary 404 both fall back to search', async () => {
  const f = makeFetcher([
    ['page/summary/', () => { throw notFound(); }],
    ['generator=search', fx('search-porto.json')],
  ]);
  assert.ok(await svc(f).lookup('Porto'));
  const g = makeFetcher([
    ['page/summary/', fx('summary-lisbon.json')],
    ['titles=File', { query: { pages: { '-1': { missing: '' } } } }],
    ['generator=search', fx('search-porto.json')],
  ]);
  assert.ok(await svc(g).lookup('Lisbon'));
});

test('search prefers landscape >=800px', async () => {
  const f = makeFetcher([
    ['page/summary/', fx('summary-disambiguation.json')],
    ['generator=search', fx('search-porto.json')],
  ]);
  const meta = await svc(f).lookup('Porto');
  assert.doesNotMatch(meta.sourceUrl, /tall|small/);
});

test('returns null and caches the miss for 24h', async () => {
  let t = 1_000_000;
  const f = makeFetcher([
    ['page/summary/', fx('summary-disambiguation.json')],
    ['generator=search', { query: { pages: {} } }],
  ]);
  const s = svc(f, { now: () => t });
  assert.equal(await s.lookup('Nowhere'), null);
  const n = f.calls.length;
  assert.equal(await s.lookup('Nowhere'), null);
  assert.equal(f.calls.length, n);
  t += 86_400_001;
  assert.equal(await s.lookup('Nowhere'), null);
  assert.ok(f.calls.length > n);
});

test('does not cache upstream outages', async () => {
  const f = makeFetcher([['page/summary/', () => { throw new OutboundError('timeout', 'x'); }]]);
  const s = svc(f);
  await assert.rejects(s.lookup('Lisbon'), PhotoUnavailableError);
  await assert.rejects(s.lookup('Lisbon'), PhotoUnavailableError);
  assert.equal(f.calls.length, 2);
});

test('rejects an image with wrong magic bytes', async () => {
  const f = makeFetcher(lisbonRoutes(), Buffer.from('<html>not an image</html>'));
  assert.equal(await svc(f).lookup('Lisbon'), null);
});

test('image download errors are negatively cached', async () => {
  const f = makeFetcher(lisbonRoutes(), new OutboundError('too_large', 'big'));
  const s = svc(f);
  assert.equal(await s.lookup('Lisbon'), null);
  const n = f.calls.length;
  assert.equal(await s.lookup('Lisbon'), null);
  assert.equal(f.calls.length, n);
});

test('caches meta and bytes across instances with the same cacheDir', async () => {
  const cacheDir = tmp();
  const meta = await svc(makeFetcher(lisbonRoutes()), { cacheDir }).lookup('Lisbon');
  const f2 = makeFetcher([]);
  const s2 = svc(f2, { cacheDir });
  assert.deepEqual(await s2.lookup('lisbon'), meta);
  const img = await s2.readImage(photoKey('Lisbon'));
  assert.equal(img.contentType, 'image/jpeg');
  assert.deepEqual(img.body, JPEG);
  assert.equal(f2.calls.length, 0);
});

test('tolerates a corrupt index.json', async () => {
  const cacheDir = tmp();
  fs.writeFileSync(path.join(cacheDir, 'index.json'), '{not json');
  assert.ok(await svc(makeFetcher(lisbonRoutes()), { cacheDir }).lookup('Lisbon'));
});

test('concurrent lookups share one upstream call', async () => {
  const f = makeFetcher(lisbonRoutes());
  const s = svc(f);
  const [a, b] = await Promise.all([s.lookup('Lisbon'), s.lookup(' lisbon')]);
  assert.deepEqual(a, b);
  assert.equal(f.calls.length, 3);
});

test('readImage rejects malformed keys', async () => {
  const s = svc(makeFetcher([]));
  for (const k of ['../x', 'ABCDEF0123456789', 'abc', 'abcdef0123456789a', undefined]) {
    assert.equal(await s.readImage(k), null);
  }
  assert.equal(await s.readImage('abcdef0123456789'), null);
});

test('fixture service: porto found with CC0 meta, lisbon null; off service always null', async () => {
  const { createFixturePhotoService, createOffPhotoService } = await import('../../server/photos/fixturePhotos.mjs');
  const svc = createFixturePhotoService();
  const meta = await svc.lookup('  Porto ');
  assert.equal(meta.key, photoKey('porto'));
  assert.equal(meta.licence, 'CC0');
  assert.equal(meta.alt, 'Photo of Porto');
  assert.equal(meta.src, `/api/destination-photo/image/${meta.key}`);
  assert.equal(meta.contentType, 'image/jpeg');
  assert.equal(meta.ext, 'jpg');
  assert.equal(await svc.lookup('Lisbon'), null);
  const img = await svc.readImage(meta.key);
  assert.equal(img.contentType, 'image/jpeg');
  assert.ok(img.body.length > 0 && img.body.length <= 20_000);
  assert.equal(await svc.readImage('../etc/passwd'), null);
  assert.equal(await svc.readImage(photoKey('lisbon')), null);
  const off = createOffPhotoService();
  assert.equal(await off.lookup('porto'), null);
  assert.equal(await off.readImage(meta.key), null);
});

test('createDefaultPhotoService picks by TRAVEL_PHOTOS', async () => {
  const { createDefaultPhotoService } = await import('../../server/photos/fixturePhotos.mjs');
  assert.equal((await createDefaultPhotoService({ TRAVEL_PHOTOS: 'fixture' }).lookup('porto')).licence, 'CC0');
  assert.equal(await createDefaultPhotoService({ TRAVEL_PHOTOS: 'off' }).lookup('porto'), null);
  for (const env of [{}, { TRAVEL_PHOTOS: 'bogus' }]) {
    const svc = createDefaultPhotoService(env);
    assert.equal(typeof svc.lookup, 'function');
    assert.equal(typeof svc.readImage, 'function');
  }
});

test('non-image download (proxy block page) is a short 10 minute miss', async () => {
  let t = 1_000_000;
  const f = makeFetcher(lisbonRoutes(), Buffer.from('<html>blocked</html>'));
  const s = svc(f, { now: () => t });
  assert.equal(await s.lookup('Lisbon'), null);
  const n = f.calls.length;
  t += 599_000;
  assert.equal(await s.lookup('Lisbon'), null);
  assert.equal(f.calls.length, n);
  t += 2_000;
  await s.lookup('Lisbon');
  assert.ok(f.calls.length > n);
});

test('bad_content_type is a short miss', async () => {
  let t = 1_000_000;
  const f = makeFetcher(lisbonRoutes(), new OutboundError('bad_content_type', 'html'));
  const s = svc(f, { now: () => t });
  assert.equal(await s.lookup('Lisbon'), null);
  const n = f.calls.length;
  t += 600_001;
  assert.equal(await s.lookup('Lisbon'), null);
  assert.ok(f.calls.length > n);
});

test('a network failure is not cached and the next lookup succeeds', async () => {
  let fail = true;
  const f = makeFetcher([
    ['page/summary/', () => { if (fail) { fail = false; throw new OutboundError('network', 'x'); } return fx('summary-lisbon.json'); }],
    ['titles=File', fx('imageinfo-lisbon.json')],
  ]);
  const s = svc(f);
  await assert.rejects(s.lookup('Lisbon'), PhotoUnavailableError);
  assert.equal((await s.lookup('Lisbon')).title, 'Lisbon');
});

test('legacy miss entries without ttl keep 24h', async () => {
  const dir = tmp();
  let t = 1_000_000;
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ [photoKey('Lisbon')]: { miss: true, at: t } }));
  const f = makeFetcher(lisbonRoutes());
  const s = svc(f, { cacheDir: dir, now: () => t });
  t += 3_600_000;
  assert.equal(await s.lookup('Lisbon'), null);
  assert.equal(f.calls.length, 0);
  t += 86_400_000;
  assert.ok(await s.lookup('Lisbon'));
});

const BUNDLED_DIR = new URL('../fixtures/bundled-photos/', import.meta.url);

test('bundled service matches names and aliases exactly', async () => {
  const { createBundledPhotoService } = await import('../../server/photos/bundledPhotos.mjs');
  const s = createBundledPhotoService({ dir: BUNDLED_DIR });
  const hero = await s.lookup('Lisbon');
  assert.equal(hero.key, photoKey('lisbon'));
  for (const n of ['Lisboa', ' lisbon ', 'Lisbon, Portugal', 'LISBOA', 'Lisbon (PT)']) {
    assert.equal((await s.lookup(n)).key, hero.key, n);
  }
  assert.equal(await s.lookup('New Lisbon'), null);
  assert.equal(await s.lookup(''), null);
  assert.deepEqual(s.cities().map((c) => c.slug), ['lisbon', 'wien']);
});

test('bundled landmarks carry keys, src and credit; bad keys are null', async () => {
  const { createBundledPhotoService } = await import('../../server/photos/bundledPhotos.mjs');
  const s = createBundledPhotoService({ dir: BUNDLED_DIR });
  const lms = await s.landmarks('Lisboa');
  assert.ok(lms.length >= 2);
  for (const l of lms) {
    assert.ok(l.landmark);
    assert.equal(l.title, l.landmark);
    assert.equal(l.src, `/api/destination-photo/image/${l.key}`);
    assert.ok(l.author && l.licence);
  }
  assert.equal(lms[0].key, photoKey('lisbon#belem-tower'));
  const img = await s.readImage(lms[0].key);
  assert.equal(img.contentType, 'image/jpeg');
  assert.equal(img.body[0], 0xff);
  for (const k of ['../etc/passwd', 'abcdef0123456789', 42, null]) assert.equal(await s.readImage(k), null);
  assert.deepEqual(await s.landmarks('Nowhere'), []);
});

test('bundled service with a missing or corrupt index is empty', async () => {
  const { createBundledPhotoService } = await import('../../server/photos/bundledPhotos.mjs');
  const dir = tmp();
  const missing = createBundledPhotoService({ dir: new URL(`file:///${dir.replace(/\\/g, '/')}/`) });
  assert.equal(await missing.lookup('Lisbon'), null);
  assert.deepEqual(await missing.landmarks('Lisbon'), []);
  fs.writeFileSync(path.join(dir, 'index.json'), '{nope');
  const corrupt = createBundledPhotoService({ dir: new URL(`file:///${dir.replace(/\\/g, '/')}/`) });
  assert.equal(await corrupt.lookup('Lisbon'), null);
  assert.deepEqual(corrupt.cities(), []);
});

test('composite: bundled first, live for unknown, live errors propagate', async () => {
  const { createBundledPhotoService } = await import('../../server/photos/bundledPhotos.mjs');
  const { createCompositePhotoService } = await import('../../server/photos/compositePhotos.mjs');
  const bundled = createBundledPhotoService({ dir: BUNDLED_DIR });
  const calls = [];
  const live = {
    async lookup(n) { calls.push(n); if (n === 'Boom') throw new PhotoUnavailableError(); return { key: 'live' }; },
    async readImage(k) { calls.push(k); return { contentType: 'image/png', body: Buffer.from('x') }; },
  };
  const c = createCompositePhotoService({ bundled, live });
  assert.equal((await c.lookup('Lisboa')).key, photoKey('lisbon'));
  assert.equal(calls.length, 0);
  assert.equal((await c.lookup('Elsewhere')).key, 'live');
  await assert.rejects(c.lookup('Boom'), PhotoUnavailableError);
  assert.equal((await c.landmarks('Lisbon')).length, 2);
  assert.deepEqual(await c.landmarks('Elsewhere'), []);
  assert.equal((await c.readImage(photoKey('lisbon'))).contentType, 'image/jpeg');
  assert.equal((await c.readImage('0123456789abcdef')).contentType, 'image/png');
});

test('createDefaultPhotoService: landmarks, off, bundled and composite modes', async () => {
  const { createDefaultPhotoService } = await import('../../server/photos/fixturePhotos.mjs');
  const fixture = createDefaultPhotoService({ TRAVEL_PHOTOS: 'fixture' });
  assert.deepEqual(await fixture.landmarks('porto'), []);
  assert.equal(await fixture.lookup('Lisbon'), null);
  const off = createDefaultPhotoService({ TRAVEL_PHOTOS: 'off' });
  assert.equal(await off.lookup('porto'), null);
  assert.deepEqual(await off.landmarks('porto'), []);
  const bundled = createDefaultPhotoService({ TRAVEL_PHOTOS: 'bundled' }, { bundledDir: BUNDLED_DIR });
  assert.equal((await bundled.lookup('Wien')).key, photoKey('wien'));
  assert.equal(await bundled.lookup('Elsewhere'), null);
  for (const env of [{}, { TRAVEL_PHOTOS: 'bogus' }]) {
    const svc = createDefaultPhotoService(env, { bundledDir: BUNDLED_DIR });
    for (const m of ['lookup', 'landmarks', 'readImage']) assert.equal(typeof svc[m], 'function');
    assert.equal((await svc.lookup('Vienna')).key, photoKey('wien'));
  }
});

test('PHOTO_HOSTS allows the Commons thumbnail host', async () => {
  const { PHOTO_HOSTS } = await import('../../server/photos/wikimedia.mjs');
  assert.ok(PHOTO_HOSTS.includes('thumb.wikimedia.org'));
});

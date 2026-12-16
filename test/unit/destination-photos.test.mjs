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

#!/usr/bin/env node
// Downloads the bundled city/landmark photo set listed in scripts/bundled-photos.manifest.json
// from Wikimedia Commons into data/photos/ and writes data/photos/index.json.
// Run via `npm run photos:fetch` (honours APP_PROXY_URL / inherited HTTPS_PROXY).
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createOutboundFetch, OutboundError } from '../server/net/outboundFetch.mjs';
import { commonsCandidate, PHOTO_HOSTS, sniffImage } from '../server/photos/wikimedia.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MANIFEST = path.join(ROOT, 'scripts', 'bundled-photos.manifest.json');
const OUT = path.join(ROOT, 'data', 'photos');
const MAX_FILE_BYTES = 600_000;
const MAX_TOTAL_BYTES = 12_000_000;
const MIN_INTERVAL_MS = 250;
const WIDTHS = { hero: 1280, landmark: 960 };

// Commons now serves thumbnails from thumb.wikimedia.org.
const fetcher = createOutboundFetch({ allowHosts: PHOTO_HOSTS, maxBytes: MAX_FILE_BYTES, timeoutMs: 20000 });
let last = 0;
async function spaced(fn) {
  const wait = last + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  try {
    return await fn();
  } finally {
    last = Date.now();
  }
}

function fail(file, why) {
  console.error(`FAILED ${file}: ${why}`);
  process.exit(1);
}

async function withRetry(file, fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await spaced(fn);
    } catch (err) {
      const retry = err instanceof OutboundError && (err.status === 429 || err.code === 'timeout' || err.code === 'network');
      if (!retry || attempt >= 6) {
        fail(file, err instanceof OutboundError ? `${err.code}${err.status ? ` ${err.status}` : ''}` : String(err));
      }
      await new Promise((r) => setTimeout(r, 15000 * (attempt + 1)));
    }
  }
}

async function fetchOne(file, kind) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&titles=${encodeURIComponent(file)}&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=${WIDTHS[kind]}`;
  const json = await withRetry(file, () => fetcher.getJson(url));
  const page = Object.values(json?.query?.pages ?? {})[0];
  const cand = commonsCandidate(page);
  if (!cand) fail(file, 'missing, non-free, not a JPEG or not on Commons');
  if (cand.width < 640) fail(file, `thumbnail too narrow (${cand.width}px)`);
  const res = await withRetry(file, () => fetcher.get(cand.thumburl, { expectTypes: ['image/jpeg'], maxBytes: MAX_FILE_BYTES }));
  if (sniffImage(res.body) !== 'jpg') fail(file, 'download is not a JPEG');
  return { cand, body: res.body };
}

const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
const index = {};
let total = 0;
for (const city of [...manifest].sort((a, b) => a.slug.localeCompare(b.slug))) {
  const entries = [{ kind: 'hero', ...city.hero, rel: `${city.slug}/hero.jpg` }];
  for (const lm of city.landmarks) entries.push({ kind: 'landmark', ...lm, rel: `${city.slug}/${lm.slug}.jpg` });
  const done = [];
  for (const e of entries) {
    const { cand, body } = await fetchOne(e.file, e.kind);
    total += body.length;
    if (total > MAX_TOTAL_BYTES) fail(e.file, `total size exceeds ${MAX_TOTAL_BYTES} bytes`);
    await mkdir(path.dirname(path.join(OUT, e.rel)), { recursive: true });
    await writeFile(path.join(OUT, e.rel), body);
    const meta = {
      file: e.rel,
      width: cand.width,
      height: cand.height,
      alt: e.alt,
      author: cand.author,
      licence: cand.licence,
      licenceUrl: cand.licenceUrl,
      sourceUrl: cand.sourceUrl,
    };
    done.push(e.kind === 'hero' ? meta : { name: e.name, slug: e.slug, ...meta });
    console.log(`ok ${e.rel} ${body.length} B  ${cand.licence}`);
  }
  index[city.slug] = { name: city.name, aliases: city.aliases ?? [], hero: done[0], landmarks: done.slice(1) };
}
const tmp = path.join(OUT, 'index.json.tmp');
await writeFile(tmp, `${JSON.stringify(index, null, 2)}\n`);
await rename(tmp, path.join(OUT, 'index.json'));
console.log(`wrote ${Object.keys(index).length} cities, ${total} bytes`);

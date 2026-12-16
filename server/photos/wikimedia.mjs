import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createOutboundFetch, OutboundError } from '../net/outboundFetch.mjs';

export const PHOTO_HOSTS = ['en.wikipedia.org', 'commons.wikimedia.org', 'upload.wikimedia.org', 'thumb.wikimedia.org'];
export const FREE_LICENCE_RE = /^(cc0|public domain|pd\b|cc by(-sa)?( \d(\.\d)?)?)/i;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * @typedef {{ key: string, name: string, title: string, src: string, width: number, height: number, alt: string,
 *   author: string, licence: string, licenceUrl: string|null, sourceUrl: string, ext: 'jpg'|'png'|'webp', contentType: string }} PhotoMeta
 */

const KEY_RE = /^[a-f0-9]{16}$/;
const COMMONS_PREFIX = 'https://commons.wikimedia.org/';
const IMAGEINFO = 'prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1280';

export class PhotoUnavailableError extends Error {
  constructor(message = 'photo source unavailable', options) {
    super(message, options);
    this.name = 'PhotoUnavailableError';
  }
}

const collapse = (s) => String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
const normalizeName = (name) => collapse(name).toLowerCase().slice(0, 100);

/** @param {string} name */
export function photoKey(name) {
  return createHash('sha1').update(normalizeName(name)).digest('hex').slice(0, 16);
}

const TYPES = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** Detect the image type from magic bytes; null when not JPEG/PNG/WebP. */
export function sniffImage(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeCodePoint(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, d) => safeCodePoint(Number(d), m))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}
function safeCodePoint(n, fallback) {
  try {
    return String.fromCodePoint(n);
  } catch {
    return fallback;
  }
}

function cleanAuthor(html) {
  const text = collapse(decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ''))).slice(0, 200);
  return text || 'Unknown author';
}

/** Turn one imageinfo page into a candidate, or null when it fails the checks. */
export function commonsCandidate(page) {
  const info = page?.imageinfo?.[0];
  if (!info || !IMAGE_TYPES.includes(info.mime) || !info.thumburl) return null;
  const meta = info.extmetadata ?? {};
  const licence = String(meta.LicenseShortName?.value ?? '').trim();
  if (!FREE_LICENCE_RE.test(licence)) return null;
  if (typeof info.descriptionurl !== 'string' || !info.descriptionurl.startsWith(COMMONS_PREFIX)) return null;
  const licenceUrl = String(meta.LicenseUrl?.value ?? '');
  return {
    thumburl: info.thumburl,
    width: Number(info.thumbwidth) || Number(info.width) || 0,
    height: Number(info.thumbheight) || Number(info.height) || 0,
    origWidth: Number(info.width) || 0,
    origHeight: Number(info.height) || 0,
    author: cleanAuthor(meta.Artist?.value),
    licence,
    licenceUrl: licenceUrl.startsWith('https:') ? licenceUrl : null,
    sourceUrl: info.descriptionurl,
  };
}

/**
 * Wikipedia + Commons photo lookup with a disk cache.
 * @param {{ fetcher?: { get: Function, getJson: Function }, cacheDir?: string, minIntervalMs?: number, maxImageBytes?: number, negativeTtlMs?: number, transientMissTtlMs?: number, now?: () => number }} [opts]
 * @returns {{ lookup: (name: string) => Promise<PhotoMeta|null>, readImage: (key: string) => Promise<{contentType: string, body: Buffer}|null> }}
 */
export function createWikimediaPhotoService({
  fetcher = createOutboundFetch({ allowHosts: PHOTO_HOSTS }),
  cacheDir = '.cache/photos',
  minIntervalMs = 250,
  maxImageBytes = 5_000_000,
  negativeTtlMs = 86_400_000,
  transientMissTtlMs = 600_000,
  now = Date.now,
} = {}) {
  const indexFile = path.join(cacheDir, 'index.json');
  let index = null;
  function loadIndex() {
    if (index) return index;
    try {
      const parsed = JSON.parse(readFileSync(indexFile, 'utf8'));
      index = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      index = {};
    }
    return index;
  }
  let writing = Promise.resolve();
  /** Writes are chained (never concurrent) and atomic via temp file + rename. */
  function persistIndex() {
    writing = writing.then(async () => {
      try {
        await mkdir(cacheDir, { recursive: true });
        const tmp = `${indexFile}.tmp`;
        await writeFile(tmp, JSON.stringify(index));
        await rename(tmp, indexFile);
      } catch {
        // cache is best effort
      }
    });
    return writing;
  }
  const imagePath = (key, ext) => path.join(cacheDir, `${key}.${ext}`);

  let queue = Promise.resolve();
  let lastCall = 0;
  /** Serial queue; each upstream call starts at least minIntervalMs after the previous one ended. */
  function spaced(fn) {
    const run = queue.then(async () => {
      const wait = lastCall + minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        return await fn();
      } finally {
        lastCall = Date.now();
      }
    });
    queue = run.catch(() => {});
    return run;
  }

  async function getJson(url, { notFoundNull = false } = {}) {
    try {
      return await spaced(() => fetcher.getJson(url));
    } catch (err) {
      if (notFoundNull && err instanceof OutboundError && err.code === 'upstream_status' && err.status === 404) return null;
      if (err instanceof OutboundError) throw new PhotoUnavailableError(`photo lookup failed: ${err.code}`, { cause: err });
      throw err;
    }
  }

  const firstPage = (json) => Object.values(json?.query?.pages ?? {})[0];

  async function articleCandidate(title) {
    const summary = await getJson(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}?redirect=true`,
      { notFoundNull: true },
    );
    const source = summary?.originalimage?.source;
    if (!summary || summary.type === 'disambiguation' || typeof source !== 'string') return null;
    let file;
    try {
      file = decodeURIComponent(new URL(source).pathname.split('/').pop());
    } catch {
      return null;
    }
    if (!file) return null;
    const info = await getJson(
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&titles=${encodeURIComponent(`File:${file}`)}&${IMAGEINFO}`,
    );
    const cand = commonsCandidate(firstPage(info));
    return cand ? { ...cand, title: collapse(summary.title) || title.replace(/_/g, ' ') } : null;
  }

  async function searchCandidate(name, title) {
    const json = await getJson(
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent(`"${name}" filetype:bitmap`)}&${IMAGEINFO}`,
    );
    const pages = Object.values(json?.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    for (const page of pages) {
      const cand = commonsCandidate(page);
      if (cand && cand.origWidth >= 800 && cand.origWidth >= cand.origHeight) return { ...cand, title };
    }
    return null;
  }

  async function download(cand) {
    let res;
    try {
      res = await spaced(() =>
        fetcher.get(cand.thumburl, { expectTypes: IMAGE_TYPES, maxBytes: maxImageBytes, timeoutMs: 15000 }),
      );
    } catch (err) {
      if (err instanceof OutboundError) {
        if (err.code === 'too_large') return null;
        if (err.code === 'bad_content_type') return { transient: true };
        throw new PhotoUnavailableError(`photo download failed: ${err.code}`, { cause: err });
      }
      throw err;
    }
    const ext = sniffImage(res.body);
    return ext ? { ext, body: res.body } : { transient: true };
  }

  async function recordMiss(key, ttl = negativeTtlMs) {
    loadIndex()[key] = { miss: true, at: now(), ttl };
    await persistIndex();
    return null;
  }

  async function fetchPhoto(key, name) {
    const display = collapse(name).slice(0, 100);
    const title = display.charAt(0).toUpperCase() + display.slice(1);
    const articleTitle = title.replace(/ /g, '_');
    let cand = await articleCandidate(articleTitle);
    if (!cand) cand = await searchCandidate(display, title);
    if (!cand) return recordMiss(key);
    const img = await download(cand);
    if (!img) return recordMiss(key);
    if (img.transient) return recordMiss(key, transientMissTtlMs);
    /** @type {PhotoMeta} */
    const meta = {
      key,
      name: normalizeName(name),
      title: cand.title,
      src: `/api/destination-photo/image/${key}`,
      width: cand.width,
      height: cand.height,
      alt: `Photo of ${cand.title}`,
      author: cand.author,
      licence: cand.licence,
      licenceUrl: cand.licenceUrl,
      sourceUrl: cand.sourceUrl,
      ext: img.ext,
      contentType: TYPES[img.ext],
    };
    try {
      await mkdir(cacheDir, { recursive: true });
      await writeFile(imagePath(key, img.ext), img.body);
    } catch {
      // cache is best effort
    }
    loadIndex()[key] = { meta };
    await persistIndex();
    return meta;
  }

  const inflight = new Map();

  return {
    lookup(name) {
      const key = photoKey(name);
      const hit = Object.hasOwn(loadIndex(), key) ? index[key] : null;
      if (hit?.meta && existsSync(imagePath(key, hit.meta.ext))) return Promise.resolve(hit.meta);
      if (hit?.miss && now() - hit.at < (hit.ttl ?? negativeTtlMs)) return Promise.resolve(null);
      let p = inflight.get(key);
      if (!p) {
        p = fetchPhoto(key, name).finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      return p;
    },

    async readImage(key) {
      if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
      const meta = Object.hasOwn(loadIndex(), key) ? index[key]?.meta : null;
      if (!meta || !Object.hasOwn(TYPES, meta.ext)) return null;
      try {
        return { contentType: TYPES[meta.ext], body: await readFile(imagePath(key, meta.ext)) };
      } catch {
        return null;
      }
    },
  };
}

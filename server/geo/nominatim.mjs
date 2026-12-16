import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveProxyConfig, isLoopbackHost } from '../net/proxy.mjs';

/** @typedef {{ name: string, lat: number, lon: number }} Place */

const FIXTURE_FILE = new URL('../../fixtures/geocode.json', import.meta.url);

/** @param {string} q */
const keyOf = (q) => String(q).trim().toLowerCase();

/**
 * Geocoder backed by Nominatim: serial queue, minimum spacing between
 * upstream calls, generic User-Agent and a persistent cache.
 * @param {{ baseUrl?: string, userAgent?: string, minIntervalMs?: number, timeoutMs?: number, cacheFile?: string, proxy?: ReturnType<typeof resolveProxyConfig> }} [opts]
 * @returns {{ geocode: (query: string) => Promise<Place|null> }}
 */
export function createGeocoder({
  baseUrl = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
  userAgent = 'beyond-borders-prototype/0.1',
  minIntervalMs = 1100,
  timeoutMs = 10000,
  cacheFile = '.cache/geocode.json',
  proxy = resolveProxyConfig(process.env),
} = {}) {
  /** @type {Record<string, Place|null>} */
  let cache = {};
  try {
    cache = JSON.parse(readFileSync(cacheFile, 'utf8')) || {};
  } catch {
    cache = {};
  }
  let transport = null;
  /** Global fetch, or undici's fetch + ProxyAgent when APP_PROXY_URL is set and baseUrl is not loopback. */
  function getFetch() {
    transport ??= (async () => {
      if (!proxy.url || isLoopbackHost(new URL(baseUrl).hostname)) return { doFetch: globalThis.fetch, dispatcher: undefined };
      const { fetch: doFetch, ProxyAgent } = await import('undici');
      return { doFetch, dispatcher: new ProxyAgent(proxy.url) };
    })().catch((err) => {
      transport = null;
      throw err;
    });
    return transport;
  }
  let queue = Promise.resolve();
  let lastCall = 0;

  async function persist() {
    try {
      await mkdir(path.dirname(cacheFile), { recursive: true });
      await writeFile(cacheFile, JSON.stringify(cache));
    } catch {
      // cache is best effort
    }
  }

  async function lookup(key, query) {
    if (Object.hasOwn(cache, key) && cache[key]) return cache[key];
    const wait = lastCall + minIntervalMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const url = new URL('/search', baseUrl);
    url.search = new URLSearchParams({ q: query, format: 'json', limit: '1' }).toString();
    let rows;
    try {
      const { doFetch, dispatcher } = await getFetch();
      const res = await doFetch(url, {
        headers: { 'user-agent': userAgent, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        ...(dispatcher ? { dispatcher } : {}),
      });
      if (!res.ok) throw new Error(`Nominatim responded ${res.status}`);
      rows = await res.json();
    } finally {
      lastCall = Date.now();
    }
    const hit = Array.isArray(rows) ? rows[0] : null;
    if (!hit) return null;
    const place = { name: String(hit.display_name ?? query), lat: Number(hit.lat), lon: Number(hit.lon) };
    cache[key] = place;
    await persist();
    return place;
  }

  return {
    geocode(query) {
      const key = keyOf(query);
      const run = queue.then(() => lookup(key, String(query).trim()));
      queue = run.catch(() => {});
      return run;
    },
  };
}

/**
 * Offline geocoder reading fixtures/geocode.json.
 * @returns {{ geocode: (query: string) => Promise<Place|null> }}
 */
export function createFixtureGeocoder() {
  const table = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
  return {
    async geocode(query) {
      return table[keyOf(query)] ?? null;
    },
  };
}

/** Default geocoder chosen by TRAVEL_GEOCODER. */
export function createDefaultGeocoder() {
  return process.env.TRAVEL_GEOCODER === 'fixture' ? createFixtureGeocoder() : createGeocoder();
}

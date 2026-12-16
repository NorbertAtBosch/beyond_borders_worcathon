/**
 * Resolves a destination to its Tripadvisor geo id (Wikidata property P3134). Read-only GET through the shared browser.
 */
import { createCache, providerError, throwIfAborted } from './kit.mjs';

const PROVIDER_ID = 'wikidata';
const DAY_MS = 24 * 60 * 60 * 1000;

export const SEED_GEO_IDS = Object.freeze({ lisbon: '189158', barcelona: '187497', vienna: '190454' });

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);

/** Pick the first search hit (rank order) that carries a numeric P3134 value. */
export function pickGeoId(searchJson, entitiesJson) {
  const hits = Array.isArray(searchJson?.search) ? searchJson.search : [];
  for (const hit of hits) {
    const claims = entitiesJson?.entities?.[hit?.id]?.claims?.P3134;
    if (!Array.isArray(claims)) continue;
    for (const c of claims) {
      const v = c?.mainsnak?.datavalue?.value;
      if (typeof v === 'string' && /^\d+$/.test(v)) return v;
    }
  }
  return null;
}

function seedKey(destination) {
  return destination.split(',')[0].trim().toLowerCase().replace(/\s+/g, ' ');
}

function parseJsonPage(html) {
  const pre = typeof html === 'string' ? html.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i) : null;
  const raw = decode((pre ? pre[1] : String(html ?? '').replace(/<[^>]*>/g, '')).trim());
  try { return JSON.parse(raw); } catch { throw providerError(PROVIDER_ID, 'upstream_unavailable', 'unreadable API answer'); }
}

export function createGeoIdResolver({ browser, throttle, cache, apiUrl = 'https://www.wikidata.org/w/api.php' } = {}) {
  const store = cache ?? createCache({ ttlMs: DAY_MS });
  const wait = throttle ?? (async () => {});

  async function getJson(query, signal) {
    await wait();
    throwIfAborted(signal);
    const url = `${apiUrl}?${query}`;
    const { status, html } = await browser.withPage(async (page) => {
      const res = await page.goto(url, { waitUntil: 'domcontentloaded' });
      return { status: res ? res.status() : 200, html: await page.content() };
    }, { signal });
    if (status === 429) throw providerError(PROVIDER_ID, 'rate_limited', 'rate limited');
    if (status >= 400) throw providerError(PROVIDER_ID, 'upstream_unavailable', `HTTP ${status}`);
    return parseJsonPage(html);
  }

  return {
    async resolve(destination, { signal } = {}) {
      throwIfAborted(signal);
      if (typeof destination !== 'string' || !destination.trim()) return null;
      const seeded = SEED_GEO_IDS[seedKey(destination)];
      if (seeded) return seeded;
      const key = `geo|${destination.trim().toLowerCase()}`;
      const hit = store.get(key);
      if (hit !== undefined) return hit;
      const search = await getJson(
        `action=wbsearchentities&search=${encodeURIComponent(destination.trim())}&language=en&type=item&limit=5&format=json`, signal);
      const ids = (Array.isArray(search?.search) ? search.search : []).map((h) => h?.id).filter((id) => /^Q\d+$/.test(String(id)));
      let geoId = null;
      if (ids.length) {
        const entities = await getJson(`action=wbgetentities&ids=${ids.join('|')}&props=claims&format=json`, signal);
        geoId = pickGeoId(search, entities);
      }
      store.set(key, geoId);
      return geoId;
    },
  };
}

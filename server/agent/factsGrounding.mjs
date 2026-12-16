import { createOutboundFetch } from '../net/outboundFetch.mjs';

export const GROUNDING_HOSTS = ['en.wikipedia.org'];

const API = 'https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=extracts|info&inprop=url&explaintext=1';
const MIN_EXTRACT = 200;

/**
 * Best-effort Wikipedia grounding text for a destination. Never throws.
 * @param {{ fetcher?: { getJson(url: string): Promise<any> }, maxChars?: number, cacheSize?: number }} [opts]
 */
export function createWikipediaGrounding({
  fetcher = createOutboundFetch({ allowHosts: GROUNDING_HOSTS, timeoutMs: 8000, maxBytes: 500_000 }),
  maxChars = 4000,
  cacheSize = 50,
} = {}) {
  const cache = new Map();

  async function fetchPage(title, intro) {
    const url = `${API}&exchars=${maxChars}${intro ? '&exintro=1' : ''}&titles=${encodeURIComponent(title)}`;
    const page = (await fetcher.getJson(url))?.query?.pages?.[0];
    return page && typeof page === 'object' ? page : null;
  }

  const usable = (p) => p && !p.missing && typeof p.extract === 'string' && p.extract.trim().length >= MIN_EXTRACT;

  async function resolve(name) {
    let page = await fetchPage(`History of ${name}`, false);
    if (!usable(page)) page = await fetchPage(name, true);
    if (!usable(page)) return null;
    if (typeof page.fullurl !== 'string' || !page.fullurl.startsWith('https://en.wikipedia.org/')) return null;
    return { text: page.extract.trim().slice(0, maxChars), title: String(page.title ?? name), url: page.fullurl };
  }

  return {
    async lookup(destination) {
      const name = String(destination ?? '').trim();
      if (!name) return null;
      const key = name.toLowerCase();
      if (cache.has(key)) {
        const hit = cache.get(key);
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }
      let result = null;
      try {
        result = await resolve(name);
      } catch {
        result = null;
      }
      cache.set(key, result);
      while (cache.size > cacheSize) cache.delete(cache.keys().next().value);
      return result;
    },
  };
}

export function createOffGrounding() {
  return { lookup: async () => null };
}

export function createDefaultGrounding(env = process.env) {
  return env.TRAVEL_FACTS_GROUNDING === 'off' ? createOffGrounding() : createWikipediaGrounding();
}

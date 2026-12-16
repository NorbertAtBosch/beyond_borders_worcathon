/**
 * Wikivoyage activities adapter: reads the See/Do listings of a destination page. Read-only, GET only.
 */
import { createReadOnlyBrowser } from '../playwrightHarness.mjs';
import { assertTermsAllowed, allowedHosts, PROVIDER_USER_AGENT } from './termsGate.mjs';
import { buildOffer, createThrottle, createCache, throwIfAborted } from './kit.mjs';

const PROVIDER_ID = 'wikivoyage';
const SECTIONS = new Set(['see', 'do']);
const MAX_OFFERS = 20;
const CONSENT_PATTERNS = [
  /\bid\s*=\s*["']cookie-banner["']/i,
  /<dialog\b[^>]*aria-label\s*=\s*["'][^"']*cookie/i,
];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

const text = (html) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function cls(chunk, name) {
  const re = new RegExp(`<(span|bdi|abbr|div)\\b[^>]*class\\s*=\\s*"[^"]*\\b${name}\\b[^"]*"[^>]*>([\\s\\S]*?)</\\1>`, 'i');
  const m = chunk.match(re);
  return m ? m[2] : null;
}

function num(v) {
  if (v === null) return undefined;
  const n = Number(text(v));
  return Number.isFinite(n) && text(v) !== '' ? n : undefined;
}

/** True when the page shows a cookie-consent wall. */
export function hasConsentWall(html) {
  return CONSENT_PATTERNS.some((re) => re.test(html));
}

/**
 * Extract raw listings from the See and Do sections.
 * @param {string} html
 * @param {string} [pageUrl] base used to resolve relative links
 * @returns {{name:string,url:string|undefined,priceText:string|null,address:string|null,content:string|null,lat?:number,lon?:number,section:string}[]}
 */
export function parseListings(html, pageUrl) {
  if (typeof html !== 'string') return [];
  const parts = html.split(/<h2\b/i);
  const out = [];
  for (const part of parts.slice(1)) {
    const end = part.indexOf('</h2>');
    if (end === -1) continue;
    const heading = text(part.slice(0, end).replace(/^[^>]*>/, ''));
    if (!SECTIONS.has(heading.toLowerCase())) continue;
    const body = part.slice(end + 5);
    for (const chunk of body.split(/<(?:span|bdi)\b[^>]*class\s*=\s*"[^"]*\bvcard\b[^"]*"[^>]*>/i).slice(1)) {
      const nameHtml = cls(chunk, 'listing-name');
      const name = nameHtml ? text(nameHtml) : '';
      if (!name) continue;
      let url;
      const href = nameHtml.match(/<a\b[^>]*href\s*=\s*"([^"]*)"/i)?.[1];
      if (href) {
        try {
          const u = new URL(decode(href), pageUrl);
          if (u.protocol === 'http:' || u.protocol === 'https:') url = u.href;
        } catch { /* unusable link: fall back to the page url */ }
      }
      const price = cls(chunk, 'listing-price');
      const address = cls(chunk, 'listing-address');
      const content = cls(chunk, 'listing-content');
      const item = {
        name,
        url,
        priceText: price === null ? null : text(price),
        address: address === null ? null : text(address),
        content: content === null ? null : text(content),
        section: heading,
      };
      const lat = num(cls(chunk, 'latitude'));
      const lon = num(cls(chunk, 'longitude'));
      if (lat !== undefined && lon !== undefined) { item.lat = lat; item.lon = lon; }
      out.push(item);
    }
  }
  return out;
}

export function pageUrlFor(baseUrl, destination) {
  const slug = encodeURIComponent(String(destination).trim().replace(/\s+/g, '_'));
  return `${baseUrl}${slug}`;
}

export function createWikivoyageAdapter({
  baseUrl = 'https://en.wikivoyage.org/wiki/', browser, throttle, cache, allowHosts,
} = {}) {
  assertTermsAllowed(PROVIDER_ID);
  const wait = throttle ?? createThrottle({ minIntervalMs: 1000 });
  const store = cache ?? createCache({ ttlMs: 10 * 60 * 1000 });
  let lazyBrowser = browser;
  const getBrowser = () => (lazyBrowser ??= createReadOnlyBrowser({
    allowHosts: allowHosts ?? allowedHosts(PROVIDER_ID),
    userAgent: PROVIDER_USER_AGENT,
  }));

  return {
    id: PROVIDER_ID,
    label: 'Wikivoyage (activities)',
    kinds: ['activity'],
    async search(request, { signal, log = () => {} } = {}) {
      throwIfAborted(signal);
      const destination = request?.destination;
      if (typeof destination !== 'string' || !destination.trim()) return [];
      const key = destination.trim().toLowerCase();
      const hit = store.get(key);
      if (hit) return structuredClone(hit);

      const url = pageUrlFor(baseUrl, destination);
      await wait();
      throwIfAborted(signal);
      const html = await getBrowser().withPage(async (page) => {
        const res = await page.goto(url, { waitUntil: 'domcontentloaded' });
        if (res) {
          const status = res.status();
          if (status === 404) return null;
          if (status >= 400) {
            const err = new Error(`wikivoyage: upstream answered HTTP ${status}`);
            err.code = status === 429 ? 'rate_limited' : 'upstream_unavailable';
            throw err;
          }
        }
        return page.content();
      }, { signal });

      if (html === null) { store.set(key, []); return []; }
      if (hasConsentWall(html)) {
        const err = new Error('wikivoyage: page requires a cookie-consent click');
        err.code = 'consent_required';
        throw err;
      }

      const offers = [];
      const seen = new Set();
      let skipped = 0;
      for (const l of parseListings(html, url)) {
        const location = { name: l.name };
        if (l.lat !== undefined) { location.lat = l.lat; location.lon = l.lon; }
        const offer = buildOffer({
          providerId: PROVIDER_ID,
          kind: 'activity',
          title: l.name,
          priceText: l.priceText,
          url: l.url ?? url,
          location,
          details: {
            attribution: `Wikivoyage contributors, CC BY-SA 4.0 — ${url}`,
            section: l.section,
            ...(l.content ? { description: l.content } : {}),
            ...(l.address ? { address: l.address } : {}),
          },
        });
        if (!offer) { skipped += 1; continue; }
        if (seen.has(offer.id)) continue;
        seen.add(offer.id);
        offers.push(offer);
        if (offers.length >= MAX_OFFERS) break;
      }
      if (skipped) log(`wikivoyage: skipped ${skipped} listing(s) without a usable price`);
      store.set(key, offers);
      return structuredClone(offers);
    },
  };
}

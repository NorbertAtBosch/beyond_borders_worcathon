/**
 * Google Flights adapter: reads server-rendered flight results from the /travel/flights page.
 * Read-only, GET only, no script execution. From the EU the page is a consent wall, which is reported honestly.
 */
import { createReadOnlyBrowser, ReadOnlyViolationError } from '../playwrightHarness.mjs';
import { assertTermsAllowed, allowedHosts, PROVIDER_USER_AGENT } from './termsGate.mjs';
import {
  buildOffer, createThrottle, createCache, createCooldown, classifyLanding, providerError, throwIfAborted,
} from './kit.mjs';

const PROVIDER_ID = 'google-flights';
const MAX_OFFERS = 15;
export const CONSENT_HOSTS = ['consent.google.com', 'consent.youtube.com'];
export const CONSENT_MARKERS = [/action="https:\/\/consent\.google\.com/i, /Before you continue to Google/i];
export const BLOCK_MARKERS = [/our systems have detected unusual traffic/i, /\/sorry\/index/i];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);

function currencyFor(request) {
  const c = request?.budget?.currency;
  return typeof c === 'string' && /^[A-Za-z]{3}$/.test(c) ? c.toUpperCase() : 'EUR';
}

export function flightsUrlFor(baseUrl, request) {
  let q = `Flights from ${request.origin} to ${request.destination} on ${request.startDate} through ${request.endDate} for ${(request.travellers?.adults ?? 1)} adults`;
  if (request.travellers?.children) q += ` and ${request.travellers.children} children`;
  return `${baseUrl}?q=${encodeURIComponent(q)}&hl=en&curr=${currencyFor(request)}`;
}

const pad = (n) => String(n).padStart(2, '0');

function addDay(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function parseLabel(label, request) {
  const price = label.match(/^From\s+([\d.,]+)\s*([A-Za-z€$£]+)?[^.]*?\btotal\b/i);
  if (!price) return null;
  const airline = label.match(/\bflight with ([^.]+?)\./i)?.[1]?.trim();
  if (!airline) return null;
  const stopsM = label.match(/\bNonstop\b|(\d+)\s+stops?\b/i);
  const stops = !stopsM ? 0 : stopsM[1] ? Number(stopsM[1]) : 0;
  const times = label.match(/Leaves\s+(.+?)\s+at\s+(\d{1,2}):(\d{2})\b.*?arrives at\s+(.+?)\s+at\s+(\d{1,2}):(\d{2})/is);
  if (!times) return null;
  const [, from, dh, dm, to, ah, am] = times;
  const day = request.startDate;
  const dep = Number(dh) * 60 + Number(dm);
  const arr = Number(ah) * 60 + Number(am);
  const next = /\+1\b|Arrives 1 day later/i.test(label) || arr < dep;
  const dur = label.match(/Total duration\s+(?:(\d+)\s*hr)?\s*(?:(\d+)\s*min)?/i);
  const minutes = dur ? Number(dur[1] ?? 0) * 60 + Number(dur[2] ?? 0) : 0;
  const cur = /euro/i.test(price[2] ?? '') ? 'EUR' : (price[2] ?? '').toUpperCase() || currencyFor(request);
  const item = {
    carrier: airline,
    departAt: `${day}T${pad(dh)}:${dm}`,
    arriveAt: `${next ? addDay(day) : day}T${pad(ah)}:${am}`,
    stops,
    priceText: `${price[1]} ${/^[A-Z]{3}$/.test(cur) ? cur : currencyFor(request)}`,
    from: from.trim(),
    to: to.trim(),
  };
  if (minutes > 0) item.durationMinutes = minutes;
  return item;
}

/** Extract the array literal after `data:` by bracket matching (strings respected). */
function dataLiteral(src, from) {
  const start = src.indexOf('[', from);
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) return src.slice(start, i + 1);
  }
  return null;
}

function parseBlobs(html, request) {
  const out = [];
  const re = /AF_initDataCallback\(\{[^]*?key:\s*'ds:\d+'[^]*?\bdata:/g;
  let m;
  while ((m = re.exec(html))) {
    const lit = dataLiteral(html, re.lastIndex);
    if (!lit) continue;
    let data;
    try { data = JSON.parse(lit); } catch { continue; }
    for (const row of Array.isArray(data?.[0]) ? data[0] : []) {
      if (!Array.isArray(row)) continue;
      const [airline, from, to, price] = row;
      const carrier = Array.isArray(airline) ? airline[1] : undefined;
      if (typeof carrier !== 'string' || typeof from !== 'string' || typeof to !== 'string' || !Number.isFinite(price)) continue;
      out.push({ carrier, departAt: undefined, arriveAt: undefined, stops: undefined, priceText: `${price} ${currencyFor(request)}`, from, to });
    }
  }
  return out;
}

/**
 * Extract raw flight items from a Google Flights page (server-rendered labels first, then script data blobs).
 * @returns {{carrier:string,departAt?:string,arriveAt?:string,stops?:number,durationMinutes?:number,priceText:string,from:string,to:string}[]}
 */
export function parseFlights(html, request = {}) {
  if (typeof html !== 'string') return [];
  const items = [];
  for (const m of html.matchAll(/aria-label\s*=\s*"([^"]*(?:round trip total|\btotal\b)[^"]*)"/gi)) {
    const item = parseLabel(decode(m[1]), request);
    if (item) items.push(item);
  }
  if (items.length) return items;
  return parseBlobs(html, request);
}

const hasResultMarkup = (html) => /aria-label\s*=\s*"From\s[^"]*\btotal\b/i.test(html) || /AF_initDataCallback/.test(html);

export function createGoogleFlightsAdapter({
  baseUrl = 'https://www.google.com/travel/flights', browser, throttle, cache, cooldown, allowHosts,
} = {}) {
  assertTermsAllowed(PROVIDER_ID);
  const wait = throttle ?? createThrottle({ minIntervalMs: 3000 });
  const store = cache ?? createCache({ ttlMs: 30 * 60 * 1000 });
  const cool = cooldown ?? createCooldown({ ms: 10 * 60 * 1000 });
  const hosts = () => allowHosts ?? allowedHosts(PROVIDER_ID);
  let lazyBrowser = browser;
  const getBrowser = () => (lazyBrowser ??= createReadOnlyBrowser({
    allowHosts: hosts(),
    userAgent: PROVIDER_USER_AGENT,
    javaScriptEnabled: false,
    locale: 'en-US',
  }));

  return {
    id: PROVIDER_ID,
    label: 'Google Flights',
    kinds: ['flight'],
    async search(request, { signal, log = () => {} } = {}) {
      throwIfAborted(signal);
      if (!request?.origin) {
        log('google-flights: no origin in the trip request; skipped');
        return [];
      }
      const currency = currencyFor(request);
      const key = [request.origin, request.destination, request.startDate, request.endDate, request.travellers?.adults, request.travellers?.children, currency].join('|');
      const hit = store.get(key);
      if (hit) return structuredClone(hit);
      const cooling = cool.check();
      if (cooling) throw cooling;

      const url = flightsUrlFor(baseUrl, request);
      await wait();
      throwIfAborted(signal);
      let landing;
      try {
        landing = await getBrowser().withPage(async (page) => {
          const res = await page.goto(url, { waitUntil: 'domcontentloaded' });
          return { status: res?.status?.() ?? 200, finalUrl: page.url(), html: await page.content() };
        }, { signal });
      } catch (e) {
        if (e instanceof ReadOnlyViolationError && e.violations.length
          && e.violations.every((v) => CONSENT_HOSTS.includes(safeHost(v.url)))) {
          const err = providerError(PROVIDER_ID, 'consent_required', 'consent page shown');
          cool.trip(err);
          throw err;
        }
        throw e;
      }

      const bad = classifyLanding({
        providerId: PROVIDER_ID, ...landing, allowHosts: hosts(),
        consentHosts: CONSENT_HOSTS, consentMarkers: CONSENT_MARKERS, blockMarkers: BLOCK_MARKERS,
      });
      if (bad?.code) { cool.trip(bad); throw bad; }
      if (bad?.empty) return [];

      const parsed = parseFlights(landing.html, request);
      if (!parsed.length) {
        if (hasResultMarkup(landing.html)) {
          log('google-flights: result markup found but no flight could be read');
          return [];
        }
        throw providerError(PROVIDER_ID, 'upstream_unavailable',
          'results are loaded by script (POST), which read-only mode does not run');
      }

      const offers = [];
      const seen = new Set();
      let skipped = 0;
      for (const f of parsed) {
        const time = f.departAt ? ` · ${f.departAt.slice(11)}` : '';
        const offer = buildOffer({
          providerId: PROVIDER_ID,
          kind: 'flight',
          title: `${f.carrier} · ${f.from} → ${f.to}${time}`,
          priceText: f.priceText,
          url,
          location: { name: request.destination },
          details: {
            from: f.from,
            to: f.to,
            ...(f.departAt ? { departAt: f.departAt } : {}),
            ...(f.arriveAt ? { arriveAt: f.arriveAt } : {}),
            carrier: f.carrier,
            ...(f.stops !== undefined ? { stops: f.stops } : {}),
            ...(f.durationMinutes ? { durationMinutes: f.durationMinutes } : {}),
            priceBasis: 'round trip, total for all travellers',
            attribution: 'Prices as shown on Google Flights — check on google.com before booking',
          },
        });
        if (!offer) { skipped += 1; continue; }
        if (seen.has(offer.id)) continue;
        seen.add(offer.id);
        offers.push(offer);
        if (offers.length >= MAX_OFFERS) break;
      }
      if (!offers.length) {
        log(`google-flights: ${skipped} result(s) found but none had a usable price`);
        return [];
      }
      store.set(key, offers);
      return structuredClone(offers);
    },
  };
}

function safeHost(u) {
  try { return new URL(u).hostname.toLowerCase(); } catch { return ''; }
}

/**
 * Tripadvisor hotels and activities adapter. Read-only GET of the public listing pages; every advertisement is dropped.
 */
import { createReadOnlyBrowser } from '../playwrightHarness.mjs';
import { assertTermsAllowed, allowedHosts, PROVIDER_USER_AGENT } from './termsGate.mjs';
import {
  buildOffer, parsePrice, createThrottle, createCache, createCooldown, classifyLanding, throwIfAborted,
} from './kit.mjs';
import { createGeoIdResolver } from './wikidataGeo.mjs';

const PROVIDER_ID = 'tripadvisor';
const MAX_PER_KIND = 15;
const BLOCK_MARKERS = [/captcha-delivery\.com/i, /\bdatadome\b/i, /Please enable JS and disable any ad blocker/i];
const CONSENT_MARKERS = [/id\s*=\s*["']onetrust-banner-sdk["']/i, /<dialog\b[^>]*cookie/i, /cookie-?consent/i];
const LISTING_RE = /data-automation\s*=\s*["'](?:hotel|attraction)-card["']/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
const text = (html) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

export const hotelsUrl = (baseUrl, geoId) => `${baseUrl}/Hotels-g${geoId}`;
export const attractionsUrl = (baseUrl, geoId) => `${baseUrl}/Attractions-g${geoId}-Activities`;

const LABELS = /^(sponsored|ad|promoted|advertisement|featured partner|special offer)$/i;
const AD_ATTR = /sponsor|promot|advert|\bads?\b|adslot|gpt-ad|commerce/i;
const AD_LINK = /doubleclick|googlesyndication|\/Commerce|\/AttractionCommerce|\/AttractionPartnerRedirect|\/AttractionProductDetail|PartnerRedirect/i;

/** Reason string when the card is an advertisement or partner-price widget, else null. */
export function isAdvertisement(cardHtml) {
  const html = String(cardHtml ?? '');
  for (const m of html.matchAll(/>([^<]+)</g)) {
    const t = decode(m[1]).trim();
    if (LABELS.test(t)) return `advertisement label "${t}"`;
  }
  for (const m of html.matchAll(/\s[\w:-]+\s*=\s*"([^"]*)"|\s[\w:-]+\s*=\s*'([^']*)'/g)) {
    const v = decode(m[1] ?? m[2] ?? '');
    if (AD_ATTR.test(v)) return 'advertisement attribute';
  }
  if (/<iframe\b/i.test(html)) return 'advertisement iframe';
  for (const m of html.matchAll(/href\s*=\s*["']([^"']*)["']/gi)) {
    if (AD_LINK.test(decode(m[1]))) return 'advertisement or partner link';
  }
  const visible = text(html);
  const deals = (visible.match(/\b(?:view deal|book now)\b/gi) ?? []).length;
  if (deals >= 2 || (deals >= 1 && /compare prices/i.test(visible))) return 'partner-price widget';
  return null;
}

/** Top-level `<div>` blocks accepted by classify(openTag) -> label|null, in document order. */
function divBlocks(html, classify) {
  const out = [];
  const open = /<div\b[^>]*>/gi;
  let m;
  while ((m = open.exec(html))) {
    const label = classify(m[0]);
    if (!label) continue;
    const tags = /<(\/?)div\b[^>]*>/gi;
    tags.lastIndex = m.index;
    let depth = 0;
    let end = html.length;
    let t;
    while ((t = tags.exec(html))) {
      depth += t[1] ? -1 : 1;
      if (depth === 0) { end = tags.lastIndex; break; }
    }
    out.push({ label, html: html.slice(m.index, end) });
    open.lastIndex = end;
  }
  return out;
}

function auto(card, name) {
  const re = new RegExp(`<(\\w+)\\b[^>]*data-automation\\s*=\\s*["']${name}["'][^>]*>([\\s\\S]*?)</\\1>`, 'i');
  return card.match(re);
}

function dropTitle(block) {
  const named = block.match(/data-automation\s*=\s*["'](?:hotel|attraction)-name["'][^>]*>([\s\S]*?)<\/a>/i);
  if (named) return text(named[1]);
  const widget = block.match(/class\s*=\s*"[^"]*widget-title[^"]*"[^>]*>([\s\S]*?)<\/\w+>/i);
  if (widget) return text(widget[1]);
  const a = block.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);
  return a ? text(a[1]) : '';
}

function parseCards(html, pageUrl, { cardName, organicRe }) {
  const organic = [];
  const dropped = [];
  if (typeof html !== 'string') return { organic, dropped };
  const cardRe = new RegExp(`data-automation\\s*=\\s*["']${cardName}["']`, 'i');
  const blocks = divBlocks(html, (tag) => {
    if (cardRe.test(tag)) return 'card';
    if (/data-automation\s*=\s*["'](?:partner-prices|attraction-tile)["']|class\s*=\s*"[^"]*\bad-(?:slot|tile)\b|id\s*=\s*["']banner-top["']/i.test(tag)) return 'section';
    return null;
  });
  for (const b of blocks) {
    const reason = isAdvertisement(b.html);
    if (reason) { dropped.push({ reason, title: dropTitle(b.html) }); continue; }
    if (b.label !== 'card') { dropped.push({ reason: 'promotional section', title: dropTitle(b.html) }); continue; }
    const link = b.html.match(/<a\b[^>]*data-automation\s*=\s*["'][\w-]*name["'][^>]*>/i)?.[0]
      ?? b.html.match(/<a\b[^>]*>/i)?.[0];
    const href = link?.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
    let url;
    if (href) {
      try {
        const u = new URL(decode(href), pageUrl);
        if ((u.protocol === 'http:' || u.protocol === 'https:') && organicRe.test(u.pathname)) url = u.href;
      } catch { /* unusable link */ }
    }
    const name = dropTitle(b.html);
    if (!url || !name) { dropped.push({ reason: 'not a listing', title: name }); continue; }
    const item = { name, url, priceText: null };
    const kind = cardName.split('-')[0];
    const price = auto(b.html, `${kind}-price`);
    if (price) item.priceText = text(price[2]);
    const rating = auto(b.html, `${kind}-rating`);
    const rv = rating && (rating[0].match(/aria-label\s*=\s*"([\d.]+)\s+of\s+5/i)?.[1] ?? text(rating[2]));
    if (rv && Number.isFinite(Number(rv))) item.rating = Number(rv);
    const reviews = auto(b.html, `${kind}-reviews`);
    const rc = reviews && text(reviews[2]).match(/[\d.,]+/)?.[0].replace(/[.,]/g, '');
    if (rc) item.reviewCount = Number(rc);
    const category = auto(b.html, `${kind}-category`);
    if (category && text(category[2])) item.category = text(category[2]);
    organic.push(item);
  }
  return { organic, dropped };
}

export const parseHotels = (html, pageUrl) => parseCards(html, pageUrl, { cardName: 'hotel-card', organicRe: /\/Hotel_Review-/ });
export const parseActivities = (html, pageUrl) => parseCards(html, pageUrl, {
  cardName: 'attraction-card', organicRe: /\/(?:Attraction_Review|AttractionProductReview)-/,
});

function nightsBetween(start, end) {
  const a = Date.parse(start);
  const b = Date.parse(end);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round((b - a) / 86400000)) : 0;
}

export function createTripadvisorAdapter({
  baseUrl = 'https://www.tripadvisor.com', browser, throttle, cache, cooldown, geo, allowHosts,
} = {}) {
  assertTermsAllowed(PROVIDER_ID);
  assertTermsAllowed('wikidata');
  const hosts = allowHosts ?? [...allowedHosts(PROVIDER_ID), ...allowedHosts('wikidata')];
  const wait = throttle ?? createThrottle({ minIntervalMs: 3000 });
  const store = cache ?? createCache({ ttlMs: 30 * 60 * 1000 });
  const cool = cooldown ?? createCooldown({ ms: 10 * 60 * 1000 });
  let lazyBrowser = browser;
  const getBrowser = () => (lazyBrowser ??= createReadOnlyBrowser({
    allowHosts: hosts, userAgent: PROVIDER_USER_AGENT, javaScriptEnabled: false, locale: 'en-US',
  }));
  const resolver = geo ?? createGeoIdResolver({
    browser: { withPage: (fn, o) => getBrowser().withPage(fn, o) },
    throttle: wait,
  });

  async function fetchListing(url, signal) {
    await wait();
    throwIfAborted(signal);
    const { status, finalUrl, html } = await getBrowser().withPage(async (page) => {
      const res = await page.goto(url, { waitUntil: 'domcontentloaded' });
      const content = await page.content();
      return { status: res ? res.status() : 200, finalUrl: typeof page.url === 'function' ? page.url() : url, html: content };
    }, { signal });
    const verdict = classifyLanding({
      providerId: PROVIDER_ID,
      status,
      finalUrl: finalUrl || url,
      html,
      allowHosts: allowedHosts(PROVIDER_ID),
      blockMarkers: BLOCK_MARKERS,
      consentMarkers: LISTING_RE.test(html) ? [] : CONSENT_MARKERS,
    });
    if (verdict instanceof Error) { cool.trip(verdict); throw verdict; }
    return verdict?.empty ? '' : html;
  }

  return {
    id: PROVIDER_ID,
    label: 'Tripadvisor',
    kinds: ['hotel', 'activity'],
    async search(request, { signal, log = () => {} } = {}) {
      throwIfAborted(signal);
      const cooling = cool.check();
      if (cooling) throw cooling;
      const destination = typeof request?.destination === 'string' ? request.destination.trim() : '';
      if (!destination) return [];
      const geoId = await resolver.resolve(destination, { signal });
      if (!geoId) { log(`tripadvisor: no geo id for "${destination}"`); return []; }
      const key = [geoId, request.startDate, request.endDate, request.travellers?.adults, request.travellers?.children].join('|');
      const hit = store.get(key);
      if (hit) return structuredClone(hit);

      const hotelsPage = hotelsUrl(baseUrl, geoId);
      const hotelsHtml = await fetchListing(hotelsPage, signal);
      const actPage = attractionsUrl(baseUrl, geoId);
      const actHtml = await fetchListing(actPage, signal);
      const hotels = parseHotels(hotelsHtml, hotelsPage);
      const acts = parseActivities(actHtml, actPage);

      const nights = nightsBetween(request.startDate, request.endDate);
      const attribution = 'Listing from Tripadvisor';
      let skipped = 0;
      const seen = new Set();
      const offers = [];
      const push = (offer) => {
        if (!offer) { skipped += 1; return; }
        if (seen.has(offer.id)) return;
        seen.add(offer.id);
        offers.push(offer);
      };

      let count = 0;
      for (const h of hotels.organic) {
        if (count >= MAX_PER_KIND) break;
        const shown = parsePrice(h.priceText);
        const perNight = shown && /per\s+night|\/\s*night|a\s+night/i.test(h.priceText);
        const mult = Math.max(1, nights);
        const priceText = perNight ? `${shown.currency} ${Math.round(shown.amount * mult * 100) / 100}` : h.priceText;
        const before = offers.length;
        push(buildOffer({
          providerId: PROVIDER_ID,
          kind: 'hotel',
          title: h.name,
          priceText,
          url: h.url,
          location: { name: `${h.name}, ${destination}` },
          details: {
            checkIn: request.startDate,
            checkOut: request.endDate,
            nights,
            ...(h.rating !== undefined ? { rating: h.rating } : {}),
            ...(h.reviewCount !== undefined ? { reviewCount: h.reviewCount } : {}),
            ...(perNight ? { pricePerNight: shown.amount } : {}),
            priceBasis: perNight ? 'per night × nights, as shown by Tripadvisor' : 'as shown by Tripadvisor',
            attribution,
          },
        }));
        if (offers.length > before) count += 1;
      }
      count = 0;
      for (const a of acts.organic) {
        if (count >= MAX_PER_KIND) break;
        const before = offers.length;
        push(buildOffer({
          providerId: PROVIDER_ID,
          kind: 'activity',
          title: a.name,
          priceText: a.priceText,
          url: a.url,
          location: { name: `${a.name}, ${destination}` },
          details: {
            date: request.startDate,
            ...(a.rating !== undefined ? { rating: a.rating } : {}),
            ...(a.reviewCount !== undefined ? { reviewCount: a.reviewCount } : {}),
            ...(a.category ? { category: a.category } : {}),
            priceBasis: 'from, per adult, as shown by Tripadvisor',
            attribution,
          },
        }));
        if (offers.length > before) count += 1;
      }

      const ads = [...hotels.dropped, ...acts.dropped].filter((d) => d.reason !== 'not a listing').length;
      if (ads) log(`tripadvisor: dropped ${ads} advertisement(s)`);
      if (skipped) log(`tripadvisor: skipped ${skipped} listing(s) without a usable price`);
      store.set(key, offers);
      return structuredClone(offers);
    },
  };
}

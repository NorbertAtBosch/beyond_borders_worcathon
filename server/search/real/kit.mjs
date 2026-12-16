/**
 * Shared helpers for real provider adapters. Pure: no network access.
 */
import { assertOffer } from '../SearchAdapter.mjs';

/** Parse one numeric token, deciding which of ',' and '.' is the decimal mark. */
function parseNumber(token) {
  const last = Math.max(token.lastIndexOf('.'), token.lastIndexOf(','));
  if (last === -1) return Number(token);
  const frac = token.slice(last + 1);
  const intPart = token.slice(0, last).replace(/[.,]/g, '');
  if (frac.length === 3) {
    // three digits after the last mark: thousands separator
    return Number(intPart + frac);
  }
  return Number(`${intPart}.${frac}`);
}

const CODES = 'EUR|USD|GBP|CHF|CAD|AUD|SEK|NOK|DKK|PLN|CZK|JPY';
const SIGN = 'US\\$|€|£|\\$|Kč';
const NUM = '\\d[\\d.,]*\\d|\\d';
const BEFORE = new RegExp(`(${SIGN}|\\b(?:${CODES}))\\s*(${NUM})`);
const AFTER = new RegExp(`(${NUM})\\s*(${SIGN}|(?:${CODES})\\b)`);
const CURRENCY_OF = [[/^US\$$|^\$$/, 'USD'], [/^€$/, 'EUR'], [/^£$/, 'GBP'], [/^Kč$/, 'CZK']];

function currencyOf(token) {
  for (const [re, c] of CURRENCY_OF) if (re.test(token)) return c;
  return token;
}

/**
 * Takes the amount written next to a currency symbol or code; "free" counts only when no amount is given.
 * @param {unknown} text
 * @returns {{amount:number,currency:string}|null}
 */
export function parsePrice(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim();
  if (!s) return null;
  const before = s.match(BEFORE);
  const after = s.match(AFTER);
  let hit = null;
  if (before && (!after || before.index <= after.index)) hit = { cur: before[1], num: before[2] };
  else if (after) hit = { cur: after[2], num: after[1] };
  if (!hit) return /\b(free|gratis)\b/i.test(s) ? { amount: 0, currency: 'EUR' } : null;
  const amount = parseNumber(hit.num);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { amount, currency: currencyOf(hit.cur) };
}

/** Stable lowercase ASCII slug id: `<providerId>-<slug(key)>`. */
export function makeOfferId(providerId, key) {
  const slug = String(key).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug ? `${providerId}-${slug}` : String(providerId);
}

/** Build a validated Offer, or null when the title or the price is missing. */
export function buildOffer({ providerId, kind, title, priceText, url, location, details }) {
  const t = typeof title === 'string' ? title.trim() : '';
  if (!t) return null;
  const price = parsePrice(priceText);
  if (!price) return null;
  const offer = { id: makeOfferId(providerId, t), providerId, kind, title: t, price, details: details ?? {} };
  if (url !== undefined) offer.url = url;
  if (location !== undefined) offer.location = location;
  return assertOffer(offer);
}

/** Async wait() enforcing a minimum gap between calls. */
export function createThrottle({ minIntervalMs, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let last = null;
  return async function wait() {
    const at = last === null ? now() : Math.max(now(), last + minIntervalMs);
    last = at;
    const gap = at - now();
    if (gap > 0) await sleep(gap);
  };
}

/** In-memory TTL cache. */
export function createCache({ ttlMs, now = Date.now }) {
  const store = new Map();
  return {
    get(key) {
      const e = store.get(key);
      if (!e) return undefined;
      if (now() - e.at >= ttlMs) { store.delete(key); return undefined; }
      return e.value;
    },
    set(key, value) { store.set(key, { value, at: now() }); },
  };
}

export function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = new Error('aborted');
    err.code = 'aborted';
    throw err;
  }
}

export const PROVIDER_ERROR_CODES = Object.freeze(['consent_required', 'blocked', 'upstream_unavailable', 'rate_limited', 'missing_api_key', 'unauthorized']);

export function providerError(providerId, code, message) {
  const err = new Error(`${providerId}: ${message}`);
  err.code = code;
  err.providerId = providerId;
  return err;
}

function hostAllowed(host, hosts) {
  const h = host.toLowerCase();
  return hosts.some((a) => { const x = a.toLowerCase(); return h === x || h.endsWith(`.${x}`); });
}

/**
 * Classify a fetched landing page. Returns null when usable, `{empty:true}` for 404,
 * otherwise the coded error to throw.
 */
export function classifyLanding({
  providerId, status, finalUrl, html, allowHosts, consentHosts = [], blockMarkers = [], consentMarkers = [],
}) {
  let host = '';
  try { host = new URL(finalUrl).hostname; } catch { /* unparseable: treated as foreign below */ }
  const text = typeof html === 'string' ? html : '';
  if ((host && hostAllowed(host, consentHosts)) || consentMarkers.some((re) => re.test(text))) {
    return providerError(providerId, 'consent_required', 'consent page shown');
  }
  if (blockMarkers.some((re) => re.test(text)) || status === 403) {
    return providerError(providerId, 'blocked', 'access blocked');
  }
  if (status === 429) return providerError(providerId, 'rate_limited', 'rate limited');
  if (!host || !hostAllowed(host, allowHosts)) {
    return providerError(providerId, 'blocked', `redirected to ${host || String(finalUrl)}`);
  }
  if (status === 404) return { empty: true };
  if (status >= 400) return providerError(providerId, 'upstream_unavailable', `HTTP ${status}`);
  return null;
}

const TRIPPING = new Set(['consent_required', 'blocked', 'rate_limited']);

/** Remembers a tripping error for `ms` so callers can fail fast without network. */
export function createCooldown({ ms, now = Date.now }) {
  let err = null;
  let until = 0;
  return {
    check() {
      if (err && now() < until) return err;
      err = null;
      return null;
    },
    trip(e) {
      if (!e || !TRIPPING.has(e.code)) return;
      err = e;
      until = now() + ms;
    },
  };
}

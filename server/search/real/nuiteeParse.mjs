/**
 * Pure mappers from Nuitee Connect tool payloads to Offers. Each field is read from ONE documented path;
 * the response shapes are UNVERIFIED (see test/fixtures/nuitee/README.md), so drift shows up as zero offers
 * plus an "unrecognised ... shape" log line instead of guessed values.
 */
import { assertOffer } from '../SearchAdapter.mjs';
import { makeOfferId } from './kit.mjs';

const PROVIDER_ID = 'nuitee';
const ATTRIBUTION = 'Nuitee Connect';
export const MAX_OFFERS_PER_KIND = 10;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function priceOf(p) {
  if (!isObj(p) || !isNum(p.amount) || p.amount < 0) return null;
  const currency = str(p.currency);
  return currency ? { amount: p.amount, currency } : null;
}

/** Shared tail: skip logging, sort by price, cap, validate, dedupe. */
function finish(kind, built, unpriced, log) {
  if (unpriced) log(`nuitee: ${unpriced} ${kind} result(s) had no usable price`);
  const seen = new Set();
  const out = [];
  for (const o of built.sort((a, b) => a.price.amount - b.price.amount)) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    out.push(assertOffer(o));
    if (out.length >= MAX_OFFERS_PER_KIND) break;
  }
  return out;
}

/** The `data` list, or null (and a log line) when a non-empty payload has none. */
function listOf(payload, kind, log) {
  if (isObj(payload) && Array.isArray(payload.data)) return payload.data;
  if (isObj(payload) && Object.keys(payload).length) log(`nuitee: unrecognised ${kind} response shape`);
  return null;
}

const latLon = (lat, lon) => (isNum(lat) && isNum(lon) ? { lat, lon } : {});

export function parseHotelRates(payload, { request, nights, log = () => {} }) {
  const list = listOf(payload, 'hotel', log);
  if (!list) return [];
  const info = new Map((Array.isArray(payload.hotels) ? payload.hotels : []).filter(isObj).map((h) => [h.id, h]));
  const built = [];
  let unpriced = 0;
  for (const entry of list) {
    if (!isObj(entry)) continue;
    const hotel = info.get(entry.hotelId);
    const title = str(hotel?.name);
    if (!title) continue;
    let best = null;
    for (const rt of Array.isArray(entry.roomTypes) ? entry.roomTypes : []) {
      const price = priceOf(rt?.offerRetailRate);
      if (price && (!best || price.amount < best.price.amount)) best = { price, rt };
    }
    if (!best) { unpriced += 1; continue; }
    built.push({
      id: makeOfferId(PROVIDER_ID, `hotel-${entry.hotelId}`),
      providerId: PROVIDER_ID,
      kind: 'hotel',
      title,
      price: best.price,
      location: { name: str(hotel.address) ?? request.destination, ...latLon(hotel.latitude, hotel.longitude) },
      details: {
        checkIn: request.startDate,
        nights,
        ...(isNum(hotel.rating) ? { rating: hotel.rating } : {}),
        ...(str(best.rt.rates?.[0]?.boardName) ? { board: str(best.rt.rates[0].boardName) } : {}),
        priceBasis: 'total stay, all guests (children priced as age 8)',
        attribution: ATTRIBUTION,
      },
    });
  }
  return finish('hotel', built, unpriced, log);
}

export function parseFlightRates(payload, { request, log = () => {} }) {
  const list = listOf(payload, 'flight', log);
  if (!list) return [];
  const built = [];
  let unpriced = 0;
  for (const entry of list) {
    if (!isObj(entry)) continue;
    const price = priceOf(entry.price);
    if (!price) { unpriced += 1; continue; }
    const segs = Array.isArray(entry.legs?.[0]?.segments) ? entry.legs[0].segments.filter(isObj) : [];
    const from = str(segs[0]?.origin);
    const to = str(segs[segs.length - 1]?.destination);
    const carrier = str(segs[0]?.carrier);
    if (!from || !to || !carrier) continue;
    built.push({
      id: makeOfferId(PROVIDER_ID, `flight-${entry.offerId ?? `${carrier}-${from}-${to}-${segs[0].departureTime}`}`),
      providerId: PROVIDER_ID,
      kind: 'flight',
      title: `${carrier} ${from}→${to}`,
      price,
      location: { name: request.destination },
      details: {
        from,
        to,
        ...(str(segs[0].departureTime) ? { departAt: str(segs[0].departureTime) } : {}),
        ...(str(segs[segs.length - 1].arrivalTime) ? { arriveAt: str(segs[segs.length - 1].arrivalTime) } : {}),
        carrier,
        stops: segs.length - 1,
        ...(isNum(entry.durationMinutes) ? { durationMinutes: entry.durationMinutes } : {}),
        priceBasis: 'total, all passengers',
        attribution: ATTRIBUTION,
      },
      ...(str(entry.url) ? { url: str(entry.url) } : {}),
    });
  }
  return finish('flight', built, unpriced, log);
}

export function parseExperiences(payload, { request, log = () => {} }) {
  const list = listOf(payload, 'activity', log);
  if (!list) return [];
  const built = [];
  let unpriced = 0;
  for (const entry of list) {
    if (!isObj(entry)) continue;
    const title = str(entry.title);
    if (!title) continue;
    const price = priceOf(entry.price);
    if (!price) { unpriced += 1; continue; }
    built.push({
      id: makeOfferId(PROVIDER_ID, `activity-${entry.id ?? title}`),
      providerId: PROVIDER_ID,
      kind: 'activity',
      title,
      price,
      location: { name: request.destination, ...latLon(entry.location?.latitude, entry.location?.longitude) },
      details: {
        date: request.startDate,
        ...(isNum(entry.durationMinutes) ? { durationHours: Math.round((entry.durationMinutes / 60) * 10) / 10 } : {}),
        ...(isNum(entry.rating) ? { rating: entry.rating } : {}),
        priceBasis: 'from, per person',
        attribution: ATTRIBUTION,
      },
      ...(str(entry.url) ? { url: str(entry.url) } : {}),
    });
  }
  return finish('activity', built, unpriced, log);
}

export function firstPlaceId(payload) {
  const list = isObj(payload) && Array.isArray(payload.data) ? payload.data : [];
  return list.map((p) => str(p?.placeId)).find(Boolean) ?? null;
}

export function firstIata(payload) {
  const list = isObj(payload) && Array.isArray(payload.data) ? payload.data : [];
  return list.map((a) => str(a?.iataCode)).find((c) => c && /^[A-Z]{3}$/.test(c)) ?? null;
}

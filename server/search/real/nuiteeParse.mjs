/**
 * Pure mappers from Nuitee Connect tool payloads to Offers. The response shapes are UNVERIFIED (see
 * test/fixtures/nuitee/README.md), so each field is read from a short, ordered list of plausible aliases (the first
 * valid one wins). When a non-empty payload yields nothing, the parsers log the payload's KEY structure (never a
 * value; see `describeShape`) instead of guessing, so the real shape can be recorded with `npm run nuitee:probe`.
 */
import { assertOffer } from '../SearchAdapter.mjs';
import { makeOfferId } from './kit.mjs';

const PROVIDER_ID = 'nuitee';
const ATTRIBUTION = 'Nuitee Connect';
export const MAX_OFFERS_PER_KIND = 10;

const AIRPORT_LISTS = ['data', 'airports', 'results', 'items'];
const PLACE_LISTS = ['data', 'places', 'results', 'items'];
const FLIGHT_LISTS = ['data', 'offers', 'flights', 'results', 'items'];
const HOTEL_LISTS = ['data', 'rates', 'results', 'items'];
const EXPERIENCE_LISTS = ['data', 'experiences', 'tours', 'products', 'results', 'items'];
const PRICE_KEYS = ['price', 'totalPrice', 'offerRetailRate', 'fromPrice', 'pricing'];
const MAX_SHAPE_KEYS = 15;
const MAX_KEY_LEN = 40;
const MAX_QUERY_LEN = 60;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** First value among `keys` of `o` that `pick` accepts. */
const firstOf = (o, keys, pick) => {
  if (!isObj(o)) return undefined;
  for (const k of keys) {
    const v = pick(o[k]);
    if (v !== undefined) return v;
  }
  return undefined;
};

/** The first list under `keys` (one level down inside an object `data` too), or the payload itself if it is a list. */
export function findList(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!isObj(payload)) return null;
  const direct = keys.map((k) => payload[k]).find(Array.isArray);
  if (direct) return direct;
  if (isObj(payload.data)) {
    const nested = keys.map((k) => payload.data[k]).find(Array.isArray);
    if (nested) return nested;
  }
  return null;
}

const keyName = (k) => String(k).replace(/[^\w$.-]/g, '?').slice(0, MAX_KEY_LEN);
const marker = (v) => (Array.isArray(v) ? '[]' : v !== null && typeof v === 'object' ? '{}' : '');
function keysOf(o) {
  const all = Object.keys(o);
  const shown = all.slice(0, MAX_SHAPE_KEYS).map((k) => `${keyName(k)}${marker(o[k])}`);
  if (all.length > MAX_SHAPE_KEYS) shown.push(`…(+${all.length - MAX_SHAPE_KEYS})`);
  return shown.length ? shown.join(', ') : '-';
}

/** `top: <keys>; item: <keys>`: key names and type markers only, never a value. */
export function describeShape(payload) {
  let top = '-';
  if (Array.isArray(payload)) top = `array(${payload.length})`;
  else if (isObj(payload)) top = keysOf(payload);
  let list = findList(payload, ['data', 'results', 'items']);
  if (!list && isObj(payload)) list = Object.values(payload).find(Array.isArray) ?? null;
  const item = Array.isArray(list) ? list.find(isObj) : undefined;
  return `top: ${top}; item: ${item ? keysOf(item) : '-'}`;
}

const nonEmpty = (payload) => (Array.isArray(payload) ? payload.length > 0 : isObj(payload) && Object.keys(payload).length > 0);

function priceOf(entry) {
  return firstOf(entry, PRICE_KEYS, (p) => {
    if (!isObj(p)) return undefined;
    const amount = firstOf(p, ['amount', 'total', 'value'], (v) => {
      if (isNum(v)) return v >= 0 ? v : undefined;
      if (typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v)) return Number(v);
      return undefined;
    });
    const currency = firstOf(p, ['currency', 'currencyCode'], str);
    return amount !== undefined && currency ? { amount, currency } : undefined;
  }) ?? null;
}

/** Shared tail: diagnostics, sort by price, cap, validate, dedupe. */
function finish(kind, built, { unpriced, skipped, payload, log }) {
  if (unpriced) log(`nuitee: ${unpriced} ${kind} result(s) had no usable price`);
  else if (!built.length && skipped) log(`nuitee: no usable ${kind} in ${skipped} result(s) (${describeShape(payload)})`);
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

/** The result list, or null (and a log line) when a non-empty payload has none. */
function listOf(payload, keys, kind, log) {
  const list = findList(payload, keys);
  if (!list && nonEmpty(payload)) log(`nuitee: unrecognised ${kind} response shape (${describeShape(payload)})`);
  return list;
}

const latLon = (lat, lon) => (isNum(lat) && isNum(lon) ? { lat, lon } : {});

export function parseHotelRates(payload, { request, nights, log = () => {} }) {
  const list = listOf(payload, HOTEL_LISTS, 'hotel', log);
  if (!list) return [];
  const info = new Map((Array.isArray(payload?.hotels) ? payload.hotels : []).filter(isObj).map((h) => [h.id, h]));
  const built = [];
  let unpriced = 0;
  let skipped = 0;
  for (const entry of list) {
    if (!isObj(entry)) { skipped += 1; continue; }
    const hotelId = entry.hotelId ?? entry.hotel?.id;
    const hotel = info.get(hotelId) ?? (isObj(entry.hotel) ? entry.hotel : undefined);
    const title = str(hotel?.name);
    if (!title) { skipped += 1; continue; }
    let best = null;
    for (const rt of Array.isArray(entry.roomTypes) ? entry.roomTypes : []) {
      const price = priceOf(rt);
      if (price && (!best || price.amount < best.price.amount)) best = { price, rt };
    }
    if (!best) { unpriced += 1; continue; }
    built.push({
      id: makeOfferId(PROVIDER_ID, `hotel-${hotelId}`),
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
  return finish('hotel', built, { unpriced, skipped, payload, log });
}

const airportOf = (v) => (isObj(v) ? firstOf(v, ['iataCode', 'iata', 'code'], str) : str(v));
const carrierOf = (v) => (isObj(v) ? firstOf(v, ['name', 'code'], str) : str(v));
const segmentsOf = (entry) => {
  const found = [entry.legs?.[0]?.segments, entry.slices?.[0]?.segments, entry.itineraries?.[0]?.segments, entry.segments]
    .find(Array.isArray);
  return found ? found.filter(isObj) : [];
};

export function parseFlightRates(payload, { request, log = () => {} }) {
  const list = listOf(payload, FLIGHT_LISTS, 'flight', log);
  if (!list) return [];
  const built = [];
  let unpriced = 0;
  let skipped = 0;
  for (const entry of list) {
    if (!isObj(entry)) { skipped += 1; continue; }
    const price = priceOf(entry);
    if (!price) { unpriced += 1; continue; }
    const segs = segmentsOf(entry);
    const first = segs[0];
    const last = segs[segs.length - 1];
    const from = firstOf(first, ['origin', 'departureAirport', 'from'], airportOf);
    const to = firstOf(last, ['destination', 'arrivalAirport', 'to'], airportOf);
    const carrier = firstOf(first, ['carrier', 'airline', 'marketingCarrier', 'operatingCarrier'], carrierOf);
    if (!from || !to || !carrier) { skipped += 1; continue; }
    const departAt = firstOf(first, ['departureTime', 'departureAt', 'departure'], str);
    const arriveAt = firstOf(last, ['arrivalTime', 'arrivalAt', 'arrival'], str);
    built.push({
      id: makeOfferId(PROVIDER_ID, `flight-${entry.offerId ?? entry.id ?? `${carrier}-${from}-${to}-${departAt}`}`),
      providerId: PROVIDER_ID,
      kind: 'flight',
      title: `${carrier} ${from}→${to}`,
      price,
      location: { name: request.destination },
      details: {
        from,
        to,
        ...(departAt ? { departAt } : {}),
        ...(arriveAt ? { arriveAt } : {}),
        carrier,
        stops: segs.length - 1,
        ...(isNum(entry.durationMinutes) ? { durationMinutes: entry.durationMinutes } : {}),
        priceBasis: 'total, all passengers',
        attribution: ATTRIBUTION,
      },
      ...(str(entry.url) ? { url: str(entry.url) } : {}),
    });
  }
  return finish('flight', built, { unpriced, skipped, payload, log });
}

function coordsOf(entry) {
  const pairs = [[entry.location, 'latitude', 'longitude'], [entry.location, 'lat', 'lon'], [entry.coordinates, 'latitude', 'longitude']];
  for (const [o, a, b] of pairs) {
    if (isObj(o) && isNum(o[a]) && isNum(o[b])) return { lat: o[a], lon: o[b] };
  }
  return {};
}

export function parseExperiences(payload, { request, log = () => {} }) {
  const list = listOf(payload, EXPERIENCE_LISTS, 'activity', log);
  if (!list) return [];
  const built = [];
  let unpriced = 0;
  let skipped = 0;
  for (const entry of list) {
    if (!isObj(entry)) { skipped += 1; continue; }
    const title = firstOf(entry, ['title', 'name'], str);
    if (!title) { skipped += 1; continue; }
    const price = priceOf(entry);
    if (!price) { unpriced += 1; continue; }
    const url = firstOf(entry, ['url', 'bookingUrl', 'productUrl'], str);
    built.push({
      id: makeOfferId(PROVIDER_ID, `activity-${entry.id ?? entry.code ?? title}`),
      providerId: PROVIDER_ID,
      kind: 'activity',
      title,
      price,
      location: { name: request.destination, ...coordsOf(entry) },
      details: {
        date: request.startDate,
        ...(isNum(entry.durationMinutes) ? { durationHours: Math.round((entry.durationMinutes / 60) * 10) / 10 } : {}),
        ...(isNum(entry.rating) ? { rating: entry.rating } : {}),
        priceBasis: 'from, per person',
        attribution: ATTRIBUTION,
      },
      ...(url ? { url } : {}),
    });
  }
  return finish('activity', built, { unpriced, skipped, payload, log });
}

const clip = (s) => String(s ?? '').slice(0, MAX_QUERY_LEN);

/** Shared lookup: pick the first valid value; log why nothing was found. */
function lookup(payload, { keys, pick, noun, thing, tool, log = () => {}, query }) {
  const list = findList(payload, keys);
  const found = list?.map(pick).find(Boolean);
  if (found) return found;
  if (list?.length || (!list && nonEmpty(payload))) {
    log(`nuitee: no ${thing} in the ${tool} response for "${clip(query)}" (${describeShape(payload)})`);
  } else {
    log(`nuitee: no ${noun} found for "${clip(query)}"`);
  }
  return null;
}

export function firstPlaceId(payload, { log, query } = {}) {
  return lookup(payload, {
    keys: PLACE_LISTS,
    pick: (p) => firstOf(p, ['placeId', 'place_id', 'id'], str),
    noun: 'place', thing: 'place id', tool: 'get_data_places', log, query,
  });
}

const iataIn = (v) => {
  const c = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(c) ? c : undefined;
};
function airportCode(item) {
  const own = firstOf(item, ['iataCode', 'iata', 'iata_code', 'code', 'id'], iataIn);
  if (own) return own;
  return Array.isArray(item?.airports) ? item.airports.map(airportCode).find(Boolean) : undefined;
}

export function firstIata(payload, { log, query } = {}) {
  return lookup(payload, {
    keys: AIRPORT_LISTS, pick: airportCode,
    noun: 'airport', thing: 'airport code', tool: 'get_data_flights_airports', log, query,
  });
}

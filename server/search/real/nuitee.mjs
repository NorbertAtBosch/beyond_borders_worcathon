/**
 * Nuitee Connect adapter: flights, hotels and activities through the Nuitee MCP search tools (licensed API).
 * Search only. The key is read from NUITEE_API_KEY on every search; a missing key rejects with `missing_api_key`
 * without any network call. Response parsers are unverified and tolerant of shape aliases; they log the payload's
 * key structure when they find nothing (see test/fixtures/nuitee/README.md and `npm run nuitee:probe`).
 */
import { assertTermsAllowed } from './termsGate.mjs';
import { createCache, createCooldown, providerError, throwIfAborted } from './kit.mjs';
import { createNuiteeClient, NuiteeError } from './nuiteeMcp.mjs';
import {
  parseHotelRates, parseFlightRates, parseExperiences, firstPlaceId, firstIata,
} from './nuiteeParse.mjs';

export const PROVIDER_ID = 'nuitee';
export const CHILD_AGE = 8;
const PRIORITY = ['aborted', 'missing_api_key', 'unauthorized', 'rate_limited'];

const IATA = /^[A-Z]{3}$/;

function currencyFor(request) {
  const c = request?.budget?.currency;
  return typeof c === 'string' && /^[A-Za-z]{3}$/.test(c) ? c.toUpperCase() : 'EUR';
}

function nationality(env, log, warned) {
  const v = env.NUITEE_GUEST_NATIONALITY?.trim();
  if (!v) return 'DE';
  if (/^[A-Z]{2}$/.test(v)) return v;
  if (!warned.done) {
    warned.done = true;
    log('nuitee: NUITEE_GUEST_NATIONALITY is not a 2-letter uppercase code; using DE');
  }
  return 'DE';
}

/** Tool argument builders: shared by the adapter and `scripts/nuitee-probe.mjs`, so both send the same request. */
export const airportArgs = (q) => ({ q });
export const placeArgs = (destination) => ({ textQuery: destination, type: 'locality', language: 'en' });

export const hotelRatesArgs = ({ placeId, adults, ages, currency, guestNationality, checkin, checkout }) => ({
  placeId,
  occupancies: [{ adults, children: ages }],
  currency,
  guestNationality,
  checkin,
  checkout,
  includeHotelData: true,
  limit: 20,
  maxRatesPerHotel: 1,
  sort: [{ field: 'price', direction: 'ascending' }],
  timeout: 12,
});

export function flightRatesArgs({ origin, destination, startDate, endDate, adults, children, ages, currency }) {
  const legs = [{ origin, destination, date: startDate, direction: 'OUTBOUND' }];
  if (endDate > startDate) legs.push({ origin: destination, destination: origin, date: endDate, direction: 'INBOUND' });
  return {
    legs,
    adults,
    ...(children ? { children, childrenAges: ages } : {}),
    currency,
    cabinClass: 'ECONOMY',
    sort: { sortBy: 'price', sortOrder: 'asc' },
  };
}

export const experienceArgs = ({ destination, startDate, endDate }) => ({
  textSearch: destination,
  'dateRange[from]': startDate,
  'dateRange[to]': endDate,
  'pagination[limit]': 20,
  'sort[field]': 'price',
  'sort[direction]': 'ASC',
});

const nightsBetween = (a, b) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 86400000) || 1);

function pickError(failures) {
  for (const code of PRIORITY) {
    const hit = failures.find((e) => e?.code === code);
    if (hit) return hit;
  }
  return failures[0];
}

export function createNuiteeAdapter({
  env = process.env, client, clientOptions = {},
  cache = createCache({ ttlMs: 10 * 60_000 }),
  lookupCache = createCache({ ttlMs: 24 * 3600_000 }),
  cooldown = createCooldown({ ms: 60_000 }),
} = {}) {
  assertTermsAllowed(PROVIDER_ID);
  let built = null;
  const warned = { done: false };
  const clientFor = (apiKey) => {
    if (client) return client;
    if (built?.apiKey !== apiKey) built = { apiKey, client: createNuiteeClient({ apiKey, env, ...clientOptions }) };
    return built.client;
  };

  return {
    id: PROVIDER_ID,
    label: 'Nuitee Connect',
    kinds: ['flight', 'hotel', 'activity'],
    async search(request, { signal, log = () => {} } = {}) {
      throwIfAborted(signal);
      const apiKey = env.NUITEE_API_KEY?.trim();
      if (!apiKey) throw providerError(PROVIDER_ID, 'missing_api_key', 'NUITEE_API_KEY is not set');
      const cooling = cooldown.check();
      if (cooling) throw cooling;

      const currency = currencyFor(request);
      const adults = request.travellers.adults;
      const children = request.travellers.children;
      const key = [request.destination, request.origin, request.startDate, request.endDate, adults, children, currency].join('|');
      const hit = cache.get(key);
      if (hit) return structuredClone(hit);

      const sandbox = apiKey.startsWith('sand_');
      const c = clientFor(apiKey);
      const call = (name, args) => c.callTool(name, args, { signal });
      const ages = Array(children).fill(CHILD_AGE);
      const nights = nightsBetween(request.startDate, request.endDate);

      // Only a non-empty string is worth keeping: an empty or failed lookup must be retried on the next search.
      const cached = async (k, fn) => {
        const v = lookupCache.get(k);
        if (v !== undefined) return v;
        const r = await fn();
        if (typeof r === 'string' && r) lookupCache.set(k, r);
        return r ?? null;
      };
      const iataFor = (place) => (IATA.test(place) ? place
        : cached(`iata|${place.toLowerCase()}`, async () =>
          firstIata(await call('get_data_flights_airports', airportArgs(place)), { log, query: place })));
      // A kind skipped because a lookup came back empty is an incomplete result: it must not pin the offers cache.
      let incomplete = false;

      const hotels = async () => {
        const placeId = await cached(`place|${request.destination.toLowerCase()}`, async () =>
          firstPlaceId(await call('get_data_places', placeArgs(request.destination)), { log, query: request.destination }));
        if (!placeId) { incomplete = true; log('nuitee: no place found for the destination; hotels skipped'); return []; }
        const payload = await call('post_hotels_rates', hotelRatesArgs({
          placeId, adults, ages, currency, guestNationality: nationality(env, log, warned),
          checkin: request.startDate, checkout: request.endDate,
        }));
        return parseHotelRates(payload, { request, currency, nights, log });
      };

      const flights = async () => {
        const origin = await iataFor(request.origin);
        const destination = await iataFor(request.destination);
        if (!origin || !destination) {
          incomplete = true;
          const side = !origin && !destination ? 'origin and destination' : !origin ? 'origin' : 'destination';
          log(`nuitee: no airport found for the trip (${side}); flights skipped`);
          return [];
        }
        const payload = await call('post_flights_rates', flightRatesArgs({
          origin, destination, startDate: request.startDate, endDate: request.endDate, adults, children, ages, currency,
        }));
        return parseFlightRates(payload, { request, currency, log });
      };

      const activities = async () => parseExperiences(await call('search_experience_tours', experienceArgs({
        destination: request.destination, startDate: request.startDate, endDate: request.endDate,
      })), { request, currency, log });

      const jobs = [['hotel', hotels], ['activity', activities]];
      if (request.origin) jobs.push(['flight', flights]);
      else log('nuitee: no origin in the trip request; flights skipped');
      const settled = await Promise.allSettled(jobs.map(([, fn]) => fn()));

      throwIfAborted(signal);
      const failures = [];
      const offers = [];
      settled.forEach((s, i) => {
        if (s.status === 'fulfilled') { offers.push(...s.value); return; }
        const e = s.reason instanceof NuiteeError || typeof s.reason?.code === 'string'
          ? s.reason : new NuiteeError('upstream_unavailable', 'unexpected error');
        failures.push(e);
        const detail = [e.code, e.tool, e.status].filter((v) => v != null && v !== '').join(', ');
        log(`nuitee: ${jobs[i][0]} search failed (${detail})`);
        if (e.code === 'unauthorized' && sandbox) {
          log(`nuitee: the API key is a sandbox key (sand_…); it may not include ${e.tool ?? jobs[i][0]} — ask Nuitee to enable it or use a production key`);
        }
      });
      if (failures.length === jobs.length) {
        const worst = pickError(failures);
        const err = providerError(PROVIDER_ID, worst.code, worst.message);
        if (worst.code === 'unauthorized' && sandbox) err.hint = 'sandbox_key';
        if (err.code === 'rate_limited') cooldown.trip(err);
        throw err;
      }
      // A partial result is not cached: a failed or skipped kind must be retried, not pinned for the TTL.
      if (failures.length === 0 && !incomplete) cache.set(key, structuredClone(offers));
      return offers;
    },
  };
}

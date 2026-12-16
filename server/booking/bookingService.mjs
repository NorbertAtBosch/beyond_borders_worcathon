import crypto from 'node:crypto';

const KINDS = ['flight', 'hotel', 'activity'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REF_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/**
 * @param {number} status
 * @param {string} code
 * @param {string} message
 */
function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

const bad = (message) => fail(400, 'bad_request', message);

/** Round to cents to avoid float drift. */
const round = (n) => Math.round(n * 100) / 100;

/**
 * Validate a trip `{request, offers}`; throws a 400 `bad_request` error.
 * @param {any} trip
 */
function validateTrip(trip) {
  if (!trip || typeof trip !== 'object') throw bad('A trip with a request and offers is required.');
  const r = trip.request;
  if (!r || typeof r !== 'object' || typeof r.destination !== 'string' || !r.destination.trim()
    || !DATE.test(r.startDate ?? '') || !DATE.test(r.endDate ?? '')) {
    throw bad('The trip request needs a destination, start date and end date.');
  }
  if (!Array.isArray(trip.offers) || trip.offers.length === 0) throw bad('Add at least one offer to the basket.');
  const counts = { flight: 0, hotel: 0, activity: 0 };
  for (const o of trip.offers) {
    if (!o || typeof o !== 'object' || !KINDS.includes(o.kind)) throw bad('Each offer needs a kind of flight, hotel or activity.');
    if (typeof o.title !== 'string' || !o.title.trim()) throw bad('Each offer needs a title.');
    const p = o.price;
    if (!p || typeof p.amount !== 'number' || !Number.isFinite(p.amount) || p.amount < 0
      || typeof p.currency !== 'string' || !p.currency) {
      throw bad('Each offer needs a price with a non-negative amount and a currency.');
    }
    counts[o.kind]++;
  }
  if (counts.flight > 1 || counts.hotel > 1) throw bad('A trip can have at most one flight and one hotel.');
}

/**
 * Totals per currency, in first-seen order sorted by currency code.
 * @param {{price:{amount:number,currency:string}}[]} offers
 */
function totalsOf(offers) {
  const sums = new Map();
  for (const o of offers) sums.set(o.price.currency, (sums.get(o.price.currency) ?? 0) + o.price.amount);
  return [...sums.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, amount]) => ({ currency, amount: round(amount) }));
}

function makeReference() {
  let s = '';
  for (let i = 0; i < 6; i++) s += REF_CHARS[crypto.randomInt(REF_CHARS.length)];
  return 'SIM-' + s;
}

/**
 * Simulated booking service. Never contacts any adapter or outside site.
 * @param {{now?: () => number, ttlMs?: number}} [opts]
 */
export function createBookingService({ now = Date.now, ttlMs = 600000 } = {}) {
  /** @type {Map<string, {trip: object, totals: object[], expires: number}>} */
  const pending = new Map();

  return {
    /** @param {any} trip */
    prepare(trip) {
      validateTrip(trip);
      const t = now();
      for (const [k, v] of pending) if (v.expires <= t) pending.delete(k);
      const offers = trip.offers.map((o) => ({ ...o }));
      const totals = totalsOf(offers);
      const confirmToken = crypto.randomUUID();
      const expires = t + ttlMs;
      pending.set(confirmToken, { trip: { request: trip.request, offers }, totals, expires });
      return {
        confirmToken,
        summary: { lines: offers.map((o) => ({ title: o.title, kind: o.kind, price: o.price })), totals },
        expiresAt: new Date(expires).toISOString(),
      };
    },
    /** @param {string} token */
    confirm(token) {
      const entry = typeof token === 'string' ? pending.get(token) : undefined;
      pending.delete(token);
      if (!entry || entry.expires <= now()) {
        throw fail(409, 'confirmation_required', 'This booking needs a fresh confirmation. Please review and confirm again.');
      }
      return {
        booking: {
          reference: makeReference(),
          createdAt: new Date(now()).toISOString(),
          trip: entry.trip,
          totals: entry.totals,
          simulated: true,
        },
      };
    },
  };
}

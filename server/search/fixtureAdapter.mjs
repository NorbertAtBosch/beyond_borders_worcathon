import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY = 86400000;

const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();

const dayNumber = (iso) => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY);
const dayString = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const shiftIso = (iso, days) => dayString(dayNumber(iso) + days) + iso.slice(10);

/**
 * Offline adapter backed by JSON files in `fixtures/search`.
 * Fixture hotel prices are per night; flight prices per traveller.
 * @param {{dir?: string}} [opts]
 * @returns {import('./SearchAdapter.mjs').SearchAdapter}
 */
export function createFixtureAdapter({ dir = 'fixtures/search' } = {}) {
  const abs = path.isAbsolute(dir) ? dir : path.join(ROOT, dir);
  let cache = null;
  const load = () => {
    if (!cache) {
      cache = fs
        .readdirSync(abs)
        .filter((f) => f.endsWith('.json'))
        .map((f) => JSON.parse(fs.readFileSync(path.join(abs, f), 'utf8')));
    }
    return cache;
  };

  return {
    id: 'fixture',
    label: 'Beyond Borders catalogue',
    kinds: ['flight', 'hotel', 'activity'],
    async search(request) {
      const want = norm(request.destination);
      const fx = load().find((f) => [f.destination, ...(f.aliases || [])].some((n) => norm(n) === want));
      if (!fx) return [];
      const base = fx.offers.find((o) => o.kind === 'hotel')?.details.checkIn ?? fx.offers[0].details.departAt;
      const shift = dayNumber(request.startDate) - dayNumber(base);
      const nights = Math.max(0, dayNumber(request.endDate) - dayNumber(request.startDate));
      const people = (request.travellers?.adults ?? 1) + (request.travellers?.children ?? 0);
      return fx.offers.map((src) => {
        const o = structuredClone(src);
        o.providerId = 'fixture';
        if (o.kind === 'flight') {
          o.details.departAt = shiftIso(o.details.departAt, shift);
          o.details.arriveAt = shiftIso(o.details.arriveAt, shift);
          o.price.amount = Math.round(o.price.amount * people * 100) / 100;
        } else if (o.kind === 'hotel') {
          o.details.checkIn = request.startDate;
          o.details.checkOut = request.endDate;
          o.details.nights = nights;
          o.price.amount = Math.round(o.price.amount * nights * 100) / 100;
        } else if (o.details.date) {
          o.details.date = shiftIso(o.details.date, shift);
        }
        return o;
      });
    },
  };
}

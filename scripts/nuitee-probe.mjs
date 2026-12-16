/**
 * Calls each Nuitee search tool once with a real key and prints the status and the response SHAPE (key names), so the
 * real payload shapes can be recorded (see test/fixtures/nuitee/README.md). Search only; the key is never printed.
 * Usage: NUITEE_API_KEY=... npm run nuitee:probe -- --destination Lisbon
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createNuiteeClient, ALLOWED_TOOLS, NuiteeError } from '../server/search/real/nuiteeMcp.mjs';
import {
  airportArgs, placeArgs, hotelRatesArgs, flightRatesArgs, experienceArgs, CHILD_AGE,
} from '../server/search/real/nuitee.mjs';
import {
  firstIata, firstPlaceId, parseHotelRates, parseFlightRates, parseExperiences, describeShape,
} from '../server/search/real/nuiteeParse.mjs';

export const PROBE_TOOLS = Object.freeze([
  'get_data_flights_airports', 'get_data_places', 'post_hotels_rates', 'post_flights_rates', 'search_experience_tours',
]);
for (const t of PROBE_TOOLS) if (!ALLOWED_TOOLS.includes(t)) throw new Error(`nuitee-probe: ${t} is not an allowed tool`);

const DEFAULTS = {
  origin: 'Frankfurt', destination: 'Lisbon', 'from-iata': 'FRA', 'to-iata': 'LIS', start: '2027-03-10', end: '2027-03-14',
  adults: '2', children: '0', currency: 'EUR', 'max-sample': '600',
};
const VALID = {
  start: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)),
  end: (v) => VALID.start(v),
  adults: (v) => /^\d+$/.test(v) && Number(v) >= 1,
  children: (v) => /^\d+$/.test(v),
  'max-sample': (v) => /^\d+$/.test(v),
  currency: (v) => /^[A-Za-z]{3}$/.test(v),
  'from-iata': (v) => /^[A-Za-z]{3}$/.test(v),
  'to-iata': (v) => /^[A-Za-z]{3}$/.test(v),
};

const errorLine = (e) => {
  if (!(e instanceof NuiteeError)) return 'upstream_unavailable (unexpected error)';
  return e.status ? `${e.code} (HTTP ${e.status})` : `${e.code} (${e.message})`;
};

/** @returns {Promise<number>} exit code: 0 all calls ok, 1 a call failed, 2 usage or missing key */
export async function runProbe({ env = process.env, argv = process.argv.slice(2), out = console.log, clientOptions = {} } = {}) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: Object.fromEntries([...Object.keys(DEFAULTS), 'place-id'].map((k) => [k, { type: 'string' }])),
    }));
  } catch (e) {
    out(`nuitee-probe: ${e.message}`);
    return 2;
  }
  const opt = { ...DEFAULTS, ...values };
  for (const [name, ok] of Object.entries(VALID)) {
    if (!ok(opt[name])) { out(`nuitee-probe: invalid --${name}`); return 2; }
  }
  const apiKey = env.NUITEE_API_KEY?.trim();
  if (!apiKey) { out('nuitee-probe: NUITEE_API_KEY is not set'); return 2; }

  const redact = (s) => String(s).split(apiKey).join('[redacted]');
  const print = (line) => out(redact(line));
  const maxSample = Number(opt['max-sample']);
  print(apiKey.startsWith('sand_') ? 'key: sandbox (sand_…)' : 'key: set');

  const client = createNuiteeClient({ apiKey, env, ...clientOptions });
  const adults = Number(opt.adults);
  const children = Number(opt.children);
  const ages = Array(children).fill(CHILD_AGE);
  const currency = opt.currency.toUpperCase();
  const request = { destination: opt.destination, origin: opt.origin, startDate: opt.start, endDate: opt.end };
  const nights = Math.max(1, Math.round((Date.parse(opt.end) - Date.parse(opt.start)) / 86400000) || 1);
  let failed = false;

  async function probe(tool, args, parse) {
    print(`== ${tool}`);
    let payload;
    try {
      payload = await client.callTool(tool, args);
    } catch (e) {
      failed = true;
      print(`status: ${errorLine(e)}`);
      return null;
    }
    const [top, item] = describeShape(payload).split('; item: ');
    const logs = [];
    const parsed = parse(payload, (m) => logs.push(m));
    print('status: ok');
    print(`top-level keys: ${top.replace(/^top: /, '')}`);
    print(`first item keys: ${item}`);
    print(`parser: ${parsed.summary}`);
    for (const l of logs) print(`parser log: ${l}`);
    const sample = JSON.stringify(payload) ?? '';
    print(`sample: ${sample.length > maxSample ? `${sample.slice(0, maxSample)}…` : sample}`);
    return parsed.value;
  }

  await probe('get_data_flights_airports', airportArgs(opt.origin), (p, log) => {
    const value = firstIata(p, { log, query: opt.origin });
    return { value, summary: `firstIata -> ${value}` };
  });
  const placeFound = await probe('get_data_places', placeArgs(opt.destination), (p, log) => {
    const value = firstPlaceId(p, { log, query: opt.destination });
    return { value, summary: `firstPlaceId -> ${value}` };
  });
  const placeId = opt['place-id'] ?? placeFound;
  const offers = (fn) => (p, log) => {
    const value = fn(p, { request, currency, nights, log });
    return { value, summary: `${value.length} offer(s)` };
  };
  if (placeId) {
    await probe('post_hotels_rates', hotelRatesArgs({
      placeId, adults, ages, currency, guestNationality: env.NUITEE_GUEST_NATIONALITY?.trim() || 'DE', checkin: opt.start, checkout: opt.end,
    }), offers(parseHotelRates));
  } else {
    print('== post_hotels_rates');
    print('post_hotels_rates: skipped (no placeId; pass --place-id)');
  }
  await probe('post_flights_rates', flightRatesArgs({
    origin: opt['from-iata'].toUpperCase(), destination: opt['to-iata'].toUpperCase(),
    startDate: opt.start, endDate: opt.end, adults, children, ages, currency,
  }), offers(parseFlightRates));
  await probe('search_experience_tours', experienceArgs({ destination: opt.destination, startDate: opt.start, endDate: opt.end }),
    offers(parseExperiences));
  return failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await runProbe();

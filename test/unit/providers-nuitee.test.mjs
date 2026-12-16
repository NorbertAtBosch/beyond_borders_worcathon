import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createNuiteeAdapter, airportArgs, placeArgs, hotelRatesArgs, flightRatesArgs, experienceArgs, CHILD_AGE,
} from '../../server/search/real/nuitee.mjs';
import {
  firstIata, firstPlaceId, findList, describeShape, parseFlightRates, parseExperiences, parseHotelRates,
} from '../../server/search/real/nuiteeParse.mjs';
import { ALLOWED_TOOLS } from '../../server/search/real/nuiteeMcp.mjs';
import { validateTripRequest } from '../../server/agent/schema.mjs';
import { runAdapterContract } from '../helpers/adapterContract.mjs';
import { startFakeMcp, RECORDED_TOOLS } from '../helpers/fakeMcpServer.mjs';

const KEY = 'test-key-NOT-REAL-123';
const fx = (n) => JSON.parse(readFileSync(new URL(`../fixtures/nuitee/${n}.json`, import.meta.url), 'utf8'));
const TOOLS = () => ({
  get_data_places: () => fx('places'),
  get_data_flights_airports: (a) => (a.q === 'Lisbon' ? { data: [{ iataCode: 'LIS', name: 'Lisbon Airport' }] } : fx('airports')),
  post_hotels_rates: () => fx('hotels-rates'),
  post_flights_rates: () => fx('flights-rates'),
  search_experience_tours: () => fx('experiences'),
});

function request(over = {}) {
  const r = {
    destination: 'Lisbon', origin: 'Frankfurt', startDate: '2027-03-10', endDate: '2027-03-14',
    travellers: { adults: 2, children: 1 }, budget: { amount: 2000, currency: 'EUR' }, interests: [], ...over,
  };
  const check = validateTripRequest(r);
  assert.ok(check.ok, JSON.stringify(check.errors));
  return r;
}

async function setup(fakeOpts = {}, adapterOpts = {}) {
  const fake = await startFakeMcp({ tools: TOOLS(), ...fakeOpts });
  const adapter = createNuiteeAdapter({ env: { NUITEE_API_KEY: KEY }, clientOptions: { endpoint: fake.url }, ...adapterOpts });
  return { fake, adapter };
}
const names = (fake) => fake.toolCalls().map((c) => c.name);

test('happy path: contract, all kinds, prices, coordinates, attribution', async () => {
  const { fake, adapter } = await setup();
  try {
    const req = request();
    const offers = await runAdapterContract(adapter, req);
    const by = (k) => offers.filter((o) => o.kind === k);
    assert.deepEqual(by('hotel').map((o) => [o.title, o.price.amount]), [['Alfama Garden Hotel', 580], ['Baixa Family Suites', 900]]);
    assert.deepEqual(by('flight').map((o) => o.price.amount), [498, 612.4]);
    assert.deepEqual(by('activity').map((o) => [o.title, o.price.amount]), [['Alfama walking tour', 25], ['Sintra day trip', 70]]);
    for (const o of offers) assert.equal(o.details.attribution, 'Nuitee Connect');
    const alfama = by('hotel')[0];
    assert.ok(Number.isFinite(alfama.location.lat) && Number.isFinite(alfama.location.lon));
    assert.equal(by('hotel')[1].location.lat, undefined);
    assert.equal(alfama.details.nights, 4);
    assert.equal(by('activity')[0].url, 'https://example.test/experiences/e1');
    assert.equal(by('flight')[0].title, 'Iberia FRA→LIS');
    assert.equal(by('flight')[0].details.stops, 1);
  } finally { await fake.close(); }
});

test('traveller args come from request.travellers; cache key uses the nested fields', async () => {
  const { fake, adapter } = await setup();
  try {
    await adapter.search(request(), {});
    const flight = fake.toolCalls().find((c) => c.name === 'post_flights_rates').args;
    assert.equal(flight.adults, 2);
    assert.equal(flight.children, 1);
    assert.deepEqual(flight.childrenAges, [8]);
    assert.deepEqual(flight.legs.map((l) => [l.origin, l.destination, l.date, l.direction]),
      [['FRA', 'LIS', '2027-03-10', 'OUTBOUND'], ['LIS', 'FRA', '2027-03-14', 'INBOUND']]);
    assert.deepEqual(fake.toolCalls().find((c) => c.name === 'post_hotels_rates').args.occupancies, [{ adults: 2, children: [8] }]);
    const before = fake.toolCalls().length;
    await adapter.search(request({ travellers: { adults: 3, children: 1 } }), {});
    const after = fake.toolCalls().length;
    assert.ok(after > before);
    await adapter.search(request({ travellers: { adults: 3, children: 1 } }), {});
    assert.equal(fake.toolCalls().length, after);
  } finally { await fake.close(); }
});

test('required schema keys are all produced for each tool', async () => {
  const { fake, adapter } = await setup();
  try {
    await adapter.search(request(), {});
    for (const c of fake.toolCalls()) {
      const schema = RECORDED_TOOLS.find((t) => t.name === c.name).inputSchema;
      for (const k of schema.required ?? []) assert.ok(k in c.args, `${c.name}.${k}`);
    }
  } finally { await fake.close(); }
});

test('lookups: city names are resolved, IATA codes are not, place id is cached', async () => {
  const { fake, adapter } = await setup();
  try {
    await adapter.search(request(), {});
    assert.ok(names(fake).includes('get_data_flights_airports'));
    assert.ok(names(fake).includes('get_data_places'));
    await adapter.search(request({ startDate: '2027-04-01', endDate: '2027-04-05' }), {});
    assert.equal(names(fake).filter((n) => n === 'get_data_places').length, 1);
  } finally { await fake.close(); }
  const s = await setup();
  try {
    await s.adapter.search(request({ origin: 'FRA', destination: 'LIS' }), {});
    assert.ok(!names(s.fake).includes('get_data_flights_airports'));
  } finally { await s.fake.close(); }
});

test('no origin: no flight calls, logged', async () => {
  const { fake, adapter } = await setup();
  try {
    const logs = [];
    const req = request(); delete req.origin;
    const offers = await adapter.search(req, { log: (m) => logs.push(m) });
    assert.ok(!names(fake).includes('post_flights_rates'));
    assert.ok(offers.every((o) => o.kind !== 'flight'));
    assert.ok(logs.some((l) => /no origin/.test(l)));
  } finally { await fake.close(); }
});

test('only allow-listed tools are sent', async () => {
  const { fake, adapter } = await setup();
  try {
    await adapter.search(request(), {});
    for (const n of names(fake)) assert.ok(ALLOWED_TOOLS.includes(n), n);
  } finally { await fake.close(); }
});

test('missing key: rejects missing_api_key with no network call; construction does not throw', async () => {
  const fake = await startFakeMcp({ tools: TOOLS() });
  try {
    const adapter = createNuiteeAdapter({ env: {}, clientOptions: { endpoint: fake.url } });
    await assert.rejects(adapter.search(request(), {}), { code: 'missing_api_key' });
    assert.equal(fake.calls.length, 0);
  } finally { await fake.close(); }
});

test('unauthorized is not cooled; rate_limited is', async () => {
  const bad = await setup({ requireKey: 'right' });
  try {
    await assert.rejects(bad.adapter.search(request(), {}), { code: 'unauthorized' });
    const n = bad.fake.calls.length;
    await assert.rejects(bad.adapter.search(request(), {}), { code: 'unauthorized' });
    assert.ok(bad.fake.calls.length > n);
  } finally { await bad.fake.close(); }
  const limited = await setup({ tools: Object.fromEntries(Object.keys(TOOLS()).map((k) => [k, () => ({ httpStatus: 429 })])) });
  try {
    await assert.rejects(limited.adapter.search(request(), {}), { code: 'rate_limited' });
    const n = limited.fake.calls.length;
    await assert.rejects(limited.adapter.search(request(), {}), { code: 'rate_limited' });
    assert.equal(limited.fake.calls.length, n);
  } finally { await limited.fake.close(); }
});

test('abort does not trip the cooldown or the cache; abort racing a 429 neither', async () => {
  for (const status of [null, 429]) {
    let slow = true;
    const tools = Object.fromEntries(Object.entries(TOOLS()).map(([k, f]) => [k, async (a) => {
      if (slow) { await new Promise((r) => setTimeout(r, 150)); if (status) return { httpStatus: status }; }
      return f(a);
    }]));
    const { fake, adapter } = await setup({ tools });
    try {
      const ctl = new AbortController();
      const p = adapter.search(request(), { signal: ctl.signal });
      setTimeout(() => ctl.abort(), 40);
      await assert.rejects(p, { code: 'aborted' });
      await new Promise((r) => setTimeout(r, 300));
      slow = false;
      const before = fake.toolCalls().length;
      const offers = await adapter.search(request(), {});
      assert.ok(fake.toolCalls().length > before);
      assert.ok(offers.length > 0);
    } finally { await fake.close(); }
  }
});

test('partial failure keeps the other kinds and logs the failed one', async () => {
  const { fake, adapter } = await setup({ tools: { ...TOOLS(), post_hotels_rates: () => ({ httpStatus: 500 }) } });
  try {
    const logs = [];
    const offers = await adapter.search(request(), { log: (m) => logs.push(m) });
    assert.deepEqual([...new Set(offers.map((o) => o.kind))].sort(), ['activity', 'flight']);
    assert.ok(logs.includes('nuitee: hotel search failed (upstream_unavailable, post_hotels_rates, 500)'));
  } finally { await fake.close(); }
});

test('a partial result is not cached: the failed kind is retried; empty lookups are retried', async () => {
  let hotelCalls = 0;
  const { fake, adapter } = await setup({ tools: { ...TOOLS(), post_hotels_rates: () => (++hotelCalls === 1 ? { httpStatus: 500 } : fx('hotels-rates')) } });
  try {
    const first = await adapter.search(request(), {});
    assert.ok(first.every((o) => o.kind !== 'hotel'));
    const second = await adapter.search(request(), {});
    assert.equal(hotelCalls, 2);
    assert.ok(second.some((o) => o.kind === 'hotel'));
  } finally { await fake.close(); }
  const none = await setup({ tools: { ...TOOLS(), get_data_places: () => ({ data: [] }) } });
  try {
    await none.adapter.search(request(), {});
    const posts = () => names(none.fake).filter((n) => n.startsWith('post_')).length;
    const before = posts();
    await none.adapter.search(request(), {});
    assert.equal(names(none.fake).filter((n) => n === 'get_data_places').length, 2);
    assert.ok(posts() > before);
  } finally { await none.fake.close(); }
});

test('unrecognised hotel shape gives no hotels and a log line', async () => {
  const { fake, adapter } = await setup({ tools: { ...TOOLS(), post_hotels_rates: () => ({ foo: 1 }) } });
  try {
    const logs = [];
    const offers = await adapter.search(request(), { log: (m) => logs.push(m) });
    assert.ok(offers.every((o) => o.kind !== 'hotel'));
    const line = logs.find((l) => l.startsWith('nuitee: unrecognised hotel response shape ('));
    assert.ok(line && line.includes('top: foo'), String(line));
  } finally { await fake.close(); }
});

test('the key never appears in logs, errors or offers', async () => {
  const logs = [];
  const { fake, adapter } = await setup({ tools: { ...TOOLS(), post_hotels_rates: () => ({ isError: true, text: `x ${KEY}` }) } });
  try {
    const offers = await adapter.search(request(), { log: (m) => logs.push(m) });
    assert.ok(![logs.join('\n'), JSON.stringify(offers)].some((s) => s.includes(KEY)));
  } finally { await fake.close(); }
  const bad = await setup({ requireKey: 'other' });
  try {
    await assert.rejects(bad.adapter.search(request(), {}), (e) => !String(e.message).includes(KEY));
  } finally { await bad.fake.close(); }
});

const quiet = { request: { destination: 'Lisbon', startDate: '2027-03-10' }, nights: 4 };

test('findList and describeShape: list lookup order, nested data, capped keys, sanitised names, no values', () => {
  assert.deepEqual(findList([1], ['data']), [1]);
  assert.deepEqual(findList({ items: [2], results: [3] }, ['results', 'items']), [3]);
  assert.deepEqual(findList({ data: { airports: [4] } }, ['airports']), [4]);
  assert.equal(findList({ data: 'x' }, ['data']), null);
  const wide = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, 'SECRET-VALUE']));
  wide['bad key!\n'] = 1;
  wide.list = [{ inner: 'SECRET-VALUE', obj: {} }];
  const shape = describeShape(wide);
  assert.match(shape, /…\(\+7\)/);
  assert.ok(!shape.includes('SECRET-VALUE'));
  assert.equal(describeShape({ data: [{ a: 1, b: [], c: {} }] }), 'top: data[]; item: a, b[], c{}');
  assert.equal(describeShape([{ x: 1 }]), 'top: array(1); item: x');
  assert.equal(describeShape({ ['x'.repeat(60) + '$%']: 1 }).split(';')[0], `top: ${'x'.repeat(40)}`);
  assert.match(describeShape({ 'a b': 1 }), /^top: a\?b;/);
  assert.equal(describeShape(null), 'top: -; item: -');
});

test('firstIata accepts data/airports/results/items lists and iataCode/iata/code/id fields', () => {
  assert.equal(firstIata({ data: [{ iataCode: 'FRA' }] }), 'FRA');
  assert.equal(firstIata({ airports: [{ iata: 'lis' }] }), 'LIS');
  assert.equal(firstIata({ results: [{ code: ' mad ' }] }), 'MAD');
  assert.equal(firstIata({ items: [{ id: 'BCN' }] }), 'BCN');
  assert.equal(firstIata([{ iata_code: 'AMS' }]), 'AMS');
  assert.equal(firstIata({ data: { airports: [{ iataCode: 'OPO' }] } }), 'OPO');
});

test('firstIata reads city-grouped airports[] and ignores numeric ids and non-3-letter codes', () => {
  assert.equal(firstIata({ data: [{ code: 'LON', airports: [{ iataCode: 'LHR' }] }] }), 'LON');
  assert.equal(firstIata({ data: [{ id: 12345, airports: [{ iataCode: 'LHR' }] }] }), 'LHR');
  assert.equal(firstIata({ data: [{ id: 123 }, { code: 'ABCD' }, { iataCode: 'F1A' }] }), null);
});

test('firstPlaceId accepts placeId/place_id/id and data/places/results lists', () => {
  assert.equal(firstPlaceId({ data: [{ placeId: 'p1' }] }), 'p1');
  assert.equal(firstPlaceId({ places: [{ place_id: 'p2' }] }), 'p2');
  assert.equal(firstPlaceId({ results: [{ id: 'p3' }] }), 'p3');
  assert.equal(firstPlaceId({ data: [{ id: 5 }, { placeId: '  ' }] }), null);
});

test('lookup parsers log the key structure, never values, when a non-empty payload yields nothing', () => {
  const logs = [];
  const log = (m) => logs.push(m);
  assert.equal(firstIata({ data: [{ name: 'SECRET-VALUE', weird: 1 }] }, { log, query: 'Frankfurt' }), null);
  assert.equal(firstPlaceId({ stuff: 'SECRET-VALUE' }, { log, query: 'Lisbon' }), null);
  assert.equal(firstIata({ data: [] }, { log, query: 'Nowhere' }), null);
  assert.equal(firstPlaceId(null, { log, query: 'Nowhere' }), null);
  assert.equal(logs[0], 'nuitee: no airport code in the get_data_flights_airports response for "Frankfurt" (top: data[]; item: name, weird)');
  assert.equal(logs[1], 'nuitee: no place id in the get_data_places response for "Lisbon" (top: stuff; item: -)');
  assert.equal(logs[2], 'nuitee: no airport found for "Nowhere"');
  assert.equal(logs[3], 'nuitee: no place found for "Nowhere"');
  assert.ok(!logs.join('\n').includes('SECRET-VALUE'));
  firstIata({ data: [] }, { log, query: 'x'.repeat(100) });
  assert.ok(logs[4].includes(`"${'x'.repeat(60)}"`) && !logs[4].includes('x'.repeat(61)));
});

test('parseFlightRates accepts offers/results lists, slices/itineraries/segments, object airports and carriers, totalPrice/amount-as-string', () => {
  const seg = { departureAirport: { iata: 'FRA' }, arrivalAirport: { code: 'LIS' }, airline: { name: 'TAP' }, departureAt: '2027-03-10T08:00', arrivalAt: '2027-03-10T10:00' };
  const cases = [
    { offers: [{ id: 'a', totalPrice: { total: '25.50', currencyCode: 'EUR' }, slices: [{ segments: [seg] }] }] },
    { results: [{ id: 'b', pricing: { value: 25.5, currency: 'EUR' }, itineraries: [{ segments: [seg] }] }] },
    { flights: [{ id: 'c', price: { amount: 25.5, currency: 'EUR' }, segments: [{ from: 'FRA', to: 'LIS', marketingCarrier: 'TAP' }] }] },
  ];
  for (const payload of cases) {
    const [o] = parseFlightRates(payload, quiet);
    assert.equal(o.price.amount, 25.5);
    assert.equal(o.details.from, 'FRA');
    assert.equal(o.details.to, 'LIS');
    assert.equal(o.details.carrier, 'TAP');
  }
  const [o] = parseFlightRates(cases[0], quiet);
  assert.equal(o.details.departAt, '2027-03-10T08:00');
  assert.equal(o.details.arriveAt, '2027-03-10T10:00');
});

test('parseExperiences accepts experiences/tours/products lists, name/code, lat/lon, fromPrice', () => {
  for (const key of ['experiences', 'tours', 'products']) {
    const [o] = parseExperiences({ [key]: [{ name: 'Walk', code: 'w1', fromPrice: { amount: 9, currency: 'EUR' }, location: { lat: 38.7, lon: -9.1 }, bookingUrl: 'https://example.test/w1' }] }, quiet);
    assert.equal(o.title, 'Walk');
    assert.equal(o.price.amount, 9);
    assert.deepEqual([o.location.lat, o.location.lon], [38.7, -9.1]);
    assert.equal(o.url, 'https://example.test/w1');
  }
  const [c] = parseExperiences({ data: [{ title: 'T', price: { amount: 1, currency: 'EUR' }, coordinates: { latitude: 1, longitude: 2 }, productUrl: 'https://example.test/p' }] }, quiet);
  assert.deepEqual([c.location.lat, c.location.lon, c.url], [1, 2, 'https://example.test/p']);
});

test('parseHotelRates accepts an embedded hotel object and a rates list', () => {
  const payload = { rates: [{ hotel: { id: 'h1', name: 'Embedded Inn' }, roomTypes: [{ offerRetailRate: { amount: '120', currency: 'EUR' } }] }] };
  const [o] = parseHotelRates(payload, quiet);
  assert.equal(o.title, 'Embedded Inn');
  assert.equal(o.price.amount, 120);
});

test('a non-empty list with no usable entries logs "no usable <kind>" with keys only', () => {
  const logs = [];
  const log = (m) => logs.push(m);
  assert.deepEqual(parseFlightRates({ data: [{ price: { amount: 1, currency: 'EUR' }, secret: 'SECRET-VALUE' }] }, { ...quiet, log }), []);
  assert.deepEqual(parseExperiences({ data: [{ nope: 'SECRET-VALUE' }] }, { ...quiet, log }), []);
  assert.deepEqual(parseExperiences({ data: [] }, { ...quiet, log }), []);
  assert.equal(logs[0], 'nuitee: no usable flight in 1 result(s) (top: data[]; item: price{}, secret)');
  assert.equal(logs[1], 'nuitee: no usable activity in 1 result(s) (top: data[]; item: nope)');
  assert.equal(logs.length, 2);
  assert.ok(!logs.join('').includes('SECRET-VALUE'));
  const unpriced = [];
  parseExperiences({ data: [{ title: 'T' }] }, { ...quiet, log: (m) => unpriced.push(m) });
  assert.deepEqual(unpriced, ['nuitee: 1 activity result(s) had no usable price']);
});

test('an empty airport lookup is retried on the next identical search and logs which side failed', async () => {
  const { fake, adapter } = await setup({ tools: { ...TOOLS(), get_data_flights_airports: () => ({ data: [] }) } });
  try {
    const logs = [];
    const first = await adapter.search(request(), { log: (m) => logs.push(m) });
    assert.ok(first.every((o) => o.kind !== 'flight'));
    assert.ok(logs.includes('nuitee: no airport found for the trip (origin and destination); flights skipped'), logs.join('\n'));
    await adapter.search(request(), {});
    assert.equal(names(fake).filter((n) => n === 'get_data_flights_airports').length, 4);
  } finally { await fake.close(); }
  const side = await setup({ tools: { ...TOOLS(), get_data_flights_airports: (a) => (a.q === 'Lisbon' ? fx('airports') : { data: [] }) } });
  try {
    const logs = [];
    await side.adapter.search(request(), { log: (m) => logs.push(m) });
    assert.ok(logs.includes('nuitee: no airport found for the trip (origin); flights skipped'));
  } finally { await side.fake.close(); }
});

test('a failed lookup (HTTP 500) is not cached', async () => {
  let n = 0;
  const { fake, adapter } = await setup({ tools: { ...TOOLS(), get_data_flights_airports: (a) => (++n === 1 ? { httpStatus: 500 } : a.q === 'Lisbon' ? { data: [{ iataCode: 'LIS' }] } : fx('airports')) } });
  try {
    const first = await adapter.search(request(), {});
    assert.ok(first.every((o) => o.kind !== 'flight'));
    const second = await adapter.search(request(), {});
    assert.ok(second.some((o) => o.kind === 'flight'));
  } finally { await fake.close(); }
});

test('exported arg builders produce the same arguments the adapter sends', async () => {
  const { fake, adapter } = await setup();
  try {
    await adapter.search(request(), {});
    const sent = (name) => fake.toolCalls().find((c) => c.name === name).args;
    const ages = [CHILD_AGE];
    assert.deepEqual(sent('get_data_flights_airports'), airportArgs('Frankfurt'));
    assert.deepEqual(sent('get_data_places'), placeArgs('Lisbon'));
    assert.deepEqual(sent('post_hotels_rates'), hotelRatesArgs({
      placeId: sent('post_hotels_rates').placeId, adults: 2, ages, currency: 'EUR', guestNationality: 'DE', checkin: '2027-03-10', checkout: '2027-03-14',
    }));
    assert.deepEqual(sent('post_flights_rates'), flightRatesArgs({
      origin: 'FRA', destination: 'LIS', startDate: '2027-03-10', endDate: '2027-03-14', adults: 2, children: 1, ages, currency: 'EUR',
    }));
    assert.deepEqual(sent('search_experience_tours'), experienceArgs({ destination: 'Lisbon', startDate: '2027-03-10', endDate: '2027-03-14' }));
    assert.equal(flightRatesArgs({ origin: 'A', destination: 'B', startDate: '2027-03-10', endDate: '2027-03-10', adults: 1, children: 0, ages: [], currency: 'EUR' }).legs.length, 1);
  } finally { await fake.close(); }
});

const SAND = 'sand_TEST-NOT-REAL';
const unauthorizedActivities = () => ({ ...TOOLS(), search_experience_tours: () => ({ isError: true, text: 'Error: API request failed: 401 \n{}' }) });
const withKey = async (key, tools) => {
  const fake = await startFakeMcp({ tools });
  return { fake, adapter: createNuiteeAdapter({ env: { NUITEE_API_KEY: key }, clientOptions: { endpoint: fake.url } }) };
};

test('an unauthorized activity call logs the tool and status, and a sand_ key adds the sandbox hint', async () => {
  const { fake, adapter } = await withKey(SAND, unauthorizedActivities());
  try {
    const logs = [];
    await adapter.search(request(), { log: (m) => logs.push(m) });
    assert.ok(logs.includes('nuitee: activity search failed (unauthorized, search_experience_tours, 401)'), logs.join('\n'));
    assert.ok(logs.some((l) => /sandbox key \(sand_…\); it may not include search_experience_tours/.test(l)));
    assert.ok(!logs.join('\n').includes('TEST-NOT-REAL'));
  } finally { await fake.close(); }
});

test('a non-sandbox key gets no sandbox hint', async () => {
  const { fake, adapter } = await withKey(KEY, unauthorizedActivities());
  try {
    const logs = [];
    await adapter.search(request(), { log: (m) => logs.push(m) });
    assert.ok(logs.some((l) => l.includes('activity search failed (unauthorized, search_experience_tours, 401)')));
    assert.ok(!logs.some((l) => /sandbox/.test(l)));
  } finally { await fake.close(); }
});

test('all kinds unauthorized with a sand_ key rejects with hint sandbox_key; without sand_ no hint', async () => {
  const allBad = Object.fromEntries(Object.keys(TOOLS()).map((k) => [k, () => ({ isError: true, text: 'Error: API request failed: 401 \n{}' })]));
  const sand = await withKey(SAND, allBad);
  try {
    await assert.rejects(sand.adapter.search(request(), {}), (e) => e.code === 'unauthorized' && e.hint === 'sandbox_key' && !e.message.includes('TEST-NOT-REAL'));
  } finally { await sand.fake.close(); }
  const plain = await withKey(KEY, allBad);
  try {
    await assert.rejects(plain.adapter.search(request(), {}), (e) => e.code === 'unauthorized' && e.hint === undefined);
  } finally { await plain.fake.close(); }
});

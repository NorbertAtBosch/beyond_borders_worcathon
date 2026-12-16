import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNuiteeAdapter } from '../../server/search/real/nuitee.mjs';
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
    assert.ok(logs.includes('nuitee: hotel search failed (upstream_unavailable)'));
  } finally { await fake.close(); }
});

test('a partial result is not cached: the failed kind is retried; unknown lookups are cached', async () => {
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
    await none.adapter.search(request({ startDate: '2027-04-01', endDate: '2027-04-05' }), {});
    assert.equal(names(none.fake).filter((n) => n === 'get_data_places').length, 1);
  } finally { await none.fake.close(); }
});

test('unrecognised hotel shape gives no hotels and a log line', async () => {
  const { fake, adapter } = await setup({ tools: { ...TOOLS(), post_hotels_rates: () => ({ foo: 1 }) } });
  try {
    const logs = [];
    const offers = await adapter.search(request(), { log: (m) => logs.push(m) });
    assert.ok(offers.every((o) => o.kind !== 'hotel'));
    assert.ok(logs.includes('nuitee: unrecognised hotel response shape'));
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

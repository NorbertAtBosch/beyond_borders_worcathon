import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startServer } from '../../server/app.mjs';
import { createFixtureAdapter } from '../../server/search/fixtureAdapter.mjs';
import { createNuiteeAdapter } from '../../server/search/real/nuitee.mjs';
import { startFakeMcp } from '../helpers/fakeMcpServer.mjs';

process.env.TRAVEL_PROVIDERS = 'fixture';
const KEY = 'test-key-NOT-REAL-123';
const fx = (n) => JSON.parse(readFileSync(new URL(`../fixtures/nuitee/${n}.json`, import.meta.url), 'utf8'));
const request = { destination: 'Lisbon', origin: 'FRA', startDate: '2027-03-10', endDate: '2027-03-14', travellers: { adults: 2, children: 1 }, interests: [] };

async function search(env) {
  const fake = await startFakeMcp({
    requireKey: KEY,
    tools: {
      get_data_places: () => fx('places'), get_data_flights_airports: () => ({ data: [{ iataCode: 'LIS' }] }), post_hotels_rates: () => fx('hotels-rates'),
      post_flights_rates: () => fx('flights-rates'), search_experience_tours: () => fx('experiences'),
    },
  });
  const adapter = createNuiteeAdapter({ env, clientOptions: { endpoint: fake.url } });
  const srv = await startServer(0, { adapters: [adapter], fallback: createFixtureAdapter() });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/search`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request }),
    });
    assert.equal(res.status, 200);
    return { text: await res.text(), calls: fake.calls.length };
  } finally {
    await new Promise((r) => srv.close(r));
    await fake.close();
  }
}

test('/api/search with a key returns real-shaped offers of all kinds and no sample data', async () => {
  const { text } = await search({ NUITEE_API_KEY: KEY });
  const body = JSON.parse(text);
  assert.deepEqual(body.errors, []);
  assert.equal(body.fallback, null);
  assert.deepEqual([...new Set(body.offers.map((o) => o.kind))].sort(), ['activity', 'flight', 'hotel']);
  assert.ok(body.offers.some((o) => o.kind === 'hotel' && Number.isFinite(o.location.lat) && Number.isFinite(o.location.lon)));
  assert.ok(body.offers.some((o) => o.kind === 'activity' && Number.isFinite(o.location.lat)));
  assert.ok(!text.includes(KEY));
});

test('/api/search without a key reports missing_api_key and falls back to sample data', async () => {
  const { text, calls } = await search({});
  const body = JSON.parse(text);
  assert.equal(calls, 0);
  assert.equal(body.errors[0].code, 'missing_api_key');
  assert.equal(body.errors[0].label, 'Nuitee Connect');
  assert.equal(body.fallback.reasons[0].code, 'missing_api_key');
  assert.ok(body.offers.length > 0 && body.offers.every((o) => o.details.sampleData === true));
});

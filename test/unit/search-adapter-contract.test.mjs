import test from 'node:test';
import assert from 'node:assert/strict';
import { runAdapterContract } from '../helpers/adapterContract.mjs';
import { createFixtureAdapter } from '../../server/search/fixtureAdapter.mjs';
import { assertOffer } from '../../server/search/SearchAdapter.mjs';

test('fixture adapter satisfies the adapter contract', async () => {
  const offers = await runAdapterContract(createFixtureAdapter(), {
    destination: 'Barcelona', startDate: '2026-07-01', endDate: '2026-07-05', travellers: { adults: 2, children: 0 }, interests: [],
  });
  assert.ok(offers.length > 0);
});

test('assertOffer names the bad field', () => {
  assert.throws(() => assertOffer({ id: 'a', providerId: 'p', kind: 'flight', title: 't', price: { amount: 'x', currency: 'EUR' }, details: {} }), /offer\.price\.amount/);
});

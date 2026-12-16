import assert from 'node:assert/strict';
import { assertOffer, assertSearchAdapter } from '../../server/search/SearchAdapter.mjs';

/**
 * Shared contract any SearchAdapter must satisfy.
 * @param {import('../../server/search/SearchAdapter.mjs').SearchAdapter} adapter
 * @param {object} sampleRequest a TripRequest the adapter can answer
 */
export async function runAdapterContract(adapter, sampleRequest) {
  assertSearchAdapter(adapter);
  const ctl = new AbortController();
  const offers = await adapter.search(sampleRequest, { signal: ctl.signal, log: () => {} });
  assert.ok(Array.isArray(offers), 'search() must resolve to an array');
  const ids = new Set();
  for (const offer of offers) {
    assertOffer(offer);
    assert.equal(offer.providerId, adapter.id, `offer ${offer.id}: providerId must equal adapter.id`);
    assert.ok(adapter.kinds.includes(offer.kind), `offer ${offer.id}: kind ${offer.kind} not declared in adapter.kinds`);
    assert.ok(!ids.has(offer.id), `duplicate offer id ${offer.id}`);
    ids.add(offer.id);
  }
  return offers;
}

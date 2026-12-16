import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry, searchWithFallback } from '../../server/search/registry.mjs';

const offer = (kind, providerId, extra = {}) => ({ id: `${providerId}-${kind}`, providerId, kind, title: 't', price: { amount: 1, currency: 'EUR' }, details: extra });
const real = (id, kinds, search) => ({ id, label: `L-${id}`, kinds, search });
const fixture = (searchImpl) => ({
  id: 'fixture', label: 'Sample data (offline)', kinds: ['flight', 'hotel', 'activity'],
  search: searchImpl ?? (async () => [offer('flight', 'fixture'), offer('hotel', 'fixture'), offer('activity', 'fixture')]),
});
const fail = (code) => async () => { throw Object.assign(new Error('x'), { code }); };

test('failed flight provider: fixture flights added, labelled, with reasons', async () => {
  const reg = createRegistry([real('gf', ['flight'], fail('consent_required'))]);
  const r = await searchWithFallback(reg, {}, { fallback: fixture() });
  assert.deepEqual(r.offers.map((o) => o.kind), ['flight']);
  assert.equal(r.offers[0].details.sampleData, true);
  assert.match(r.offers[0].details.attribution, /Sample data/);
  assert.deepEqual(r.fallback.kinds, ['flight']);
  assert.equal(r.fallback.label, 'Sample data (offline)');
  assert.deepEqual(r.fallback.reasons, [{ providerId: 'gf', label: 'L-gf', code: 'consent_required' }]);
  assert.equal(r.errors.length, 1);
});

test('empty result fills that kind with empty reasons; kinds with real offers are not filled', async () => {
  const reg = createRegistry([
    real('gf', ['flight'], async () => []),
    real('ta', ['hotel'], async () => [offer('hotel', 'ta')]),
  ]);
  const r = await searchWithFallback(reg, {}, { fallback: fixture() });
  assert.deepEqual(r.fallback.kinds, ['flight']);
  assert.deepEqual(r.fallback.reasons, []);
  assert.deepEqual(r.offers.map((o) => o.providerId).sort(), ['fixture', 'ta']);
});

test('no fallback when everything served has offers or fixture is the provider', async () => {
  const ok = createRegistry([real('ta', ['hotel'], async () => [offer('hotel', 'ta')])]);
  assert.equal((await searchWithFallback(ok, {}, { fallback: fixture() })).fallback, null);
  const onlyFixture = createRegistry([fixture(async () => [])]);
  assert.equal((await searchWithFallback(onlyFixture, {}, { fallback: fixture() })).fallback, null);
});

test('a throwing fallback never fails the search', async () => {
  const logs = [];
  const reg = createRegistry([real('gf', ['flight'], fail('blocked'))]);
  const r = await searchWithFallback(reg, {}, { fallback: fixture(async () => { throw new Error('bad'); }), log: (m) => logs.push(m) });
  assert.equal(r.fallback, null);
  assert.equal(r.errors.length, 1);
  assert.equal(logs.length, 1);
});

test('fallback null: response fallback null and errors intact', async () => {
  const reg = createRegistry([real('gf', ['flight'], fail('blocked'))]);
  const r = await searchWithFallback(reg, {});
  assert.equal(r.fallback, null);
  assert.deepEqual(r.offers, []);
  assert.equal(r.errors[0].label, 'L-gf');
});

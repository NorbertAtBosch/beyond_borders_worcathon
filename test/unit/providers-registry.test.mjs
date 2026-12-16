import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTER_FACTORIES, loadAdapters, loadFallback, createRegistry, searchAll } from '../../server/search/registry.mjs';
import { REAL_PROVIDER_FACTORIES } from '../../server/search/real/index.mjs';
import { assertSearchAdapter } from '../../server/search/SearchAdapter.mjs';

test('loadAdapters returns fixture and wikivoyage when configured', () => {
  const adapters = loadAdapters({ TRAVEL_PROVIDERS: 'fixture,wikivoyage' });
  assert.deepEqual(adapters.map((a) => a.id), ['fixture', 'wikivoyage']);
  for (const a of adapters) assertSearchAdapter(a);
});

test('default env returns google-flights and tripadvisor', () => {
  assert.deepEqual(loadAdapters({}).map((a) => a.id), ['google-flights', 'tripadvisor']);
});

test('wikivoyage still selectable', () => {
  assert.deepEqual(loadAdapters({ TRAVEL_PROVIDERS: 'wikivoyage' }).map((a) => a.id), ['wikivoyage']);
});

test('loadFallback: fixture by default, null when fixture configured or TRAVEL_FALLBACK=none, throws on unknown', () => {
  assert.equal(loadFallback({}).id, 'fixture');
  assert.equal(loadFallback({ TRAVEL_PROVIDERS: 'fixture,wikivoyage' }), null);
  assert.equal(loadFallback({ TRAVEL_FALLBACK: 'none' }), null);
  assert.throws(() => loadFallback({ TRAVEL_FALLBACK: 'x' }), { message: "Unknown TRAVEL_FALLBACK 'x'. Use fixture or none." });
});

test('searchAll error entries carry the adapter label', async () => {
  const reg = createRegistry([{ id: 'p', label: 'Provider P', kinds: ['hotel'], search: async () => { throw new Error('x'); } }]);
  const r = await searchAll(reg, {});
  assert.equal(r.errors[0].label, 'Provider P');
});

test('unknown provider id still throws', () => {
  assert.throws(() => loadAdapters({ TRAVEL_PROVIDERS: 'nope' }), /Unknown provider 'nope'/);
});

test('consent_required code from an adapter surfaces in errors', async () => {
  const reg = createRegistry([{
    id: 'walled', label: 'walled', kinds: ['activity'],
    search: async () => { throw Object.assign(new Error('consent wall'), { code: 'consent_required' }); },
  }]);
  const r = await searchAll(reg, {});
  assert.deepEqual(r.errors.map((e) => [e.providerId, e.code]), [['walled', 'consent_required']]);
});

test('ADAPTER_FACTORIES includes every real provider factory', () => {
  for (const key of Object.keys(REAL_PROVIDER_FACTORIES)) assert.ok(Object.hasOwn(ADAPTER_FACTORIES, key), key);
  assert.ok(Object.hasOwn(ADAPTER_FACTORIES, 'fixture'));
  for (const id of ['wikivoyage', 'google-flights', 'tripadvisor']) assert.ok(Object.hasOwn(ADAPTER_FACTORIES, id), id);
});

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

test('default env returns only nuitee', () => {
  assert.deepEqual(loadAdapters({}).map((a) => a.id), ['nuitee']);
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
  for (const id of ['wikivoyage', 'google-flights', 'tripadvisor', 'nuitee']) assert.ok(Object.hasOwn(ADAPTER_FACTORIES, id), id);
});

test('nuitee without a key: error surfaces and the sample fallback fills every kind', async () => {
  const { searchWithFallback } = await import('../../server/search/registry.mjs');
  const { createNuiteeAdapter } = await import('../../server/search/real/nuitee.mjs');
  const { createFixtureAdapter } = await import('../../server/search/fixtureAdapter.mjs');
  const request = { destination: 'Lisbon', origin: 'Frankfurt', startDate: '2027-05-01', endDate: '2027-05-05', travellers: { adults: 1, children: 0 }, interests: [] };
  const r = await searchWithFallback(createRegistry([createNuiteeAdapter({ env: {} })]), request, { fallback: createFixtureAdapter() });
  assert.equal(r.errors[0].code, 'missing_api_key');
  assert.deepEqual([...r.fallback.kinds].sort(), ['activity', 'flight', 'hotel']);
  assert.equal(r.fallback.reasons[0].code, 'missing_api_key');
});

test('searchAll forwards a whitelisted error hint and drops malformed ones', async () => {
  const failing = (id, hint) => ({ id, label: id, kinds: ['hotel'], search: async () => { throw Object.assign(new Error('x'), { code: 'unauthorized', hint }); } });
  const reg = createRegistry([failing('a', 'sandbox_key'), failing('b', 'Bad Hint!'), failing('c', 42), failing('d', undefined)]);
  const r = await searchAll(reg, {});
  const by = Object.fromEntries(r.errors.map((e) => [e.providerId, e]));
  assert.equal(by.a.hint, 'sandbox_key');
  for (const id of ['b', 'c', 'd']) assert.ok(!('hint' in by[id]), id);
});

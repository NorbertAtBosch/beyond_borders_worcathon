import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTER_FACTORIES, loadAdapters, createRegistry, searchAll } from '../../server/search/registry.mjs';
import { REAL_PROVIDER_FACTORIES } from '../../server/search/real/index.mjs';
import { assertSearchAdapter } from '../../server/search/SearchAdapter.mjs';

test('loadAdapters returns fixture and wikivoyage when configured', () => {
  const adapters = loadAdapters({ TRAVEL_PROVIDERS: 'fixture,wikivoyage' });
  assert.deepEqual(adapters.map((a) => a.id), ['fixture', 'wikivoyage']);
  for (const a of adapters) assertSearchAdapter(a);
});

test('default env still returns only fixture', () => {
  assert.deepEqual(loadAdapters({}).map((a) => a.id), ['fixture']);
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
});

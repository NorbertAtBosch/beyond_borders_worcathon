import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry, searchAll, loadAdapters } from '../../server/search/registry.mjs';

const offer = (id, providerId) => ({ id, providerId, kind: 'activity', title: 't', price: { amount: 1, currency: 'EUR' }, details: {} });
const adapter = (id, search) => ({ id, label: id, kinds: ['activity'], search });

test('one failing adapter does not fail the others', async () => {
  const reg = createRegistry([
    adapter('ok', async () => [offer('a', 'ok')]),
    adapter('bad', async () => { throw new Error('boom'); }),
    adapter('coded', async () => { throw Object.assign(new Error('nope'), { code: 'blocked' }); }),
  ]);
  const r = await searchAll(reg, {});
  assert.equal(r.offers.length, 1);
  assert.deepEqual(r.errors.map((e) => [e.providerId, e.code]).sort(), [['bad', 'adapter_failed'], ['coded', 'blocked']]);
});

test('slow adapter times out', async () => {
  const reg = createRegistry([adapter('slow', () => new Promise(() => {}))]);
  const r = await searchAll(reg, {}, { timeoutMs: 30 });
  assert.equal(r.errors[0].code, 'adapter_timeout');
});

test('invalid offers are dropped and logged', async () => {
  const logs = [];
  const reg = createRegistry([adapter('x', async () => [offer('a', 'x'), { id: 'b' }])]);
  const r = await searchAll(reg, {}, { log: (m) => logs.push(m) });
  assert.equal(r.offers.length, 1);
  assert.equal(logs.length, 1);
});

test('unknown provider message lists known ids', () => {
  assert.throws(() => loadAdapters({ TRAVEL_PROVIDERS: 'nope' }), { message: "Unknown provider 'nope'. Known: fixture, wikivoyage, google-flights, tripadvisor, nuitee" });
  assert.equal(loadAdapters({})[0].id, 'nuitee');
});

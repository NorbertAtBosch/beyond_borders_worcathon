import test from 'node:test';
import assert from 'node:assert/strict';
import { notifyTripBooked, fillFacts, resumePendingFacts } from '../../web/notifyBooking.js';
import { loadNotifications, notify } from '../../web/store/notifications.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

const request = { destination: 'Lisbon', startDate: '2026-05-01', endDate: '2026-05-05' };
const booking = { reference: 'SIM-ABC123' };
const tick = () => new Promise((r) => setImmediate(r));

test('notifyTripBooked creates a simulated \'Trip booked\' item with destination, dates and SIM- reference, pending facts', () => {
  const storage = memStorage();
  const item = notifyTripBooked({ request, booking }, { fetchFacts: () => new Promise(() => {}), storage });
  assert.equal(item.title, 'Trip booked');
  assert.equal(item.kind, 'booking');
  assert.equal(item.simulated, true);
  assert.equal(item.factsState, 'pending');
  assert.deepEqual(item.subject, { destination: 'Lisbon', startDate: '2026-05-01' });
  assert.equal(item.body, 'Lisbon · 2026-05-01 – 2026-05-05 · SIM-ABC123 · Simulated – no real booking was made');
  assert.equal(loadNotifications(storage).length, 1);
});

test('notifyTripBooked never throws', () => {
  assert.equal(notifyTripBooked(null, { storage: memStorage() }), null);
});

test('fillFacts fills facts in place by id on success', async () => {
  const storage = memStorage();
  const item = notify({ title: 'T', factsPending: true, subject: { destination: 'Lisbon', startDate: null } }, storage);
  const src = { title: 'Lisbon', url: 'https://en.wikipedia.org/wiki/Lisbon' };
  await fillFacts(item.id, item.subject, {
    storage,
    fetchFacts: async (subject, { signal }) => {
      assert.ok(signal);
      return { facts: ['a', 'b', 'c', 'd', 'e', 'f'], source: src };
    },
  });
  const [got] = loadNotifications(storage);
  assert.equal(got.factsState, 'ready');
  assert.equal(got.facts.length, 5);
  assert.deepEqual(got.factsSource, src);
});

test('fillFacts marks failed on rejection and never rejects', async () => {
  const storage = memStorage();
  const item = notify({ title: 'T', factsPending: true, subject: { destination: 'X', startDate: null } }, storage);
  await fillFacts(item.id, item.subject, { storage, fetchFacts: async () => { throw new Error('boom'); } });
  assert.equal(loadNotifications(storage)[0].factsState, 'failed');
});

test('resumePendingFacts refetches pending items once per load', async () => {
  const storage = memStorage();
  const item = notify({ title: 'T', factsPending: true, subject: { destination: 'X', startDate: null } }, storage);
  notify({ title: 'No subject', factsPending: true }, storage);
  let calls = 0;
  const fetchFacts = async () => { calls += 1; return { facts: ['one'] }; };
  resumePendingFacts({ fetchFacts, storage });
  resumePendingFacts({ fetchFacts, storage });
  await tick();
  await tick();
  assert.equal(calls, 1);
  const got = loadNotifications(storage).find((i) => i.id === item.id);
  assert.equal(got.factsState, 'ready');
});

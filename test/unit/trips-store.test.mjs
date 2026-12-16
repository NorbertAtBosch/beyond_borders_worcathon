import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadTrips, saveTrip, deleteTrip, getTrip, takeStoreNotice, StoreError,
} from '../../web/store/trips.js';

function memoryStorage({ quota = false } = {}) {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
      if (quota) {
        const e = new Error('full');
        e.name = 'QuotaExceededError';
        throw e;
      }
      m.set(k, String(v));
    },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    _keys: () => [...m.keys()],
  };
}

const trip = (start, extra = {}) => ({
  status: 'draft',
  title: `Trip ${start}`,
  request: { destination: 'Lisbon', startDate: start, endDate: '2027-01-30', travellers: { adults: 1, children: 0 }, interests: [] },
  offers: [],
  ...extra,
});

test('round-trip assigns id and savedAt, get returns it', () => {
  const s = memoryStorage();
  const saved = saveTrip(trip('2027-01-10'), s);
  assert.ok(saved.id);
  assert.ok(saved.savedAt);
  assert.deepEqual(getTrip(saved.id, s), saved);
  assert.equal(getTrip('nope', s), null);
});

test('upsert by id keeps one entry', () => {
  const s = memoryStorage();
  const a = saveTrip(trip('2027-01-10'), s);
  saveTrip({ ...a, title: 'Renamed' }, s);
  const all = loadTrips(s);
  assert.equal(all.length, 1);
  assert.equal(all[0].title, 'Renamed');
});

test('delete removes the trip', () => {
  const s = memoryStorage();
  const a = saveTrip(trip('2027-01-10'), s);
  saveTrip(trip('2027-02-10'), s);
  deleteTrip(a.id, s);
  assert.equal(loadTrips(s).length, 1);
  assert.equal(getTrip(a.id, s), null);
});

test('loadTrips sorts by startDate ascending', () => {
  const s = memoryStorage();
  saveTrip(trip('2027-03-01'), s);
  saveTrip(trip('2027-01-01'), s);
  saveTrip(trip('2027-02-01'), s);
  assert.deepEqual(loadTrips(s).map((t) => t.request.startDate), ['2027-01-01', '2027-02-01', '2027-03-01']);
});

test('corrupt data is moved aside and notice set once', () => {
  const s = memoryStorage();
  s.setItem('bb.trips.v1', '{not json');
  assert.deepEqual(loadTrips(s), []);
  assert.equal(takeStoreNotice(), 'Saved trips could not be read and were reset.');
  assert.equal(takeStoreNotice(), null);
  assert.equal(s.getItem('bb.trips.v1'), null);
  const aside = s._keys().filter((k) => k.startsWith('bb.trips.v1.corrupt-'));
  assert.equal(aside.length, 1);
  assert.equal(s.getItem(aside[0]), '{not json');
});

test('unknown version is moved aside', () => {
  const s = memoryStorage();
  s.setItem('bb.trips.v1', JSON.stringify({ version: 2, trips: [] }));
  assert.deepEqual(loadTrips(s), []);
  assert.ok(takeStoreNotice());
  assert.equal(s._keys().filter((k) => k.includes('.corrupt-')).length, 1);
});

test('quota error becomes StoreError', () => {
  const s = memoryStorage({ quota: true });
  assert.throws(() => saveTrip(trip('2027-01-10'), s), (e) => {
    assert.ok(e instanceof StoreError);
    assert.equal(e.message, 'Could not save: browser storage is full.');
    return true;
  });
});

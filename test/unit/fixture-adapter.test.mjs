import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixtureAdapter } from '../../server/search/fixtureAdapter.mjs';

const req = (over = {}) => ({
  destination: 'Lisbon',
  startDate: '2026-05-04',
  endDate: '2026-05-09',
  travellers: { adults: 1, children: 0 },
  interests: [],
  ...over,
});

test('Lisbon returns flights, hotels and activities', async () => {
  const offers = await createFixtureAdapter().search(req());
  for (const kind of ['flight', 'hotel', 'activity']) assert.ok(offers.some((o) => o.kind === kind), kind);
});

test('alias and accents match case-insensitively', async () => {
  const a = createFixtureAdapter();
  assert.ok((await a.search(req({ destination: 'LISBOA' }))).length > 0);
  assert.ok((await a.search(req({ destination: 'Wíen' }))).length > 0);
});

test('dates shift onto the request and hotel nights follow it', async () => {
  const offers = await createFixtureAdapter().search(req());
  const hotel = offers.find((o) => o.kind === 'hotel');
  assert.equal(hotel.details.checkIn, '2026-05-04');
  assert.equal(hotel.details.checkOut, '2026-05-09');
  assert.equal(hotel.details.nights, 5);
  assert.ok(offers.find((o) => o.kind === 'flight').details.departAt.startsWith('2026-05-04'));
  for (const o of offers.filter((o) => o.kind === 'activity' && o.details.date)) {
    assert.ok(o.details.date >= '2026-05-04' && o.details.date <= '2026-05-09', o.details.date);
  }
});

test('flight prices scale with travellers', async () => {
  const a = createFixtureAdapter();
  const one = (await a.search(req())).find((o) => o.kind === 'flight');
  const three = (await a.search(req({ travellers: { adults: 2, children: 1 } }))).find((o) => o.id === one.id);
  assert.equal(three.price.amount, one.price.amount * 3);
});

test('unknown destination gives []', async () => {
  assert.deepEqual(await createFixtureAdapter().search(req({ destination: 'Atlantis' })), []);
});

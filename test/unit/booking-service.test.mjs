import test from 'node:test';
import assert from 'node:assert/strict';
import { createBookingService } from '../../server/booking/bookingService.mjs';

const request = {
  destination: 'Lisbon', startDate: '2026-05-01', endDate: '2026-05-05',
  travellers: { adults: 2, children: 0 }, interests: [],
};
const offer = (id, kind, amount, currency = 'EUR') => ({
  id, providerId: 'fixture', kind, title: `${kind} ${id}`, price: { amount, currency }, details: {},
});
const trip = (offers) => ({ request, offers });

test('confirm without prepare fails with confirmation_required', () => {
  const svc = createBookingService();
  assert.throws(() => svc.confirm('nope'), { code: 'confirmation_required', status: 409 });
});

test('token is single use', () => {
  const svc = createBookingService();
  const { confirmToken } = svc.prepare(trip([offer('a', 'flight', 100)]));
  assert.equal(svc.confirm(confirmToken).booking.simulated, true);
  assert.throws(() => svc.confirm(confirmToken), { code: 'confirmation_required' });
});

test('token expires after ttl', () => {
  let t = 1000;
  const svc = createBookingService({ now: () => t, ttlMs: 600000 });
  const { confirmToken, expiresAt } = svc.prepare(trip([offer('a', 'hotel', 50)]));
  assert.equal(expiresAt, new Date(1000 + 600000).toISOString());
  t += 600001;
  assert.throws(() => svc.confirm(confirmToken), { code: 'confirmation_required' });
});

test('totals are grouped by currency without conversion', () => {
  const svc = createBookingService();
  const { summary } = svc.prepare(trip([
    offer('a', 'flight', 100.5), offer('b', 'hotel', 200, 'USD'), offer('c', 'activity', 20), offer('d', 'activity', 5),
  ]));
  assert.deepEqual(summary.totals, [{ currency: 'EUR', amount: 125.5 }, { currency: 'USD', amount: 200 }]);
  assert.equal(summary.lines.length, 4);
});

test('confirmed booking has a BB- reference and keeps the simulated flag', () => {
  const svc = createBookingService();
  const { confirmToken } = svc.prepare(trip([offer('a', 'flight', 10)]));
  const { booking } = svc.confirm(confirmToken);
  assert.match(booking.reference, /^BB-[A-Z0-9]{6}$/);
  assert.equal(booking.simulated, true);
  assert.ok(booking.createdAt);
  assert.deepEqual(booking.totals, [{ currency: 'EUR', amount: 10 }]);
});

test('invalid trips are rejected with bad_request', () => {
  const svc = createBookingService();
  assert.throws(() => svc.prepare(null), { code: 'bad_request' });
  assert.throws(() => svc.prepare(trip([])), { code: 'bad_request' });
  assert.throws(() => svc.prepare(trip([offer('a', 'flight', 1), offer('b', 'flight', 1)])), { code: 'bad_request' });
  assert.throws(() => svc.prepare(trip([offer('a', 'hotel', 1), offer('b', 'hotel', 1)])), { code: 'bad_request' });
  assert.throws(() => svc.prepare(trip([offer('a', 'car', 1)])), { code: 'bad_request' });
  assert.throws(() => svc.prepare(trip([offer('a', 'flight', -1)])), { code: 'bad_request' });
  assert.throws(() => svc.prepare(trip([{ ...offer('a', 'flight', 1), price: { amount: 1 } }])), { code: 'bad_request' });
  assert.throws(() => svc.prepare({ request: {}, offers: [offer('a', 'flight', 1)] }), { code: 'bad_request' });
});

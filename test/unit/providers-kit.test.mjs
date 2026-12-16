import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePrice, makeOfferId, buildOffer, createThrottle, createCache, throwIfAborted,
} from '../../server/search/real/kit.mjs';
import { assertOffer } from '../../server/search/SearchAdapter.mjs';

test('parsePrice handles common formats', () => {
  const cases = [
    ['€12', 12, 'EUR'], ['12 EUR', 12, 'EUR'], ['EUR 12.50', 12.5, 'EUR'],
    ['$5-10', 5, 'USD'], ['US$8', 8, 'USD'], ['£3', 3, 'GBP'],
    ['1.234,50 €', 1234.5, 'EUR'], ['$1,234.50', 1234.5, 'USD'], ['12,5 EUR', 12.5, 'EUR'],
  ];
  for (const [text, amount, currency] of cases) {
    assert.deepEqual(parsePrice(text), { amount, currency }, text);
  }
});

test('parsePrice prefers the amount next to the currency and ignores "free" when an amount exists', () => {
  assert.deepEqual(parsePrice('€6 & free for kids'), { amount: 6, currency: 'EUR' });
  assert.deepEqual(parsePrice('Free on Sundays, otherwise €10'), { amount: 10, currency: 'EUR' });
  assert.deepEqual(parsePrice('€10 (free under 12)'), { amount: 10, currency: 'EUR' });
  assert.deepEqual(parsePrice('Open 9-17, €10'), { amount: 10, currency: 'EUR' });
  assert.deepEqual(parsePrice('ATM nearby, 5 USD'), { amount: 5, currency: 'USD' });
});

test('parsePrice maps the Kč sign to CZK', () => {
  assert.deepEqual(parsePrice('2700 Kč'), { amount: 2700, currency: 'CZK' });
  assert.deepEqual(parsePrice('450 Kč per person'), { amount: 450, currency: 'CZK' });
});

test('parsePrice free only when text says so', () => {
  assert.equal(parsePrice('free').amount, 0);
  assert.equal(parsePrice('Gratis').amount, 0);
  assert.equal(parsePrice('0'), null);
});

test('parsePrice returns null for unparseable input', () => {
  for (const t of ['', '   ', 'varies', '12', null, undefined, 42]) assert.equal(parsePrice(t), null, String(t));
});

test('makeOfferId slugs accents and is stable', () => {
  const id = makeOfferId('wikivoyage', 'Lisbon Castelo de São Jorge');
  assert.equal(id, 'wikivoyage-lisbon-castelo-de-sao-jorge');
  assert.equal(makeOfferId('wikivoyage', 'Lisbon Castelo de São Jorge'), id);
});

test('buildOffer skips missing price or title and validates', () => {
  const base = { providerId: 'wikivoyage', kind: 'activity', title: 'Castle', priceText: '€10', url: 'https://x.test/a', location: { name: 'Lisbon' }, details: { attribution: 'CC' } };
  const offer = buildOffer(base);
  assert.doesNotThrow(() => assertOffer(offer));
  assert.equal(offer.price.amount, 10);
  assert.equal(offer.id, 'wikivoyage-castle');
  assert.equal(buildOffer({ ...base, priceText: 'ask' }), null);
  assert.equal(buildOffer({ ...base, priceText: undefined }), null);
  assert.equal(buildOffer({ ...base, title: '  ' }), null);
  assert.equal(assertOffer(buildOffer({ providerId: 'p', kind: 'activity', title: 'T', priceText: 'free' })).details.constructor, Object);
});

test('throttle enforces min gap with injected clock', async () => {
  let t = 1000; const sleeps = [];
  const wait = createThrottle({ minIntervalMs: 500, now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; } });
  await wait();
  t += 100; await wait();
  t += 600; await wait();
  assert.deepEqual(sleeps, [400]);
});

test('throttle spaces concurrent callers', async () => {
  const sleeps = [];
  const wait = createThrottle({ minIntervalMs: 200, now: () => 0, sleep: async (ms) => { sleeps.push(ms); } });
  await Promise.all([wait(), wait(), wait()]);
  assert.deepEqual(sleeps, [200, 400]);
});

test('cache expires entries by ttl', () => {
  let t = 0; const c = createCache({ ttlMs: 100, now: () => t });
  c.set('k', 1); assert.equal(c.get('k'), 1);
  t = 99; assert.equal(c.get('k'), 1);
  t = 100; assert.equal(c.get('k'), undefined);
  assert.equal(c.get('missing'), undefined);
});

test('throwIfAborted throws code aborted', () => {
  assert.doesNotThrow(() => throwIfAborted(undefined));
  assert.doesNotThrow(() => throwIfAborted(new AbortController().signal));
  const ac = new AbortController(); ac.abort();
  assert.throws(() => throwIfAborted(ac.signal), (e) => e.code === 'aborted');
});

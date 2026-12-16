import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePrice, makeOfferId, buildOffer, createThrottle, createCache, throwIfAborted,
  PROVIDER_ERROR_CODES, providerError, classifyLanding, createCooldown,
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

const base = {
  providerId: 'p', status: 200, finalUrl: 'https://www.example.com/x', html: '<html>ok</html>',
  allowHosts: ['example.com'], consentHosts: ['consent.example.org'],
  blockMarkers: [/captcha-delivery\.com/, /\bdatadome\b/i, /unusual traffic/i],
  consentMarkers: [/before you continue/i],
};

test('providerError carries code and providerId', () => {
  const e = providerError('p', 'blocked', 'nope');
  assert.equal(e.code, 'blocked');
  assert.equal(e.providerId, 'p');
  assert.equal(e.message, 'p: nope');
  assert.ok(PROVIDER_ERROR_CODES.includes('rate_limited'));
  assert.ok(Object.isFrozen(PROVIDER_ERROR_CODES));
});

test('classifyLanding: consent host redirect → consent_required', () => {
  const e = classifyLanding({ ...base, finalUrl: 'https://consent.example.org/m' });
  assert.equal(e.code, 'consent_required');
});

test('classifyLanding: consent marker → consent_required', () => {
  assert.equal(classifyLanding({ ...base, html: 'Before you continue' }).code, 'consent_required');
});

test('classifyLanding: captcha marker or 403 → blocked', () => {
  assert.equal(classifyLanding({ ...base, html: 'x captcha-delivery.com' }).code, 'blocked');
  assert.equal(classifyLanding({ ...base, status: 403 }).code, 'blocked');
});

test('classifyLanding: 429 → rate_limited', () => {
  assert.equal(classifyLanding({ ...base, status: 429 }).code, 'rate_limited');
});

test('classifyLanding: foreign final host → blocked', () => {
  const e = classifyLanding({ ...base, finalUrl: 'https://evilexample.com/' });
  assert.equal(e.code, 'blocked');
  assert.match(e.message, /redirected to evilexample\.com/);
  assert.equal(classifyLanding({ ...base, finalUrl: 'https://a.example.com/' }), null);
});

test('classifyLanding: 500 → upstream_unavailable', () => {
  assert.equal(classifyLanding({ ...base, status: 500 }).code, 'upstream_unavailable');
  assert.equal(classifyLanding({ ...base, status: 410 }).code, 'upstream_unavailable');
});

test('classifyLanding: 404 → empty', () => {
  assert.deepEqual(classifyLanding({ ...base, status: 404 }), { empty: true });
});

test('classifyLanding: 200 clean → null', () => {
  assert.equal(classifyLanding(base), null);
});

test('createCooldown rethrows within window, clears after', () => {
  let t = 1000;
  const cd = createCooldown({ ms: 100, now: () => t });
  assert.equal(cd.check(), null);
  cd.trip(providerError('p', 'upstream_unavailable', 'x'));
  assert.equal(cd.check(), null);
  const err = providerError('p', 'blocked', 'x');
  cd.trip(err);
  t = 1099;
  assert.equal(cd.check(), err);
  t = 1100;
  assert.equal(cd.check(), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  flightsUrlFor, parseFlights, createGoogleFlightsAdapter,
} from '../../server/search/real/googleFlights.mjs';
import { ReadOnlyViolationError } from '../../server/search/playwrightHarness.mjs';
import { createCache, createCooldown } from '../../server/search/real/kit.mjs';
import { flightTimes } from '../../web/components/offerView.js';
import { runAdapterContract } from '../helpers/adapterContract.mjs';

const read = (f) => fs.readFileSync(new URL(`../fixtures/google-flights/${f}`, import.meta.url), 'utf8');
const results = read('results-fra-lis.html');
const consent = read('consent-page.html');
const BASE = 'https://www.google.com/travel/flights';
const request = {
  origin: 'FRA', destination: 'Lisbon', startDate: '2026-03-03', endDate: '2026-03-10', travellers: { adults: 2, children: 1 },
};
const noWait = async () => {};

function stubBrowser(content, { status = 200, finalUrl = `${BASE}?q=x`, throwOnPage } = {}) {
  const calls = { goto: [], withPage: 0 };
  return {
    calls,
    async withPage(fn) {
      calls.withPage += 1;
      if (throwOnPage) throw throwOnPage;
      return fn({
        async goto(url, opts) { calls.goto.push([url, opts]); return { status: () => status }; },
        url: () => finalUrl,
        async content() { return content; },
      });
    },
  };
}
const make = (browser, extra = {}) => createGoogleFlightsAdapter({ browser, throttle: noWait, ...extra });

test('flightsUrlFor builds the /travel/flights query and never a search path', () => {
  const u = flightsUrlFor(BASE, request);
  assert.ok(u.startsWith(`${BASE}?q=`));
  assert.equal(new URL(u).searchParams.get('q'),
    'Flights from FRA to Lisbon on 2026-03-03 through 2026-03-10 for 2 adults and 1 children');
  assert.match(u, /&hl=en&curr=EUR$/);
  assert.ok(!/\/search|\/booking|\/s\//.test(new URL(u).pathname));
  assert.match(flightsUrlFor(BASE, { ...request, travellers: { adults: 2, children: 0 }, budget: { currency: 'usd' } }), /curr=USD$/);
});

test('parseFlights reads the recorded results page', () => {
  const f = parseFlights(results, request);
  assert.deepEqual(f.map((x) => [x.carrier, x.priceText, x.stops, x.departAt, x.arriveAt]), [
    ['TAP Air Portugal', '245 EUR', 1, '2026-03-03T07:15', '2026-03-03T11:40'],
    ['Lufthansa', '189 EUR', 0, '2026-03-03T09:05', '2026-03-03T11:20'],
    ['Iberia', '312 EUR', 1, '2026-03-03T21:50', '2026-03-04T00:35'],
  ]);
  assert.equal(f[0].durationMinutes, 325);
  assert.equal(f[0].from, 'Frankfurt Airport');
});

test('parseFlights falls back to script data blobs without eval and tolerates junk', () => {
  const noItems = results.replace(/<ul[\s\S]*<\/ul>/, '');
  const f = parseFlights(noItems, request);
  assert.deepEqual(f.map((x) => [x.carrier, x.priceText]), [['Lufthansa', '189 EUR'], ['TAP Air Portugal', '245 EUR'], ['Iberia', '312 EUR']]);
  assert.deepEqual(parseFlights(undefined, request), []);
  assert.deepEqual(parseFlights('<p>x</p>', request), []);
});

test('adapter offers pass the contract and carry flight detail keys', async () => {
  const browser = stubBrowser(results);
  const offers = await runAdapterContract(make(browser), request);
  assert.equal(offers.length, 3);
  const adapter = make(stubBrowser(results));
  const got = await adapter.search(request);
  assert.deepEqual(got.map((o) => [o.title, o.price]), [
    ['TAP Air Portugal · Frankfurt Airport → Lisbon Humberto Delgado Airport · 07:15', { amount: 245, currency: 'EUR' }],
    ['Lufthansa · Frankfurt Airport → Lisbon Humberto Delgado Airport · 09:05', { amount: 189, currency: 'EUR' }],
    ['Iberia · Frankfurt Airport → Lisbon Humberto Delgado Airport · 21:50', { amount: 312, currency: 'EUR' }],
  ]);
  for (const k of ['from', 'to', 'departAt', 'arriveAt', 'carrier', 'stops']) assert.ok(k in got[0].details, k);
  assert.deepEqual(flightTimes(got[0]), { depart: '07:15', arrive: '11:40' });
  assert.equal(got[0].url, flightsUrlFor(BASE, request));
  assert.deepEqual(got[0].location, { name: 'Lisbon' });
  assert.equal(browser.calls.goto[0][1].waitUntil, 'domcontentloaded');
});

test('no origin returns [] without fetching', async () => {
  const browser = stubBrowser(results);
  const logs = [];
  assert.deepEqual(await make(browser).search({ ...request, origin: undefined }, { log: (m) => logs.push(m) }), []);
  assert.equal(browser.calls.withPage, 0);
  assert.match(logs[0], /no origin/);
});

test('consent redirect and recorded consent page give consent_required', async () => {
  await assert.rejects(
    make(stubBrowser('', { finalUrl: 'https://consent.google.com/c/o?x=1' })).search(request), { code: 'consent_required' });
  await assert.rejects(make(stubBrowser(consent)).search(request), { code: 'consent_required' });
});

test('read-only violation to a consent host maps to consent_required, others pass through', async () => {
  const v = (url) => new ReadOnlyViolationError([{ method: 'POST', url, reason: 'method' }]);
  await assert.rejects(
    make(stubBrowser('', { throwOnPage: v('https://consent.google.com/save') })).search(request), { code: 'consent_required' });
  const other = v('https://evil.example/x');
  await assert.rejects(make(stubBrowser('', { throwOnPage: other })).search(request), (e) => e === other);
});

test('page without server-rendered results is upstream_unavailable', async () => {
  await assert.rejects(make(stubBrowser('<html><body>app</body></html>')).search(request),
    (e) => e.code === 'upstream_unavailable' && /loaded by script/.test(e.message));
});

test('result markup without any usable price returns [] and caches nothing', async () => {
  const noPrice = '<div aria-label="From 0 euros round trip total. Nonstop flight with X. Leaves A at 07:15 on Monday, March 3 and arrives at B at 09:00 on Monday, March 3."></div>';
  const cache = createCache({ ttlMs: 1000 });
  const logs = [];
  assert.deepEqual(await make(stubBrowser(noPrice), { cache }).search(request, { log: (m) => logs.push(m) }), []);
  assert.equal(logs.length, 1);
  assert.equal(cache.get('FRA|Lisbon|2026-03-03|2026-03-10|2|1|EUR'), undefined);
});

test('cooldown after consent_required skips the browser', async () => {
  const browser = stubBrowser(consent);
  const adapter = make(browser, { cooldown: createCooldown({ ms: 60000 }) });
  await assert.rejects(adapter.search(request), { code: 'consent_required' });
  await assert.rejects(adapter.search(request), { code: 'consent_required' });
  assert.equal(browser.calls.withPage, 1);
});

test('cache hit neither throttles nor fetches; aborted signal rejects first', async () => {
  const browser = stubBrowser(results);
  let waits = 0;
  const adapter = createGoogleFlightsAdapter({ browser, throttle: async () => { waits += 1; } });
  await adapter.search(request);
  await adapter.search(request);
  assert.equal(browser.calls.withPage, 1);
  assert.equal(waits, 1);
  const ctl = new AbortController();
  ctl.abort();
  const fresh = stubBrowser(results);
  await assert.rejects(make(fresh).search(request, { signal: ctl.signal }), { code: 'aborted' });
  assert.equal(fresh.calls.withPage, 0);
});

test('caps at 15 offers', async () => {
  const items = Array.from({ length: 25 }, (_, i) =>
    `<div aria-label="From ${100 + i} euros round trip total. Nonstop flight with Air ${i}. Leaves A at 07:15 on Monday, March 3 and arrives at B at 09:00 on Monday, March 3. Total duration 1 hr 45 min."></div>`).join('');
  assert.equal((await make(stubBrowser(items)).search(request)).length, 15);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  flightsUrlFor, parseFlights, createGoogleFlightsAdapter, consentAcceptEnabled, extractAcceptForm, CONSENT_HOSTS,
} from '../../server/search/real/googleFlights.mjs';
import { ReadOnlyViolationError } from '../../server/search/playwrightHarness.mjs';
import { consentPostHosts } from '../../server/search/real/termsGate.mjs';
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

function stubBrowser(content, { status = 200, finalUrl = `${BASE}?q=x`, throwOnPage, pages, post = { status: 303, location: null } } = {}) {
  const calls = { goto: [], withPage: 0, post: [] };
  return {
    calls,
    async withPage(fn) {
      calls.withPage += 1;
      if (throwOnPage) throw throwOnPage;
      let cur = pages ? pages[0] : { content, status, finalUrl };
      const tools = {
        async postForm(action, fields) {
          calls.post.push({ action, fields });
          if (post instanceof Error) throw post;
          return post;
        },
      };
      return fn({
        async goto(url, opts) {
          if (pages) cur = pages[Math.min(calls.goto.length, pages.length - 1)];
          calls.goto.push([url, opts]);
          return { status: () => cur.status ?? 200 };
        },
        url: () => cur.finalUrl ?? `${BASE}?q=x`,
        async content() { return cur.content; },
      }, tools);
    },
  };
}
const OFF = { env: { GOOGLE_CONSENT: 'off' } };
const consentPage = { content: consent, finalUrl: 'https://consent.google.com/m?continue=x' };
const resultsPage = { content: results, finalUrl: `${BASE}?q=x` };
const flightsUrl = flightsUrlFor(BASE, request);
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
    make(stubBrowser('', { finalUrl: 'https://consent.google.com/c/o?x=1' }), OFF).search(request), { code: 'consent_required' });
  await assert.rejects(make(stubBrowser(consent), OFF).search(request), { code: 'consent_required' });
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
  const adapter = make(browser, { ...OFF, cooldown: createCooldown({ ms: 60000 }) });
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

test('consentAcceptEnabled: unset, empty and accept are on; anything else is off', () => {
  for (const v of [undefined, '', 'accept', ' ACCEPT ']) assert.equal(consentAcceptEnabled({ GOOGLE_CONSENT: v }), true, String(v));
  assert.equal(consentAcceptEnabled({}), true);
  for (const v of ['off', '0', 'false', 'reject']) assert.equal(consentAcceptEnabled({ GOOGLE_CONSENT: v }), false, v);
});

test('extractAcceptForm reads the Accept form only and rejects unsafe forms', () => {
  const f = extractAcceptForm(consent, 'https://consent.google.com/m?x=1');
  assert.equal(f.action, 'https://consent.google.com/save');
  assert.equal(f.fields.set_eom, 'false');
  assert.equal(f.fields.gl, 'DE');
  assert.match(f.fields.continue, /^https:\/\/www\.google\.com\/travel\/flights\?q=.*&hl=en&curr=EUR$/);
  const form = (action, method = 'POST', label = 'Accept all') => `<form action="${action}" method="${method}"><button>${label}</button></form>`;
  const u = 'https://consent.google.com/m';
  assert.equal(extractAcceptForm(form('https://evil.example/save'), u), null);
  assert.equal(extractAcceptForm(form('http://consent.google.com/save'), u), null);
  assert.equal(extractAcceptForm(form('https://consent.google.com/save', 'GET'), u), null);
  assert.equal(extractAcceptForm(form('https://consent.google.com/save', 'POST', 'Reject all'), u), null);
  const q = extractAcceptForm(`<form method='post' action='/save'><input type='hidden' name='continue' value='https://www.google.com/x?a=1&amp;b=2'><input type="submit" value="Accept all"></form>`, u);
  assert.equal(q.action, 'https://consent.google.com/save');
  assert.equal(q.fields.continue, 'https://www.google.com/x?a=1&b=2');
});

test('CONSENT_HOSTS equals the terms entry consentPostHosts', () => {
  assert.deepEqual(CONSENT_HOSTS, consentPostHosts('google-flights'));
});

test('accepts consent, follows Location on www.google.com and parses results', async () => {
  const browser = stubBrowser('', { pages: [consentPage, resultsPage], post: { status: 303, location: flightsUrl } });
  const logs = [];
  const offers = await make(browser).search(request, { log: (m) => logs.push(m) });
  assert.equal(offers.length, 3);
  assert.equal(browser.calls.post.length, 1);
  assert.equal(browser.calls.post[0].action, 'https://consent.google.com/save');
  assert.equal(browser.calls.post[0].fields.set_eom, 'false');
  assert.equal(browser.calls.goto[1][0], flightsUrl);
  assert.ok(logs.some((l) => /accepted Google cookie consent/.test(l)));
});

test('continue target falls back to the continue field, then to the original url', async () => {
  const run = async (location) => {
    const b = stubBrowser('', { pages: [consentPage, resultsPage], post: { status: 303, location } });
    await make(b).search(request);
    return b.calls.goto[1][0];
  };
  const cont = extractAcceptForm(consent, 'https://consent.google.com/m').fields.continue;
  assert.equal(await run(null), cont);
  assert.equal(await run('https://evil.example/x'), cont);
  const noCont = stubBrowser('', { pages: [{ ...consentPage, content: consent.replace(/<input type="hidden" name="continue"[^>]*>\s*/g, '') }, resultsPage] });
  await make(noCont).search(request);
  assert.equal(noCont.calls.goto[1][0], flightsUrl);
});

test('failed or ineffective accept reports consent_required', async () => {
  const still = stubBrowser('', { pages: [consentPage], post: { status: 303, location: null } });
  const a = make(still, { cooldown: createCooldown({ ms: 60000 }) });
  await assert.rejects(a.search(request), { code: 'consent_required' });
  await assert.rejects(a.search(request), { code: 'consent_required' });
  assert.equal(still.calls.withPage, 1);

  const h500 = stubBrowser('', { pages: [consentPage], post: { status: 500, location: null } });
  await assert.rejects(make(h500).search(request), { code: 'consent_required' });
  assert.equal(h500.calls.goto.length, 1);

  const net = stubBrowser('', { pages: [consentPage], post: new Error('ECONNRESET') });
  await assert.rejects(make(net).search(request), { code: 'consent_required' });

  const viol = stubBrowser('', { pages: [consentPage], post: new ReadOnlyViolationError([{ method: 'POST', url: 'https://consent.google.com/save', reason: 'write limit' }]) });
  await assert.rejects(make(viol).search(request), { code: 'consent_required' });

  const noForm = stubBrowser('', { pages: [{ ...consentPage, content: '<h1>Before you continue to Google</h1>' }] });
  await assert.rejects(make(noForm).search(request), { code: 'consent_required' });
  assert.equal(noForm.calls.post.length, 0);
});

test('cancelling during the consent submit does not trip the cooldown', async () => {
  const ac = new AbortController();
  const b = stubBrowser('', { pages: [consentPage, resultsPage] });
  const orig = b.withPage.bind(b);
  let first = true;
  b.withPage = (fn, o) => orig(async (page, tools) => fn(page, first ? {
    async postForm() { first = false; ac.abort(); throw new Error('context closed'); },
  } : tools), o);
  const a = make(b);
  await assert.rejects(a.search(request, { signal: ac.signal }), { code: 'aborted' });
  assert.equal((await a.search(request)).length, 3);
  assert.equal(b.calls.withPage, 2);
});

test('GOOGLE_CONSENT=off posts nothing', async () => {
  const b = stubBrowser('', { pages: [consentPage] });
  await assert.rejects(make(b, OFF).search(request), { code: 'consent_required' });
  assert.equal(b.calls.post.length, 0);
});

test('consent marker on www.google.com without a redirect is also accepted', async () => {
  const b = stubBrowser('', { pages: [{ content: consent, finalUrl: `${BASE}?q=x` }, resultsPage] });
  assert.equal((await make(b).search(request)).length, 3);
  assert.equal(b.calls.post.length, 1);
});

test('the browser gets formPostHosts only when consent is enabled, and JS stays off', async () => {
  for (const [env, hosts] of [[{}, consentPostHosts('google-flights')], [{ GOOGLE_CONSENT: 'off' }, []]]) {
    let got;
    const inner = stubBrowser(results);
    const adapter = createGoogleFlightsAdapter({ env, throttle: noWait, createBrowser: (o) => { got = o; return inner; } });
    await adapter.search(request);
    assert.deepEqual(got.formPostHosts, hosts);
    assert.deepEqual(got.allowHosts.includes('consent.google.com'), hosts.length > 0);
    assert.equal(got.javaScriptEnabled, false);
  }
});

test('page.content() racing the consent navigation is retried after the load settles', async () => {
  let thrown = 0;
  let settled = 0;
  const inner = stubBrowser(results);
  const browser = {
    calls: inner.calls,
    withPage: (fn, o) => inner.withPage((page, tools) => fn({
      goto: (...a) => page.goto(...a),
      url: () => page.url(),
      waitForLoadState: async () => { settled += 1; },
      content: async () => {
        if (thrown++ < 1) throw new Error('page.content: Unable to retrieve content because the page is navigating and changing the content.');
        return page.content();
      },
    }, tools), o),
  };
  assert.equal((await make(browser).search(request)).length, 3);
  assert.equal(settled, 1);
});

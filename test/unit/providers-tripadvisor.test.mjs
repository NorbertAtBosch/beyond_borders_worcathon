import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createTripadvisorAdapter, parseHotels, parseActivities, isAdvertisement, hotelsUrl, attractionsUrl,
} from '../../server/search/real/tripadvisor.mjs';
import { pickGeoId, createGeoIdResolver, SEED_GEO_IDS } from '../../server/search/real/wikidataGeo.mjs';
import { createCooldown } from '../../server/search/real/kit.mjs';
import { runAdapterContract } from '../helpers/adapterContract.mjs';

const fx = (n) => fs.readFileSync(new URL(`../fixtures/tripadvisor/${n}`, import.meta.url), 'utf8');
const hotelsHtml = fx('hotels-lisbon-with-ads.html');
const attrHtml = fx('attractions-lisbon-with-ads.html');
const ddHtml = fx('datadome-403.html');
const searchJson = JSON.parse(fx('wikidata-search-lisbon.json'));
const entitiesJson = JSON.parse(fx('wikidata-entities-lisbon.json'));
const BASE = 'https://www.tripadvisor.com';
const request = { destination: 'Lisbon', startDate: '2027-03-10', endDate: '2027-03-13', travellers: { adults: 2, children: 0 } };
const noWait = async () => {};
const AD_TITLES = ['AD-SPONSORED Grand Paid Placement Resort', 'AD-DEAL-WIDGET Compare prices', 'AD-BANNER-MEGASALE Lisbon Cruise',
  'AD-PROMOTED Luxury Tour', 'AD-TILE-LABELLED Lisbon Segway Offer'];
const BAD_URL = /Commerce|PartnerRedirect|doubleclick|googlesyndication/;

/** Stub browser answering by URL: routes(url) -> {status?, html}. */
function routerBrowser(routes) {
  const calls = { goto: [], withPage: 0 };
  return {
    calls,
    async withPage(fn) {
      calls.withPage += 1;
      let current;
      return fn({
        async goto(url) { calls.goto.push(url); current = routes(url); return { status: () => current.status ?? 200 }; },
        async content() { return current.html; },
      });
    },
  };
}
const pages = (url) => {
  if (url.includes('/Hotels-g')) return { html: hotelsHtml };
  if (url.includes('/Attractions-g')) return { html: attrHtml };
  if (url.includes('wbsearchentities')) return { html: `<html><body><pre>${JSON.stringify(searchJson)}</pre></body></html>` };
  if (url.includes('wbgetentities')) return { html: JSON.stringify(entitiesJson) };
  throw new Error(`unexpected ${url}`);
};

test('pickGeoId reads P3134 from recorded Wikidata JSON; no claim yields null', () => {
  assert.equal(pickGeoId(searchJson, entitiesJson), '189158');
  assert.equal(pickGeoId(searchJson, { entities: { Q597: { claims: {} } } }), null);
  assert.equal(pickGeoId({}, {}), null);
  assert.equal(SEED_GEO_IDS.lisbon, '189158');
});

test('geo resolver: seed skips Wikidata, search resolves, unknown is null and cached', async () => {
  const b = routerBrowser(pages);
  const geo = createGeoIdResolver({ browser: b, throttle: noWait });
  assert.equal(await geo.resolve(' Lisbon, Portugal '), '189158');
  assert.equal(b.calls.withPage, 0);
  assert.equal(await geo.resolve('Lisbon Portugal'), '189158');
  assert.equal(b.calls.withPage, 2);
  assert.match(b.calls.goto[0], /action=wbsearchentities&search=Lisbon%20Portugal&language=en&type=item&limit=5&format=json/);
  assert.match(b.calls.goto[1], /action=wbgetentities&ids=Q597\|/);
  const none = routerBrowser((u) => (u.includes('wbsearch') ? { html: `<pre>${JSON.stringify(searchJson)}</pre>` } : { html: '<pre>{"entities":{}}</pre>' }));
  const g2 = createGeoIdResolver({ browser: none, throttle: noWait });
  assert.equal(await g2.resolve('Nowhere'), null);
  await g2.resolve('Nowhere');
  assert.equal(none.calls.withPage, 2);
});

test('listing urls avoid disallowed and commerce paths', () => {
  for (const u of [hotelsUrl(BASE, '189158'), attractionsUrl(BASE, '189158')]) {
    assert.doesNotMatch(u, /\/Search|\/Commerce|\/data\/|PartnerRedirect/);
  }
  assert.equal(hotelsUrl(BASE, '1'), `${BASE}/Hotels-g1`);
  assert.equal(attractionsUrl(BASE, '1'), `${BASE}/Attractions-g1-Activities`);
});

test('recorded hotels page: no advertisement comes out', () => {
  const { organic, dropped } = parseHotels(hotelsHtml, `${BASE}/Hotels-g189158`);
  assert.deepEqual(organic.map((h) => h.name), ['Hotel Avenida Palace', 'Pousada de Lisboa', 'Residencial Alegria']);
  assert.equal(organic[0].priceText, '€150 per night');
  assert.equal(organic[0].rating, 4.5);
  assert.equal(organic[0].reviewCount, 3412);
  assert.ok(organic.every((h) => /\/Hotel_Review-/.test(h.url) && !BAD_URL.test(h.url)));
  const titles = dropped.map((d) => d.title);
  for (const t of AD_TITLES.slice(0, 3)) assert.ok(titles.includes(t), `dropped lists ${t}`);
  assert.ok(dropped.every((d) => d.reason));
  assert.ok(organic.every((h) => !AD_TITLES.includes(h.name)));
});

test('recorded attractions page: promoted tours and Ad tiles are dropped, Adam kept', () => {
  const { organic, dropped } = parseActivities(attrHtml, `${BASE}/Attractions-g189158-Activities`);
  assert.deepEqual(organic.map((a) => a.name), ['Belem Tower', 'Sintra and Cascais Day Tour', 'Alfama', "Adam's Heritage Walk"]);
  assert.ok(organic.every((a) => !BAD_URL.test(a.url) && !AD_TITLES.includes(a.name)));
  const titles = dropped.map((d) => d.title);
  assert.ok(titles.includes('AD-PROMOTED Luxury Tour'));
  assert.ok(titles.includes('AD-TILE-LABELLED Lisbon Segway Offer'));
});

test('isAdvertisement flags labels, attributes, iframes and partner links; keeps organic text', () => {
  assert.ok(isAdvertisement('<div><span>Sponsored</span></div>'));
  assert.ok(isAdvertisement('<div><span> ad </span></div>'));
  assert.ok(isAdvertisement('<div><b>Promoted</b></div>'));
  assert.ok(isAdvertisement('<div class="x sponsored-row"><a href="/Hotel_Review-1">x</a></div>'));
  assert.ok(isAdvertisement('<div><iframe src="https://x"></iframe></div>'));
  assert.ok(isAdvertisement('<div><a href="/AttractionProductDetail-g1">x</a></div>'));
  assert.ok(isAdvertisement('<div><a href="/Commerce?x=1">a</a> Booking €1 View deal Expedia €2 View deal</div>'));
  assert.equal(isAdvertisement('<div><a href="/Attraction_Review-g1-Adam">Adam\'s walk</a><p>widely advertised, by Adam</p></div>'), null);
});

test('a card without an organic review link is dropped as not a listing', () => {
  const html = '<div data-automation="hotel-card"><a data-automation="hotel-name" href="/Hotels-g1-Foo">Foo</a><span data-automation="hotel-price">€5</span></div>';
  const { organic, dropped } = parseHotels(html, BASE);
  assert.equal(organic.length, 0);
  assert.equal(dropped[0].reason, 'not a listing');
});

test('adapter offers pass the contract; hotel price = per night × nights; activity date; attribution', async () => {
  const browser = routerBrowser(pages);
  const adapter = createTripadvisorAdapter({ browser, throttle: noWait });
  const logs = [];
  const offers = await adapter.search(request, { log: (m) => logs.push(m) });
  const hotel = offers.find((o) => o.title === 'Hotel Avenida Palace');
  assert.deepEqual(hotel.price, { amount: 450, currency: 'EUR' });
  assert.equal(hotel.details.pricePerNight, 150);
  assert.equal(hotel.details.nights, 3);
  assert.equal(hotel.details.attribution, 'Listing from Tripadvisor');
  assert.equal(hotel.location.name, 'Hotel Avenida Palace, Lisbon');
  const act = offers.find((o) => o.title === 'Alfama');
  assert.equal(act.details.date, request.startDate);
  assert.equal(act.details.attribution, 'Listing from Tripadvisor');
  assert.equal(offers.find((o) => o.title === 'Belem Tower'), undefined);
  assert.ok(offers.every((o) => !AD_TITLES.includes(o.title) && !BAD_URL.test(o.url)));
  assert.match(logs.join('\n'), /dropped \d+ advertisement/);
  assert.match(logs.join('\n'), /skipped 1 listing/);
  assert.deepEqual(browser.calls.goto, [hotelsUrl(BASE, '189158'), attractionsUrl(BASE, '189158')]);
  await runAdapterContract(createTripadvisorAdapter({ browser: routerBrowser(pages), throttle: noWait }), request);
});

test('unknown destination resolves no geo id and yields []', async () => {
  const browser = routerBrowser((u) => (u.includes('wbsearch') ? { html: '<pre>{"search":[]}</pre>' } : pages(u)));
  const logs = [];
  const out = await createTripadvisorAdapter({ browser, throttle: noWait }).search({ ...request, destination: 'Nowhere' }, { log: (m) => logs.push(m) });
  assert.deepEqual(out, []);
  assert.equal(browser.calls.goto.length, 1);
});

test('DataDome 403 is blocked and the cooldown prevents a second fetch', async () => {
  const browser = routerBrowser(() => ({ status: 403, html: ddHtml }));
  const adapter = createTripadvisorAdapter({ browser, throttle: noWait, cooldown: createCooldown({ ms: 60000 }) });
  await assert.rejects(adapter.search(request), { code: 'blocked' });
  const n = browser.calls.withPage;
  await assert.rejects(adapter.search(request), { code: 'blocked' });
  assert.equal(browser.calls.withPage, n);
});

test('consent marker counts only when listings are absent', async () => {
  const banner = '<div id="onetrust-banner-sdk"></div>';
  const withListings = routerBrowser((u) => (u.includes('/Hotels-g') ? { html: banner + hotelsHtml } : pages(u)));
  assert.ok((await createTripadvisorAdapter({ browser: withListings, throttle: noWait }).search(request)).length > 0);
  const wall = routerBrowser(() => ({ html: banner }));
  await assert.rejects(createTripadvisorAdapter({ browser: wall, throttle: noWait }).search(request), { code: 'consent_required' });
});

test('throttle is shared by Wikidata and Tripadvisor fetches; results are cached', async () => {
  const browser = routerBrowser(pages);
  let waits = 0;
  const adapter = createTripadvisorAdapter({ browser, throttle: async () => { waits += 1; } });
  await adapter.search({ ...request, destination: 'Lisbon Portugal' });
  assert.equal(waits, 4);
  await adapter.search({ ...request, destination: 'Lisbon Portugal' });
  assert.equal(waits, 4);
});

test('aborted signal rejects before fetching', async () => {
  const browser = routerBrowser(pages);
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(createTripadvisorAdapter({ browser, throttle: noWait }).search(request, { signal: ctl.signal }), { code: 'aborted' });
  assert.equal(browser.calls.withPage, 0);
});

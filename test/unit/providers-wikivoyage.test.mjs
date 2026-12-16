import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseListings, hasConsentWall, createWikivoyageAdapter } from '../../server/search/real/wikivoyage.mjs';
import { createCache } from '../../server/search/real/kit.mjs';
import { runAdapterContract } from '../helpers/adapterContract.mjs';

const html = fs.readFileSync(new URL('../fixtures/wikivoyage/lisbon.html', import.meta.url), 'utf8');
const realHtml = fs.readFileSync(new URL('../fixtures/wikivoyage/lisbon-real.html', import.meta.url), 'utf8');
const PAGE = 'https://en.wikivoyage.org/wiki/Lisbon';
const request = { destination: 'Lisbon' };

function stubBrowser(content, status = 200) {
  const calls = { goto: [], withPage: 0 };
  return {
    calls,
    async withPage(fn) {
      calls.withPage += 1;
      return fn({
        async goto(url, opts) { calls.goto.push([url, opts]); return { status: () => status }; },
        async content() { return content; },
      });
    },
  };
}
const noWait = async () => {};

test('parseListings keeps See/Do listings only, with accents, links and geo', () => {
  const l = parseListings(html, PAGE);
  assert.deepEqual(l.map((x) => x.name), [
    'Castelo de São Jorge', 'Torre de Belém', 'Miradouro da Graça', 'Tram 28 ride', 'Fado à noite',
  ]);
  const castle = l[0];
  assert.equal(castle.priceText, '€15');
  assert.equal(castle.url, 'https://castelodesaojorge.example/en');
  assert.equal(castle.address, 'Rua de Santa Cruz do Castelo');
  assert.deepEqual([castle.lat, castle.lon], [38.7139, -9.1335]);
  assert.equal(castle.section, 'See');
  assert.equal(l[1].url, 'https://en.wikivoyage.org/wiki/Belem_Tower');
  assert.equal(l[1].priceText, '€6 & free for kids');
  assert.equal(l[2].priceText, null);
  assert.equal(l[3].url, undefined);
  assert.equal(l[3].section, 'Do');
});

test('parseListings reads a recorded real Wikivoyage page (bdi.vcard layout)', () => {
  const l = parseListings(realHtml, PAGE);
  assert.ok(l.length > 0);
  assert.ok(l.every((x) => x.section === 'Do'));
  assert.equal(l[0].name, 'Moda Lisboa');
  assert.equal(l[0].address, 'Rua do Arsenal, 25');
  assert.equal(l[0].content, 'Lisbon Fashion Week.');
});

test('parseListings reads real price and coordinate markup', () => {
  const chunk = '<h2 id="See">See</h2><bdi class="vcard"><span class="noprint listing-coordinates"><span class="geo"><abbr class="latitude">38.7</abbr><abbr class="longitude">-9.1</abbr></span></span><span class="fn org listing-name">Funicular</span><span class="note listing-price">€3.70 for a round trip</span></bdi>';
  const [x] = parseListings(chunk, PAGE);
  assert.equal(x.priceText, '€3.70 for a round trip');
  assert.deepEqual([x.lat, x.lon], [38.7, -9.1]);
});

test('parseListings tolerates junk input', () => {
  assert.deepEqual(parseListings(undefined), []);
  assert.deepEqual(parseListings('<h2>See</h2>no listings'), []);
});

test('hasConsentWall detects banners', () => {
  assert.equal(hasConsentWall('<div id="cookie-banner">x</div>'), true);
  assert.equal(hasConsentWall('<dialog aria-label="Cookie settings">'), true);
  assert.equal(hasConsentWall(html), false);
});

test('adapter drops unpriced listings, passes contract and logs the skip', async () => {
  const browser = stubBrowser(html);
  const adapter = createWikivoyageAdapter({ browser, throttle: noWait });
  const logs = [];
  const offers = await adapter.search(request, { log: (m) => logs.push(m) });
  assert.deepEqual(offers.map((o) => o.title), ['Castelo de São Jorge', 'Torre de Belém', 'Tram 28 ride', 'Fado à noite']);
  assert.match(logs.join('\n'), /skipped 1/);
  const castle = offers[0];
  assert.deepEqual(offers[1].price, { amount: 6, currency: 'EUR' });
  assert.equal(castle.kind, 'activity');
  assert.deepEqual(castle.price, { amount: 15, currency: 'EUR' });
  assert.equal(castle.details.attribution, `Wikivoyage contributors, CC BY-SA 4.0 — ${PAGE}`);
  assert.equal(offers[2].url, PAGE);
  assert.equal(browser.calls.goto[0][0], PAGE);
  assert.equal(browser.calls.goto[0][1].waitUntil, 'domcontentloaded');
  await runAdapterContract(createWikivoyageAdapter({ browser: stubBrowser(html), throttle: noWait }), request);
});

test('destination with spaces and accents becomes an encoded page url', async () => {
  const browser = stubBrowser(html);
  await createWikivoyageAdapter({ browser, throttle: noWait }).search({ destination: ' São Paulo ' });
  assert.equal(browser.calls.goto[0][0], 'https://en.wikivoyage.org/wiki/S%C3%A3o_Paulo');
});

test('404 and listing-less pages yield []', async () => {
  assert.deepEqual(await createWikivoyageAdapter({ browser: stubBrowser('', 404), throttle: noWait }).search(request), []);
  assert.deepEqual(await createWikivoyageAdapter({ browser: stubBrowser('<h1>x</h1>'), throttle: noWait }).search(request), []);
});

test('HTTP errors throw a coded error and are not cached', async () => {
  for (const [status, code] of [[503, 'upstream_unavailable'], [429, 'rate_limited']]) {
    let current = stubBrowser('', status);
    const browser = { withPage: (fn, o) => current.withPage(fn, o) };
    const adapter = createWikivoyageAdapter({ browser, throttle: noWait });
    await assert.rejects(adapter.search(request), { code });
    current = stubBrowser(html);
    assert.equal((await adapter.search(request)).length, 4);
  }
});

test('consent wall throws consent_required', async () => {
  const adapter = createWikivoyageAdapter({ browser: stubBrowser('<div id="cookie-banner"></div>' + html), throttle: noWait });
  await assert.rejects(adapter.search(request), { code: 'consent_required' });
});

test('caps at 20 offers', async () => {
  const items = Array.from({ length: 30 }, (_, i) =>
    `<span class="vcard"><span class="listing-name">Thing ${i}</span><span class="listing-price">€${i + 1}</span></span>`).join('');
  const adapter = createWikivoyageAdapter({ browser: stubBrowser(`<h2>Do</h2>${items}`), throttle: noWait });
  assert.equal((await adapter.search(request)).length, 20);
});

test('caches per destination and throttles only real fetches', async () => {
  const browser = stubBrowser(html);
  let waits = 0;
  const adapter = createWikivoyageAdapter({ browser, throttle: async () => { waits += 1; }, cache: createCache({ ttlMs: 60000 }) });
  await adapter.search(request);
  await adapter.search({ destination: 'lisbon' });
  assert.equal(browser.calls.withPage, 1);
  assert.equal(waits, 1);
});

test('aborted signal rejects before fetching', async () => {
  const browser = stubBrowser(html);
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(createWikivoyageAdapter({ browser, throttle: noWait }).search(request, { signal: ctl.signal }), { code: 'aborted' });
  assert.equal(browser.calls.withPage, 0);
});

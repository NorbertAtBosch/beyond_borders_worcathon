import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatMoney, sumByCurrency, formatTotals, pinLabel, budgetShare, timeAgo } from '../../web/format.js';
import { citySlug, cityArtSrc, offerArtSvg, nextArtId } from '../../web/components/art.js';
import { icon } from '../../web/components/icons.js';
import { groupByKind, offerMeta, flightTimes, searchPhase, shouldAutoSearch, KIND_ORDER } from '../../web/components/offerView.js';
import { buildItinerary } from '../../web/components/itinerary.js';
import { THEME_KEY, readTheme, writeTheme, applyTheme } from '../../web/theme.js';
import { displayBody } from '../../web/components/notificationBell.js';
import { photoCreditOf } from '../../web/components/attribution.js';

test('formatMoney / sumByCurrency / formatTotals keep today\'s strings', () => {
  assert.equal(formatMoney({ amount: 120, currency: 'EUR' }), '120.00 EUR');
  assert.equal(formatTotals([]), '0.00');
  const totals = sumByCurrency([
    { price: { amount: 10, currency: 'GBP' } },
    { price: { amount: 5, currency: 'EUR' } },
    { title: 'no price' },
    { price: { amount: 2.5, currency: 'GBP' } },
  ]);
  assert.deepEqual(totals, [{ currency: 'GBP', amount: 12.5 }, { currency: 'EUR', amount: 5 }]);
  assert.equal(formatTotals(totals), '12.50 GBP + 5.00 EUR');
});

test('pinLabel compacts price and survives a bogus currency', () => {
  assert.equal(pinLabel({ amount: 95, currency: 'EUR' }), '€95');
  assert.equal(pinLabel({ amount: 95.4, currency: 'nope!' }), '95 nope!');
  assert.equal(pinLabel(undefined), '');
});

test('budgetShare', () => {
  const eur = [{ currency: 'EUR', amount: 400 }];
  assert.equal(budgetShare(eur, undefined), null);
  assert.equal(budgetShare(eur, { amount: 0, currency: 'EUR' }), null);
  assert.equal(budgetShare([...eur, { currency: 'GBP', amount: 1 }], { amount: 800, currency: 'EUR' }), null);
  assert.equal(budgetShare(eur, { amount: 800, currency: 'GBP' }), null);
  assert.equal(budgetShare(eur, { amount: 800, currency: 'EUR' }), 50);
  assert.equal(budgetShare(eur, { amount: 300, currency: 'EUR' }), 100);
  assert.equal(budgetShare([{ currency: 'EUR', amount: 100 }], { amount: 300, currency: 'EUR' }), 33);
});

test('citySlug / cityArtSrc', () => {
  for (const n of ['Lisbon', 'Lisboa', 'Lisbon 2027-03-10', 'LISBON']) assert.equal(citySlug(n), 'lisbon');
  assert.equal(citySlug('Wien'), 'vienna');
  assert.equal(citySlug('BARCELONA'), 'barcelona');
  assert.equal(citySlug('Porto'), null);
  assert.equal(citySlug(undefined), null);
  assert.equal(cityArtSrc('Wien'), 'assets/art/vienna.svg');
  assert.equal(cityArtSrc('Porto'), null);
});

test('icons and art are constant, aria-hidden SVG', () => {
  const names = ['plane', 'bed', 'ticket', 'x', 'check', 'send', 'moon', 'sun', 'star', 'arrow-left', 'map', 'list', 'trash', 'mic', 'bell'];
  for (const n of names) {
    const s = icon(n);
    assert.match(s, /^<svg class="ico" /);
    assert.match(s, /aria-hidden="true"/);
    assert.match(s, /viewBox="0 0 24 24"/);
    assert.equal(icon(n), s);
    assert.ok(!s.includes('${'));
  }
  assert.match(icon('x', { size: 'sm' }), /class="ico ico--sm"/);
  assert.throws(() => icon('nope'), /unknown icon: nope/);
  const a = offerArtSvg('hotel', nextArtId());
  const b = offerArtSvg('hotel', nextArtId());
  assert.match(a, /aria-hidden="true"/);
  const id = (s) => s.match(/id="(art-sky-[^"]+)"/)[1];
  assert.notEqual(id(a), id(b));
  assert.doesNotMatch(offerArtSvg('<script>', 'x"y'), /<script>|x"y/);
});

test('groupByKind keeps order and buckets unknown kinds', () => {
  const offers = [{ id: 1, kind: 'hotel' }, { id: 2, kind: 'flight' }, { id: 3, kind: 'weird' }, { id: 4, kind: 'hotel' }];
  const g = groupByKind(offers);
  assert.deepEqual(g.hotel.map((o) => o.id), [1, 4]);
  assert.deepEqual(g.other.map((o) => o.id), [3]);
  const total = [...KIND_ORDER, 'other'].reduce((n, k) => n + g[k].length, 0);
  assert.equal(total, offers.length);
});

test('offerMeta and flightTimes', () => {
  assert.equal(offerMeta({ kind: 'flight', details: { from: 'FRA', to: 'VIE', stops: 0 } }), 'FRA → VIE · Nonstop');
  assert.equal(offerMeta({ kind: 'flight', details: { from: 'FRA', to: 'VIE', stops: 1 } }), 'FRA → VIE · 1 stop');
  assert.equal(offerMeta({ kind: 'flight', details: { stops: 2 } }), '2 stops');
  assert.equal(offerMeta({ kind: 'hotel', details: { nights: 3, checkIn: '2027-01-15' } }), '3 nights · check-in 2027-01-15');
  assert.equal(offerMeta({ kind: 'hotel', details: { checkIn: '2027-01-15' } }), 'check-in 2027-01-15');
  assert.equal(offerMeta({ kind: 'activity', details: { date: '2027-01-16', durationHours: 3 } }), '2027-01-16 · 3 h');
  assert.equal(offerMeta({ kind: 'activity', details: { durationHours: 3 } }), '3 h');
  assert.equal(offerMeta({ kind: 'activity' }), '');
  assert.deepEqual(flightTimes({ details: { departAt: '2027-01-15T07:15:00+01:00', arriveAt: '2027-01-15T10:05:00+01:00' } }), { depart: '07:15', arrive: '10:05' });
  assert.equal(flightTimes({ details: {} }), null);
});

test('searchPhase truth table', () => {
  const base = { conversation: [], turn: null, results: null, busy: false, error: '' };
  assert.equal(searchPhase(base), 'hero');
  assert.equal(searchPhase({ ...base, busy: true }), 'plan');
  assert.equal(searchPhase({ ...base, error: 'x' }), 'plan');
  assert.equal(searchPhase({ ...base, conversation: [{}] }), 'plan');
  assert.equal(searchPhase({ ...base, conversation: [{}], results: { offers: [] } }), 'results');
});

test('theme read/write/apply', () => {
  const store = (v) => ({ getItem: () => v });
  assert.equal(readTheme(store('dark')), 'dark');
  assert.equal(readTheme(store('light')), 'light');
  assert.equal(readTheme(store(null)), 'light');
  assert.equal(readTheme(store('garbage')), 'light');
  assert.equal(readTheme({ getItem() { throw new Error('denied'); } }), 'light');
  assert.doesNotThrow(() => writeTheme({ setItem() { throw new Error('denied'); } }, 'dark'));
  const saved = {};
  writeTheme({ setItem: (k, v) => (saved[k] = v) }, 'dark');
  assert.deepEqual(saved, { [THEME_KEY]: 'dark' });
  const root = { dataset: {} };
  applyTheme(root, 'dark');
  assert.equal(root.dataset.theme, 'dark');
  applyTheme(root, 'light');
  assert.equal('theme' in root.dataset, false);
  assert.ok(readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8').includes(`'${THEME_KEY}'`));
});

test('buildItinerary groups by day, sorts, keeps undated last, drops nothing', () => {
  const offers = [
    { id: 'a', kind: 'activity', details: { date: '2027-01-17' } },
    { id: 'h', kind: 'hotel', details: { checkIn: '2027-01-15' } },
    { id: 'f2', kind: 'flight', details: { departAt: '2027-01-15T18:05:00+01:00' } },
    { id: 'f1', kind: 'flight', details: { departAt: '2027-01-15T07:15:00+01:00' } },
    { id: 'x', kind: 'weird' },
  ];
  const days = buildItinerary(offers);
  assert.deepEqual(days.map((d) => d.day), ['2027-01-15', '2027-01-17', null]);
  assert.deepEqual(days[0].items.map((i) => i.offer.id), ['f1', 'f2', 'h']);
  assert.equal(days[0].items[0].time, '07:15');
  assert.equal(days[0].items[2].time, null);
  assert.equal(days.reduce((n, d) => n + d.items.length, 0), offers.length);
  assert.deepEqual(buildItinerary([]), []);
});

test('providerNotices names each failing provider and never adds a sample-data notice', async () => {
  const { providerNotices, isSample } = await import('../../web/components/providerNotice.js');
  const n = providerNotices({
    errors: [
      { providerId: 'google-flights', label: 'Google Flights', code: 'consent_required', message: 'x' },
      { providerId: 'tripadvisor', code: 'weird', message: 'y' },
    ],
    fallback: { providerId: 'fixture', label: 'Sample', kinds: ['flight', 'hotel'], reasons: [] },
  });
  assert.match(n.failures[0].text, /^Google Flights: asks for cookie consent/);
  assert.ok(!n.failures[0].text.includes('does not click consent walls'));
  assert.equal(n.failures[1].text, 'tripadvisor: failed.');
  assert.ok(!('sample' in n));
  assert.deepEqual(providerNotices({ offers: [], errors: [], fallback: null }), { failures: [] });
  assert.equal(isSample({ providerId: 'fixture' }), true);
  assert.equal(isSample({ providerId: 'x', details: { sampleData: true } }), true);
  assert.equal(isSample({ providerId: 'google-flights', details: {} }), false);
});

test('providerNotices words the Nuitee key errors', async () => {
  const { providerNotices } = await import('../../web/components/providerNotice.js');
  const text = (code) => providerNotices({ errors: [{ providerId: 'nuitee', label: 'Nuitee Connect', code }] }).failures[0].text;
  assert.match(text('missing_api_key'), /^Nuitee Connect: has no API key set/);
  assert.match(text('unauthorized'), /^Nuitee Connect: rejected the API key/);
  assert.match(text('rate_limited'), /^Nuitee Connect: asked us to slow down/);
  const hinted = (hint) => providerNotices({ errors: [{ providerId: 'nuitee', label: 'Nuitee Connect', code: 'unauthorized', hint }] }).failures[0].text;
  assert.match(hinted('sandbox_key'), /^Nuitee Connect: rejected the API key.* The key looks like a sandbox key.*\.$/);
  assert.equal(hinted('made_up'), text('unauthorized'));
  assert.equal(hinted('toString'), text('unauthorized'));
});

test('shouldAutoSearch truth table', () => {
  const t = { kind: 'ready', request: { destination: 'Lisbon' } };
  const base = { turn: t, results: null, busy: false, error: '', startedFor: null };
  assert.equal(shouldAutoSearch(base), true);
  assert.equal(shouldAutoSearch({ ...base, startedFor: t }), false);
  assert.equal(shouldAutoSearch({ ...base, busy: true }), false);
  assert.equal(shouldAutoSearch({ ...base, error: 'x' }), false);
  assert.equal(shouldAutoSearch({ ...base, results: { offers: [] } }), false);
  assert.equal(shouldAutoSearch({ ...base, turn: { kind: 'clarify', request: {} } }), false);
  assert.equal(shouldAutoSearch({ ...base, turn: null }), false);
  assert.equal(shouldAutoSearch({ ...base, turn: { kind: 'ready' } }), false);
  assert.equal(shouldAutoSearch({ ...base, turn: { ...t }, startedFor: t }), true);
});

test('chat.js has no search-button and no non-compact summary', () => {
  const src = readFileSync(new URL('../../web/chat.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('search-button'));
  assert.ok(!src.includes('compact: false'));
});

test('chat.js renders a stepper, not a tablist', () => {
  const src = readFileSync(new URL('../../web/chat.js', import.meta.url), 'utf8');
  assert.ok(!/role:\s*'tablist'/.test(src));
  assert.ok(!/role:\s*'tab'/.test(src));
  assert.ok(src.includes("from './components/stepper.js'"));
});

test('every hero prompt names a distinct "starting from" origin', () => {
  const src = readFileSync(new URL('../../web/chat.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('const EXAMPLES'), src.indexOf('];', src.indexOf('const CITIES')));
  const prompts = [...block.matchAll(/'([^']*starting from [^']*)'/g)].map((m) => m[1]);
  assert.equal(prompts.length, 6);
  const origins = prompts.map((p) => p.split('starting from ')[1]);
  assert.equal(new Set(origins).size, 6);
  for (const [i, p] of prompts.entries()) assert.ok(!p.includes(`in ${origins[i]}`) && !p.includes(`to ${origins[i]}`));
});

test('photoCreditOf requires author, licence and https sourceUrl; drops non-https licenceUrl', () => {
  const ok = { author: 'A', licence: 'CC BY 4.0', licenceUrl: 'https://l', sourceUrl: 'https://s' };
  assert.deepEqual(photoCreditOf(ok), ok);
  assert.equal(photoCreditOf({ ...ok, licenceUrl: 'http://l' }).licenceUrl, null);
  assert.equal(photoCreditOf({ ...ok, author: '' }), null);
  assert.equal(photoCreditOf({ ...ok, licence: undefined }), null);
  assert.equal(photoCreditOf({ ...ok, sourceUrl: 'http://s' }), null);
  assert.equal(photoCreditOf(null), null);
});

test('timeAgo buckets: just now, min, h, yesterday, days, date; invalid gives \'\'', () => {
  const now = Date.parse('2026-06-15T12:00:00Z');
  const ago = (ms) => timeAgo(new Date(now - ms).toISOString(), now);
  assert.equal(ago(10 * 1000), 'just now');
  assert.equal(ago(-60 * 1000), 'just now');
  assert.equal(ago(5 * 60 * 1000), '5 min ago');
  assert.equal(ago(59.7 * 60 * 1000), '59 min ago');
  assert.equal(ago(3 * 3600 * 1000), '3 h ago');
  assert.equal(ago(30 * 3600 * 1000), 'yesterday');
  assert.equal(ago(3 * 86400 * 1000), '3 days ago');
  assert.match(ago(10 * 86400 * 1000), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(timeAgo('nope', now), '');
});

test('bell icon exists', () => {
  assert.match(icon('bell'), /^<svg class="ico" /);
});

test('index.html has [data-notifications] inside .appbar-end and links css/notifications.css', () => {
  const html = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
  const end = html.match(/<div class="appbar-end">([\s\S]*?)<\/header>/)[1];
  assert.match(end, /<div class="notif" data-notifications><\/div>/);
  assert.doesNotMatch(html, /simulat/i);
  assert.ok(end.indexOf('data-notifications') < end.indexOf('data-theme-toggle'));
  assert.match(html, /<link rel="stylesheet" href="css\/notifications\.css">/);
  assert.match(html, /<main id="view"><\/main>/);
});

test('displayBody strips the legacy simulated suffix', () => {
  assert.equal(displayBody('Lisbon · 2026-05-01 · SIM-ABC123 · Simulated – no real booking was made'), 'Lisbon · 2026-05-01 · SIM-ABC123');
  assert.equal(displayBody('Lisbon · 2026-05-01 · BB-ABC123'), 'Lisbon · 2026-05-01 · BB-ABC123');
  assert.equal(displayBody(undefined), '');
});

test('cityTile shows the name, is aria-hidden and has a stable per-name hue', async () => {
  const fake = () => {
    const e = {
      children: [], attributes: {}, dataset: {}, className: '',
      append(...k) { this.children.push(...k); },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); },
    };
    return e;
  };
  const saved = globalThis.document;
  globalThis.document = { createElement: fake };
  try {
    const { cityTile } = await import('../../web/components/destinationPhoto.js');
    const hue = (t) => Number(/--tile-hue:(\d+)/.exec(t.attributes.style)[1]);
    const a = cityTile('  Atlantis ');
    assert.equal(a.dataset.testid, 'city-tile');
    assert.equal(a.attributes['aria-hidden'], 'true');
    assert.equal(a.children[0].className, 'city-tile__name');
    assert.equal(a.textContent, 'Atlantis');
    const expected = [...'atlantis'].reduce((s, c) => s + c.charCodeAt(0), 0) * 37 % 360;
    assert.equal(hue(a), expected);
    assert.equal(hue(cityTile('ATLANTIS')), expected);
    assert.notEqual(hue(cityTile('El Dorado')), expected);
    assert.equal(cityTile('   ').textContent, 'Your trip');
    assert.doesNotMatch(a.textContent, /\bAI\b/);
  } finally {
    globalThis.document = saved;
  }
});

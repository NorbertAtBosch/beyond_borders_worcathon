import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OutboundError } from '../../server/net/outboundFetch.mjs';
import { createWikipediaGrounding, createDefaultGrounding } from '../../server/agent/factsGrounding.mjs';

const fx = (n) => JSON.parse(fs.readFileSync(new URL(`../fixtures/wikipedia/${n}`, import.meta.url), 'utf8'));
const fakeFetcher = (fn) => {
  const calls = [];
  return { calls, async getJson(url) { calls.push(url); return fn(url); } };
};
const intro = (extract, fullurl = 'https://en.wikipedia.org/wiki/Atlantis') => ({
  query: { pages: [{ title: 'Atlantis', fullurl, extract }] },
});

test('wikipedia grounding uses History of <name> extract and https en.wikipedia url', async () => {
  const f = fakeFetcher(() => fx('history-lisbon.json'));
  const r = await createWikipediaGrounding({ fetcher: f }).lookup('Lisbon');
  assert.equal(r.title, 'History of Lisbon');
  assert.equal(r.url, 'https://en.wikipedia.org/wiki/History_of_Lisbon');
  assert.match(r.text, /Olisipo/);
  assert.equal(f.calls.length, 1);
  assert.ok(f.calls[0].includes('titles=History%20of%20Lisbon'));
  assert.ok(!f.calls[0].includes('exintro'));
});

test('falls back to the article intro when the history page is missing', async () => {
  const long = 'Atlantis is a fictional island. '.repeat(10);
  const f = fakeFetcher((u) => (u.includes('History%20of') ? fx('missing.json') : intro(long)));
  const r = await createWikipediaGrounding({ fetcher: f }).lookup('Atlantis');
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls[1].includes('titles=Atlantis') && f.calls[1].includes('exintro=1'));
  assert.equal(r.title, 'Atlantis');
});

test('returns null for short extracts, OutboundError, non-wikipedia url', async () => {
  const short = createWikipediaGrounding({ fetcher: fakeFetcher(() => fx('intro-atlantis-short.json')) });
  assert.equal(await short.lookup('Atlantis'), null);
  const err = createWikipediaGrounding({
    fetcher: fakeFetcher(() => { throw new OutboundError('timeout', 'slow'); }),
  });
  assert.equal(await err.lookup('Lisbon'), null);
  const bad = fx('history-lisbon.json');
  bad.query.pages[0].fullurl = 'https://evil.example/wiki/x';
  assert.equal(await createWikipediaGrounding({ fetcher: fakeFetcher(() => bad) }).lookup('Lisbon'), null);
  assert.equal(await createWikipediaGrounding({ fetcher: fakeFetcher(() => ({})) }).lookup('Lisbon'), null);
});

test('caches results and nulls in memory', async () => {
  const f = fakeFetcher(() => fx('history-lisbon.json'));
  const g = createWikipediaGrounding({ fetcher: f });
  await g.lookup('Lisbon');
  await g.lookup('  lisbon ');
  assert.equal(f.calls.length, 1);
  const n = fakeFetcher(() => { throw new OutboundError('network', 'x'); });
  const g2 = createWikipediaGrounding({ fetcher: n });
  assert.equal(await g2.lookup('Nowhere'), null);
  assert.equal(await g2.lookup('Nowhere'), null);
  assert.equal(n.calls.length, 1);
});

test('createDefaultGrounding off returns null', async () => {
  assert.equal(await createDefaultGrounding({ TRAVEL_FACTS_GROUNDING: 'off' }).lookup('Lisbon'), null);
});

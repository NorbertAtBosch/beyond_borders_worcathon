import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { createWikivoyageAdapter } from '../../server/search/real/wikivoyage.mjs';
import { createReadOnlyBrowser } from '../../server/search/playwrightHarness.mjs';
import { runAdapterContract } from '../helpers/adapterContract.mjs';

const fixture = fs.readFileSync(new URL('../fixtures/wikivoyage/lisbon.html', import.meta.url), 'utf8');
const log = [];
let server;
let base;
let browser;
let skip = false;

test.before(async () => {
  server = http.createServer((req, res) => {
    log.push(`${req.method} ${req.url}`);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/wiki/Lisbon') return res.end(fixture);
    if (req.url === '/wiki/Walled') return res.end(`<div id="cookie-banner">Accept?</div>${fixture}`);
    res.statusCode = 404;
    res.end('<h1>Not found</h1>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/wiki/`;
  browser = createReadOnlyBrowser({ allowHosts: ['127.0.0.1'] });
  try {
    await browser.withPage(async () => {});
  } catch (e) {
    if (e?.code === 'browser_missing' || e?.code === 'ERR_MODULE_NOT_FOUND') {
      skip = `browser unavailable (${e.code})`;
      console.warn(`SKIP: ${skip}`);
    } else throw e;
  }
});
test.after(async () => {
  await browser?.close();
  await new Promise((r) => server?.close(r));
});

const make = () => createWikivoyageAdapter({ baseUrl: base, browser, throttle: async () => {}, allowHosts: ['127.0.0.1'] });

test('serves offers from a local page, GET only', async (t) => {
  if (skip) return t.skip(skip);
  const offers = await runAdapterContract(make(), { destination: 'Lisbon' });
  assert.equal(offers.length, 4);
  assert.ok(offers.every((o) => o.details.attribution.includes('CC BY-SA 4.0')));
  assert.ok(log.length > 0 && log.every((l) => l.startsWith('GET ')), log.join(', '));
});

test('unknown page yields []', async (t) => {
  if (skip) return t.skip(skip);
  assert.deepEqual(await make().search({ destination: 'Nowhere' }), []);
});

test('consent wall yields consent_required', async (t) => {
  if (skip) return t.skip(skip);
  await assert.rejects(make().search({ destination: 'Walled' }), { code: 'consent_required' });
});

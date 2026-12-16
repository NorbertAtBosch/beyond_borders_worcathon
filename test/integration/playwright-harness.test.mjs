import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadOnlyBrowser, ReadOnlyViolationError, HarnessError } from '../../server/search/playwrightHarness.mjs';
import { startForwardProxy } from '../helpers/forwardProxy.mjs';
import { resolveProxyConfig } from '../../server/net/proxy.mjs';
import { startTestSite } from '../fixtures/site/server.mjs';

let skip = false;
let site;
let browser;

test.before(async () => {
  site = await startTestSite();
  browser = createReadOnlyBrowser({ allowHosts: ['127.0.0.1'] });
  try {
    await browser.withPage(async () => {});
  } catch (e) {
    if (e instanceof HarnessError && e.code === 'browser_missing') {
      skip = 'Chromium not installed (npx playwright install chromium)';
      console.warn(`SKIP: ${skip}`);
    } else throw e;
  }
});
test.after(async () => {
  await browser?.close();
  await site?.close();
});

const base = () => `http://127.0.0.1:${site.port}`;
const settle = (page) => page.waitForTimeout(400);

test('GET pages read fine', async (t) => {
  if (skip) return t.skip(skip);
  const text = await browser.withPage(async (page) => {
    await page.goto(`${base()}/plain`);
    return page.textContent('#t');
  });
  assert.equal(text, 'hello');
});

for (const path of ['/fetch-post', '/form-post']) {
  test(`${path} write is blocked`, async (t) => {
  if (skip) return t.skip(skip);
    await assert.rejects(
      browser.withPage(async (page) => {
        await page.goto(`${base()}${path}`).catch(() => {});
        await settle(page);
      }),
      ReadOnlyViolationError,
    );
    assert.ok(!site.log.some((l) => l.startsWith('POST')), site.log.join(', '));
  });
}

test('disallowed host script is aborted and reported as a violation', async (t) => {
  if (skip) return t.skip(skip);
  await assert.rejects(
    browser.withPage(async (page) => {
      await page.goto(`${base()}/foreign-script`);
      await settle(page);
    }),
    (e) => e instanceof ReadOnlyViolationError && e.violations.some((v) => v.url.includes('blocked.invalid') && v.reason === 'host not allowed'),
  );
});

test('browser routes through APP_PROXY_URL', async (t) => {
  if (skip) return t.skip(skip);
  const proxy = await startForwardProxy({ targetPort: site.port });
  const b = createReadOnlyBrowser({ allowHosts: ['site.test'], proxy: resolveProxyConfig({ APP_PROXY_URL: proxy.url }) });
  try {
    const text = await b.withPage(async (page) => {
      await page.goto(`http://site.test:${site.port}/plain`);
      return page.textContent('#t');
    });
    assert.equal(text, 'hello');
    assert.ok(proxy.hits.length >= 1);
  } finally {
    await b.close();
    await proxy.close();
  }
});

test('javaScriptEnabled:false runs no page script and records no violation', async (t) => {
  if (skip) return t.skip(skip);
  const b = createReadOnlyBrowser({ allowHosts: ['127.0.0.1'], javaScriptEnabled: false, locale: 'en-US' });
  try {
    const html = await b.withPage(async (page) => {
      await page.goto(`${base()}/fetch-post`);
      await settle(page);
      return page.content();
    });
    assert.ok(html.includes('<'), 'page HTML is readable');
    assert.ok(!site.log.some((l) => l.startsWith('POST')), site.log.join(', '));
  } finally {
    await b.close();
  }
});

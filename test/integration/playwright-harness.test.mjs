import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadOnlyBrowser, ReadOnlyViolationError, HarnessError } from '../../server/search/playwrightHarness.mjs';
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

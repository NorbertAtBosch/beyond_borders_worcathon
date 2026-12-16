import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadOnlyBrowser, ReadOnlyViolationError, HarnessError } from '../../server/search/playwrightHarness.mjs';
import { startForwardProxy } from '../helpers/forwardProxy.mjs';
import { resolveProxyConfig } from '../../server/net/proxy.mjs';
import http from 'node:http';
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

const postCount = () => site.log.filter((l) => l.startsWith('POST')).length;
const opts = (extra = {}) => ({ allowHosts: ['127.0.0.1'], formPostHosts: ['127.0.0.1'], ...extra });

test('postForm to a listed host posts once; the cookie is sent on the next goto', async (t) => {
  if (skip) return t.skip(skip);
  const b = createReadOnlyBrowser(opts({ userAgent: 'TestUA/1' }));
  try {
    const before = postCount();
    const out = await b.withPage(async (page, { postForm }) => {
      const res = await postForm(`${base()}/save`, { a: '1' });
      await page.goto(`${base()}/echo-cookie`);
      return { res, cookie: await page.textContent('#c') };
    });
    assert.equal(out.res.status, 303);
    assert.equal(out.res.location, '/page');
    assert.match(out.cookie, /SOCS=x/);
    assert.equal(postCount() - before, 1);
  } finally {
    await b.close();
  }
});

test('postForm to an unlisted host or an http non-loopback host is refused and recorded', async (t) => {
  if (skip) return t.skip(skip);
  const before = postCount();
  await assert.rejects(
    browser.withPage(async (page, { postForm }) => { await postForm(`${base()}/save`, {}); }),
    (e) => e instanceof ReadOnlyViolationError && e.violations[0].reason === 'write method' && e.violations[0].method === 'POST',
  );
  const b = createReadOnlyBrowser(opts({ formPostHosts: ['consent.example'] }));
  try {
    await assert.rejects(
      b.withPage(async (page, { postForm }) => { await postForm('http://consent.example/save', {}); }),
      (e) => e instanceof ReadOnlyViolationError && e.violations[0].reason === 'write method',
    );
  } finally {
    await b.close();
  }
  assert.equal(postCount(), before);
});

test('a second postForm in one withPage is refused with write limit', async (t) => {
  if (skip) return t.skip(skip);
  const b = createReadOnlyBrowser(opts());
  try {
    const before = postCount();
    await assert.rejects(
      b.withPage(async (page, { postForm }) => {
        await postForm(`${base()}/save`, {});
        await postForm(`${base()}/save`, {});
      }),
      (e) => e instanceof ReadOnlyViolationError && e.violations.at(-1).reason === 'write limit',
    );
    assert.equal(postCount() - before, 1);
  } finally {
    await b.close();
  }
});

test('a page-initiated form POST is still blocked even when formPostHosts lists the host', async (t) => {
  if (skip) return t.skip(skip);
  const b = createReadOnlyBrowser(opts({ javaScriptEnabled: false }));
  try {
    const before = postCount();
    await assert.rejects(
      b.withPage(async (page) => {
        await page.goto(`${base()}/consent-form`);
        await page.click('#go').catch(() => {});
        await settle(page);
      }),
      (e) => e instanceof ReadOnlyViolationError && e.violations.some((v) => v.reason === 'write method'),
    );
    assert.equal(postCount(), before);
  } finally {
    await b.close();
  }
});

test('cookies do not survive into the next withPage', async (t) => {
  if (skip) return t.skip(skip);
  const b = createReadOnlyBrowser(opts());
  try {
    await b.withPage(async (page, { postForm }) => { await postForm(`${base()}/save`, {}); });
    const cookie = await b.withPage(async (page) => {
      await page.goto(`${base()}/echo-cookie`);
      return page.textContent('#c');
    });
    assert.ok(!cookie.includes('SOCS'), cookie);
  } finally {
    await b.close();
  }
});

test('a navigation to a consent host is followed only when that host is in allowHosts', async (t) => {
  if (skip) return t.skip(skip);
  // 127.0.0.1 plays www.google.com, localhost plays consent.google.com. Plain 302 hops are not routed
  // by Playwright; the consent flow's follow-up document navigation (a meta refresh here) is.
  const srv = http.createServer((req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    if (host === '127.0.0.1' && req.url.startsWith('/flights')) {
      res.writeHead(302, { location: '/hop' }).end();
    } else if (host === '127.0.0.1' && req.url === '/hop') {
      res.writeHead(200, { 'content-type': 'text/html' })
        .end(`<html><head><meta http-equiv="refresh" content="0;url=http://localhost:${srv.address().port}/ml"></head></html>`);
    } else if (host === 'localhost' && req.url === '/ml') {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<html><body>consent</body></html>');
    } else res.writeHead(404).end();
  });
  await new Promise((r) => srv.listen(0, r));
  const url = `http://127.0.0.1:${srv.address().port}/flights?q=x`;
  const run = async (allowHosts) => {
    const b = createReadOnlyBrowser({ allowHosts });
    try {
      return await b.withPage(async (page) => {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(700);
        return page.url();
      });
    } finally { await b.close(); }
  };
  try {
    assert.match(await run(['127.0.0.1', 'localhost']), /^http:\/\/localhost:\d+\/ml$/);
    await assert.rejects(run(['127.0.0.1']), (e) => e instanceof ReadOnlyViolationError
      && e.violations.some((v) => v.reason === 'host not allowed' && v.url.includes('localhost')));
  } finally { srv.close(); }
});

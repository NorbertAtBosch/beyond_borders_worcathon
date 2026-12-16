import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveProxyConfig, redactProxyUrl, buildChildEnv, browserProxyOptions, describeProxy, isLoopbackHost,
} from '../../server/net/proxy.mjs';
import { launchOptions } from '../../server/search/playwrightHarness.mjs';

const cfg = (v) => resolveProxyConfig({ APP_PROXY_URL: v });

test('resolveProxyConfig accepts host:port and http(s) URLs', () => {
  const table = {
    'localhost:3128': 'http://localhost:3128',
    '127.0.0.1:3128': 'http://127.0.0.1:3128',
    '[::1]:3128': 'http://[::1]:3128',
    'http://localhost:3128': 'http://localhost:3128',
    'http://localhost:3128/': 'http://localhost:3128',
    'https://p.corp:8443': 'https://p.corp:8443',
    ' http://u:p%40ss@h:1 ': 'http://u:p%40ss@h:1',
  };
  for (const [input, url] of Object.entries(table)) {
    const c = cfg(input);
    assert.equal(c.url, url, input);
    assert.equal(c.source, 'app');
    assert.equal(c.warning, undefined);
  }
});

test('no default proxy when unset', () => {
  for (const env of [{}, { APP_PROXY_URL: '' }, { APP_PROXY_URL: '   ' }]) {
    const c = resolveProxyConfig(env);
    assert.equal(c.url, null);
    assert.equal(c.source, 'inherited');
    assert.equal(c.warning, undefined);
  }
});

test('invalid values fall back with a redacted warning', () => {
  for (const v of ['socks5://h:1080', 'ftp://h:21', 'localhost', 'localhost:abc', 'localhost:70000', 'http://h:1/path',
    'http://h:1?x=1', '::::', 'http://alice:s3cret@', 'alice:s3cret@host',
    'http://alice:s3/cret@h:1', 'alice:s3/cret@h:1', 'http://a:s3cret/c?d#e@h:1']) {
    const c = cfg(v);
    assert.equal(c.url, null, v);
    assert.equal(c.source, 'inherited');
    assert.ok(c.warning, v);
    assert.ok(!/s3|cret|alice/.test(c.warning.replace(/APP_PROXY_URL/, '')), v);
  }
});

test('resolveProxyConfig is pure', () => {
  const calls = [];
  const w = console.warn;
  const e = console.error;
  console.warn = console.error = (...a) => calls.push(a);
  try {
    for (const v of ['::::', 'http://', '\u0000']) assert.doesNotThrow(() => cfg(v));
  } finally {
    console.warn = w;
    console.error = e;
  }
  assert.equal(calls.length, 0);
});

test('redactProxyUrl', () => {
  assert.equal(redactProxyUrl('http://u:p@h:1'), 'http://***@h:1');
  assert.equal(redactProxyUrl('http://u@h'), 'http://***@h');
  assert.equal(redactProxyUrl('a http://u:p@h:1 b https://x:y@z'), 'a http://***@h:1 b https://***@z');
  assert.equal(redactProxyUrl('bad user:pass@host:1'), 'bad ***@host:1');
  assert.equal(redactProxyUrl('http://localhost:3128 no creds'), 'http://localhost:3128 no creds');
});

test('buildChildEnv returns null without override', () => {
  assert.equal(buildChildEnv({ A: '1' }, resolveProxyConfig({})), null);
});

test('buildChildEnv sets NO_PROXY and removes case variants', () => {
  const env = buildChildEnv({ Https_Proxy: 'http://corp:1', no_Proxy: 'x', HTTP_PROXY: 'http://corp:1' }, cfg('localhost:3128'));
  for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy']) assert.equal(env[k], 'http://localhost:3128');
  assert.equal(env.NO_PROXY, 'localhost,127.0.0.1');
  assert.equal(env.no_proxy, 'localhost,127.0.0.1');
  assert.deepEqual(Object.keys(env).filter((k) => /^(https?|no)_proxy$/i.test(k)).sort(),
    ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy']);
});

test('buildChildEnv is non-mutating and preserves other keys', () => {
  const base = { PATH: '/bin', FAKE_CLAUDE_MODE: 'good', HTTPS_PROXY: 'http://corp:1' };
  const copy = { ...base };
  const env = buildChildEnv(base, cfg('localhost:3128'));
  assert.deepEqual(base, copy);
  assert.equal(env.PATH, '/bin');
  assert.equal(env.FAKE_CLAUDE_MODE, 'good');
});

test('browserProxyOptions splits credentials', () => {
  assert.equal(browserProxyOptions(resolveProxyConfig({})), undefined);
  const o = browserProxyOptions(cfg('http://al%40ice:p%3Aw@proxy.corp:8080'));
  assert.equal(o.server, 'http://proxy.corp:8080');
  assert.ok(!o.server.includes('@'));
  assert.equal(o.username, 'al@ice');
  assert.equal(o.password, 'p:w');
  assert.equal(o.bypass, 'localhost,127.0.0.1');
  assert.deepEqual(browserProxyOptions(cfg('localhost:3128')), { server: 'http://localhost:3128', bypass: 'localhost,127.0.0.1' });
});

test('launchOptions without proxy is { headless }', () => {
  assert.deepEqual(launchOptions({ headless: true, proxy: resolveProxyConfig({}) }), { headless: true });
  assert.deepEqual(launchOptions({ headless: false, proxy: cfg('localhost:3128') }),
    { headless: false, proxy: { server: 'http://localhost:3128', bypass: 'localhost,127.0.0.1' } });
});

test('describeProxy/warning never contain password', () => {
  assert.ok(!describeProxy(cfg('http://alice:s3cret@h:1')).includes('s3cret'));
  assert.match(describeProxy(cfg('localhost:3128')), /^\[proxy\] using APP_PROXY_URL http:\/\/localhost:3128 \(NO_PROXY=localhost,127\.0\.0\.1\)$/);
  assert.match(describeProxy(resolveProxyConfig({})), /not set; inheriting/);
  assert.ok(isLoopbackHost('[::1]') && isLoopbackHost('localhost') && !isLoopbackHost('example.com'));
});

test('inherited HTTPS_PROXY is ignored without the inheritEnv option', () => {
  const c = resolveProxyConfig({ HTTPS_PROXY: 'http://corp:3128' });
  assert.equal(c.url, null);
  assert.equal(c.source, 'inherited');
});

test('inheritEnv falls back to HTTPS_PROXY then HTTP_PROXY, either case', () => {
  const opt = { inheritEnv: true };
  const table = [
    [{ HTTPS_PROXY: 'http://a:1', HTTP_PROXY: 'http://b:2' }, 'http://a:1'],
    [{ https_proxy: 'http://a:1', http_proxy: 'http://b:2' }, 'http://a:1'],
    [{ HTTPS_PROXY: '  ', HTTP_PROXY: 'http://b:2' }, 'http://b:2'],
    [{ http_proxy: 'b:2' }, 'http://b:2'],
  ];
  for (const [env, url] of table) {
    const c = resolveProxyConfig(env, opt);
    assert.equal(c.url, url);
    assert.equal(c.source, 'env');
    assert.equal(c.noProxy, null);
  }
  assert.equal(resolveProxyConfig({ HTTPS_PROXY: 'a:1', NO_PROXY: 'x.test', no_proxy: 'y' }, opt).noProxy, 'x.test');
  assert.equal(resolveProxyConfig({ HTTPS_PROXY: 'a:1', no_proxy: 'y.test' }, opt).noProxy, 'y.test');
  assert.equal(resolveProxyConfig({}, opt).source, 'inherited');
});

test('APP_PROXY_URL wins over HTTPS_PROXY with inheritEnv', () => {
  const c = resolveProxyConfig({ APP_PROXY_URL: 'localhost:3128', HTTPS_PROXY: 'http://corp:1' }, { inheritEnv: true });
  assert.equal(c.source, 'app');
  assert.equal(c.url, 'http://localhost:3128');
});

test('invalid APP_PROXY_URL keeps its warning, then env is tried', () => {
  const c = resolveProxyConfig({ APP_PROXY_URL: 'ftp://h:1', HTTPS_PROXY: 'http://corp:1' }, { inheritEnv: true });
  assert.equal(c.url, 'http://corp:1');
  assert.equal(c.source, 'env');
  assert.match(c.warning, /APP_PROXY_URL is invalid/);
});

test('invalid inherited proxy warns redacted and yields no url', () => {
  const c = resolveProxyConfig({ HTTPS_PROXY: 'http://alice:s3/cret@h:1' }, { inheritEnv: true });
  assert.equal(c.url, null);
  assert.match(c.warning, /^HTTPS_PROXY is invalid \(.+\): "/);
  assert.ok(!/s3|cret|alice/.test(c.warning));
});

test('buildChildEnv and browserProxyOptions ignore env-sourced configs', () => {
  const c = resolveProxyConfig({ HTTPS_PROXY: 'http://corp:1' }, { inheritEnv: true });
  assert.equal(buildChildEnv({ A: '1' }, c), null);
  assert.equal(browserProxyOptions(c), undefined);
});

test('describeProxy names the inherited source and hides credentials', () => {
  const c = resolveProxyConfig({ HTTPS_PROXY: 'http://alice:s3cret@h:1' }, { inheritEnv: true });
  const line = describeProxy(c);
  assert.equal(line, '[proxy] using inherited HTTPS_PROXY http://***@h:1 for photos and facts');
});

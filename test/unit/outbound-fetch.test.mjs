import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createOutboundFetch, OutboundError, DEFAULT_USER_AGENT } from '../../server/net/outboundFetch.mjs';
import { startForwardProxy } from '../helpers/forwardProxy.mjs';

const NO_PROXY = { url: null, display: null, source: 'inherited' };

function startStub(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push({ url: req.url, headers: req.headers });
    handler(req, res, calls);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        calls,
        port: server.address().port,
        base: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
      })),
  );
}

const ok = (type, body) => (req, res) => {
  res.writeHead(200, { 'content-type': type });
  res.end(body);
};

const make = (extra = {}) => createOutboundFetch({ allowHosts: ['127.0.0.1'], proxy: NO_PROXY, ...extra });

async function rejects(promise, code, status) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof OutboundError, String(err));
    assert.equal(err.code, code);
    if (status !== undefined) assert.equal(err.status, status);
    return true;
  });
}

test('rejects a host outside allowHosts without any request', async () => {
  const stub = await startStub(ok('text/plain', 'x'));
  try {
    const f = createOutboundFetch({ allowHosts: ['example.org'], proxy: NO_PROXY });
    await rejects(f.get(`${stub.base}/a`), 'host_not_allowed');
    assert.equal(stub.calls.length, 0);
  } finally {
    await stub.close();
  }
});

test('throws TypeError when allowHosts is empty or missing', () => {
  assert.throws(() => createOutboundFetch({ allowHosts: [] }), TypeError);
  assert.throws(() => createOutboundFetch({}), TypeError);
  assert.throws(() => createOutboundFetch(), TypeError);
});

test('sends the generic User-Agent and Accept', async () => {
  const stub = await startStub(ok('image/jpeg', 'abc'));
  try {
    const r = await make().get(`${stub.base}/p`, { accept: 'image/*' });
    assert.equal(r.status, 200);
    assert.equal(r.contentType, 'image/jpeg');
    assert.equal(r.body.toString(), 'abc');
    assert.equal(stub.calls[0].headers['user-agent'], DEFAULT_USER_AGENT);
    assert.equal(stub.calls[0].headers.accept, 'image/*');
  } finally {
    await stub.close();
  }
});

test('times out with code timeout', async () => {
  const stub = await startStub(() => {});
  try {
    await rejects(make().get(`${stub.base}/slow`, { timeoutMs: 100 }), 'timeout');
  } finally {
    await stub.close();
  }
});

test('upstream_status on 500 carries status', async () => {
  const stub = await startStub((req, res) => { res.writeHead(500); res.end('no'); });
  try {
    await rejects(make().get(`${stub.base}/e`), 'upstream_status', 500);
  } finally {
    await stub.close();
  }
});

test('too_large from content-length before reading', async () => {
  const stub = await startStub(ok('text/plain', 'x'.repeat(500)));
  try {
    await rejects(make().get(`${stub.base}/big`, { maxBytes: 100 }), 'too_large');
  } finally {
    await stub.close();
  }
});

test('too_large while streaming without content-length', async () => {
  const stub = await startStub((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.write('x'.repeat(60));
    setTimeout(() => res.end('y'.repeat(60)), 20);
  });
  try {
    await rejects(make().get(`${stub.base}/chunked`, { maxBytes: 100 }), 'too_large');
  } finally {
    await stub.close();
  }
});

test('bad_content_type when expectTypes mismatch; match is case-insensitive and ignores params', async () => {
  const stub = await startStub(ok('Text/HTML; charset=utf-8', '<p>'));
  try {
    await rejects(make().get(`${stub.base}/h`, { expectTypes: ['image/jpeg'] }), 'bad_content_type');
    const r = await make().get(`${stub.base}/h`, { expectTypes: ['text/html'] });
    assert.equal(r.status, 200);
  } finally {
    await stub.close();
  }
});

test('follows an allowed redirect and rejects a redirect to a disallowed host', async () => {
  const other = await startStub(ok('text/plain', 'other'));
  const stub = await startStub((req, res) => {
    if (req.url === '/final') return ok('text/plain', 'done')(req, res);
    if (req.url === '/start') { res.writeHead(302, { location: '/final' }); return res.end(); }
    res.writeHead(302, { location: `http://localhost:${other.port}/x` });
    res.end();
  });
  try {
    const r = await make().get(`${stub.base}/start`);
    assert.equal(r.body.toString(), 'done');
    assert.equal(r.url, `${stub.base}/final`);
    await rejects(make().get(`${stub.base}/away`), 'host_not_allowed');
    assert.equal(other.calls.length, 0);
  } finally {
    await stub.close();
    await other.close();
  }
});

test('too_many_redirects after maxRedirects', async () => {
  const stub = await startStub((req, res) => { res.writeHead(302, { location: '/again' }); res.end(); });
  try {
    await rejects(make({ maxRedirects: 2 }).get(`${stub.base}/r`), 'too_many_redirects');
    assert.equal(stub.calls.length, 3);
  } finally {
    await stub.close();
  }
});

test('getJson parses JSON and rejects invalid JSON', async () => {
  const stub = await startStub((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(req.url === '/bad' ? '{nope' : '{"a":1}');
  });
  try {
    const f = make();
    assert.deepEqual(await f.getJson(`${stub.base}/good`), { a: 1 });
    assert.equal(stub.calls[0].headers.accept, 'application/json');
    await assert.rejects(f.getJson(`${stub.base}/bad`), (err) => {
      assert.equal(err.code, 'upstream_status');
      assert.equal(err.message, 'invalid JSON');
      return true;
    });
  } finally {
    await stub.close();
  }
});

test('routes through APP_PROXY_URL for a non-loopback host', async () => {
  const stub = await startStub(ok('text/plain', 'via proxy'));
  const proxy = await startForwardProxy({ targetPort: stub.port });
  try {
    const f = createOutboundFetch({
      allowHosts: ['photos.test'],
      proxy: { url: proxy.url, display: proxy.url, source: 'app' },
    });
    const r = await f.get('http://photos.test/pic');
    assert.equal(r.body.toString(), 'via proxy');
    assert.ok(proxy.hits.length >= 1);
  } finally {
    await proxy.close();
    await stub.close();
  }
});

test('never proxies loopback', async () => {
  const stub = await startStub(ok('text/plain', 'direct'));
  try {
    const f = createOutboundFetch({
      allowHosts: ['127.0.0.1'],
      proxy: { url: 'http://127.0.0.1:9', display: 'x', source: 'app' },
    });
    const r = await f.get(`${stub.base}/d`);
    assert.equal(r.body.toString(), 'direct');
  } finally {
    await stub.close();
  }
});

test('routes through inherited HTTPS_PROXY when APP_PROXY_URL is unset', async () => {
  const stub = await startStub(ok('text/plain', 'via env proxy'));
  const proxy = await startForwardProxy({ targetPort: stub.port });
  try {
    const f = createOutboundFetch({
      allowHosts: ['photos.test'],
      proxy: { url: proxy.url, display: proxy.url, source: 'env', noProxy: null },
    });
    const r = await f.get('http://photos.test/pic');
    assert.equal(r.body.toString(), 'via env proxy');
    assert.ok(proxy.hits.length >= 1);
  } finally {
    await proxy.close();
    await stub.close();
  }
});

test('inherited proxy honours NO_PROXY', async () => {
  const stub = await startStub(ok('text/plain', 'x'));
  const proxy = await startForwardProxy({ targetPort: stub.port });
  try {
    const f = createOutboundFetch({
      allowHosts: ['photos.test'],
      proxy: { url: proxy.url, display: proxy.url, source: 'env', noProxy: 'photos.test' },
    });
    await rejects(f.get('http://photos.test/pic'), 'network');
    assert.equal(proxy.hits.length, 0);
  } finally {
    await proxy.close();
    await stub.close();
  }
});

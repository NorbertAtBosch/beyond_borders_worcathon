import http from 'node:http';

/** Local test site that logs every request, so tests can prove no POST arrived. */
export function startTestSite() {
  const log = [];
  const server = http.createServer((req, res) => {
    log.push(`${req.method} ${req.url}`);
    const send = (body, type = 'text/html') => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    req.resume();
    switch (req.url.split('?')[0]) {
      case '/plain': return send('<h1 id="t">hello</h1>');
      case '/fetch-post': return send('<script>fetch("/submit",{method:"POST",body:"x"})</script><p>x</p>');
      case '/form-post': return send('<form method="post" action="/submit"><input name="a" value="1"></form><script>document.forms[0].submit()</script>');
      case '/save':
        res.writeHead(303, { 'set-cookie': 'SOCS=x; Path=/', location: '/page' });
        return res.end();
      case '/page': return send('<h1 id="t">page</h1>');
      case '/echo-cookie': return send(`<p id="c">${req.headers.cookie ?? ''}</p>`);
      case '/consent-form': return send('<form method="post" action="/save"><button id="go" type="submit">Accept all</button></form>');
      case '/foreign-script': return send('<script src="http://blocked.invalid:9/x.js"></script><p id="t">page</p>');
      default: res.writeHead(404); return res.end();
    }
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, log, close: () => new Promise((r) => server.close(r)) })),
  );
}

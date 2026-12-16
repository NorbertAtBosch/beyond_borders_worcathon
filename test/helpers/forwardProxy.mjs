import http from 'node:http';
import net from 'node:net';

/**
 * Minimal forward proxy that sends every request (plain or CONNECT) to 127.0.0.1:targetPort,
 * whatever host was asked for. Records each hit.
 * @param {{targetPort: number}} opts
 */
export function startForwardProxy({ targetPort }) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push({ method: req.method, target: req.url, proxyAuthorization: req.headers['proxy-authorization'] });
    const headers = { ...req.headers };
    delete headers['proxy-authorization'];
    delete headers['proxy-connection'];
    const up = http.request({ host: '127.0.0.1', port: targetPort, method: req.method, path: new URL(req.url).pathname + new URL(req.url).search, headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  server.on('connect', (req, socket, head) => {
    hits.push({ method: 'CONNECT', target: req.url, proxyAuthorization: req.headers['proxy-authorization'] });
    const up = net.connect(targetPort, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        hits,
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
      })),
  );
}

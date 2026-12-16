import http from 'node:http';
import { readFileSync } from 'node:fs';

const FIXTURES = new URL('../fixtures/nuitee/', import.meta.url);
const toolsList = JSON.parse(readFileSync(new URL('tools-list.json', FIXTURES), 'utf8'));
const unauthorizedBody = readFileSync(new URL('tool-error-unauthorized.sse', FIXTURES), 'utf8');

export const RECORDED_TOOLS = toolsList.result.tools;

/** @param {object} msg a JSON-RPC message */
const frame = (msg) => `event: message\ndata: ${JSON.stringify(msg)}\n\n`;

/**
 * Fake Nuitee MCP server on 127.0.0.1.
 * `tools[name](args, req)` returns a payload, `{isError, text}` or `{httpStatus, location?}`.
 * @param {{tools?: Record<string, Function>, mode?: 'sse'|'json', requireKey?: string, delayMs?: number}} [opts]
 */
export function startFakeMcp({ tools = {}, mode = 'sse', requireKey, delayMs = 0 } = {}) {
  const calls = [];
  const send = (res, msg) => {
    if (mode === 'json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(msg));
    } else {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(frame(msg));
    }
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      let msg;
      try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400); res.end(); return; }
      const call = { method: msg.method, name: msg.params?.name, args: msg.params?.arguments, headers: req.headers, url: req.url };
      calls.push(call);
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      if (res.destroyed || res.writableEnded) return;
      if (msg.method === 'initialize') {
        send(res, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'fake', version: '0' } } });
        return;
      }
      if (msg.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
      if (msg.method === 'tools/list') { send(res, { jsonrpc: '2.0', id: msg.id, result: toolsList.result }); return; }
      if (msg.method !== 'tools/call') { send(res, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'no such method' } }); return; }
      if (requireKey !== undefined && req.headers['x-api-key'] !== requireKey) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(unauthorizedBody.replace(/"id":\d+/, `"id":${msg.id}`));
        return;
      }
      const handler = tools[msg.params?.name];
      const out = handler ? await handler(msg.params.arguments, req) : { isError: true, text: 'Error: API request failed: 404 \n{}' };
      if (out && typeof out === 'object' && 'httpStatus' in out) {
        res.writeHead(out.httpStatus, out.location ? { location: out.location } : {});
        res.end();
        return;
      }
      if (out && typeof out === 'object' && out.isError) {
        send(res, { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: out.text }], isError: true } });
        return;
      }
      if (out && typeof out === 'object' && out.rpcError) {
        send(res, { jsonrpc: '2.0', id: msg.id, error: out.rpcError });
        return;
      }
      if (out && typeof out === 'object' && out.raw !== undefined) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(out.raw);
        return;
      }
      send(res, { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(out) }] } });
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}/api/mcp`,
        port,
        calls,
        toolCalls: () => calls.filter((c) => c.method === 'tools/call'),
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
      });
    }));
}

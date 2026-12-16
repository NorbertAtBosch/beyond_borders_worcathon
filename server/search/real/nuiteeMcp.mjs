/**
 * Minimal Nuitee Connect MCP client: JSON-RPC 2.0 over Streamable HTTP (single-frame SSE or JSON answers).
 * Search only: `callTool` refuses every tool outside ALLOWED_TOOLS before any I/O, so no booking can leave the app.
 * The API key is sent only in the `x-api-key` header and never appears in an error message.
 */
import { resolveProxyConfig, isLoopbackHost } from '../../net/proxy.mjs';
import { PROVIDER_USER_AGENT } from './termsGate.mjs';

export const NUITEE_MCP_URL = 'https://mcp.connect.nuitee.com/api/mcp';

export const ALLOWED_TOOLS = Object.freeze([
  'post_hotels_rates',
  'post_flights_rates',
  'search_experience_tours',
  'get_data_places',
  'get_data_flights_airports',
]);

export const FORBIDDEN_TOOL_PATTERN = /book|prebook|cancel|charge|esim|voucher|guest|loyal|amend|verify/i;

// `guestNationality` is an argument, not a tool name, so the pattern cannot hit an allowed tool; check anyway.
for (const name of ALLOWED_TOOLS) {
  if (FORBIDDEN_TOOL_PATTERN.test(name)) throw new Error(`nuitee: allowed tool '${name}' matches the forbidden pattern`);
}

export class NuiteeError extends Error {
  constructor(code, message, status = null, tool = null) {
    super(message);
    this.name = 'NuiteeError';
    this.code = code;
    this.status = status;
    this.tool = tool;
  }
}

const PROTOCOL_VERSION = '2025-03-26';
const upstream = (message, status = null) => new NuiteeError('upstream_unavailable', message, status);

const statusCode = (status) => {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 429) return 'rate_limited';
  return 'upstream_unavailable';
};

function envProxyValues(env) {
  const pick = (...names) => names.map((n) => env?.[n]).find((v) => typeof v === 'string' && v.trim())?.trim();
  return {
    httpProxy: pick('HTTP_PROXY', 'http_proxy'),
    httpsProxy: pick('HTTPS_PROXY', 'https_proxy'),
    noProxy: pick('NO_PROXY', 'no_proxy'),
  };
}

function parseEvents(text, id) {
  for (const raw of text.split(/\r?\n\r?\n/)) {
    const data = raw.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
    if (!data) continue;
    let msg;
    try { msg = JSON.parse(data); } catch { continue; }
    if (msg && msg.id === id) return msg;
  }
  return null;
}

/**
 * @param {{apiKey: string, endpoint?: string, env?: Record<string,string|undefined>, proxy?: {url: string|null},
 *   fetchImpl?: typeof fetch, timeoutMs?: number, maxBytes?: number}} opts
 */
export function createNuiteeClient({
  apiKey, endpoint = NUITEE_MCP_URL, env = process.env, proxy = resolveProxyConfig(env),
  fetchImpl, timeoutMs = 20000, maxBytes = 5_000_000,
} = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new TypeError('nuitee: apiKey is required');
  const url = new URL(endpoint);
  const loopback = isLoopbackHost(url.hostname);
  let nextId = 1;
  let sessionId = null;
  let session = null;
  let undiciMemo = null;

  const loadUndici = () => (undiciMemo ??= import('undici').catch((e) => { undiciMemo = null; throw e; }));

  /** Picks fetch and dispatcher per D2; returns `{doFetch, proxied}`. */
  async function transport() {
    if (fetchImpl) return { doFetch: fetchImpl, proxied: false };
    if (loopback) return { doFetch: globalThis.fetch, proxied: false };
    const { httpProxy, httpsProxy, noProxy } = envProxyValues(env);
    if (!proxy?.url && !httpProxy && !httpsProxy) return { doFetch: globalThis.fetch, proxied: false };
    let undici;
    try { undici = await loadUndici(); } catch { throw upstream('proxy support unavailable'); }
    const dispatcher = proxy?.url
      ? new undici.ProxyAgent(proxy.url)
      : new undici.EnvHttpProxyAgent({ httpProxy, httpsProxy, noProxy });
    return { doFetch: (u, init) => undici.fetch(u, { ...init, dispatcher }), proxied: true };
  }
  let transportMemo = null;
  const getTransport = () => (transportMemo ??= transport().catch((e) => { transportMemo = null; throw e; }));

  async function readBody(res, signal) {
    const reader = res.body?.getReader?.();
    if (!reader) return '';
    const chunks = [];
    let size = 0;
    for (;;) {
      if (signal.aborted) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error('aborted'); }
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { try { await reader.cancel(); } catch { /* ignore */ } throw upstream('response too large'); }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  async function rpc(method, params, { signal, notification = false } = {}) {
    if (signal?.aborted) throw new NuiteeError('aborted', 'aborted');
    const { doFetch, proxied } = await getTransport();
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (loopback || proxied || fetchImpl))) {
      throw upstream('endpoint must be https');
    }
    const id = notification ? undefined : nextId++;
    const body = JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id }), method, params });
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-api-key': apiKey,
      'user-agent': PROVIDER_USER_AGENT,
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;
    const timeout = AbortSignal.timeout(timeoutMs);
    const merged = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const res = await doFetch(url.href, { method: 'POST', headers, body, redirect: 'manual', signal: merged });
      const sid = res.headers?.get?.('mcp-session-id');
      if (sid) sessionId = sid;
      if (res.status < 200 || res.status >= 300) {
        try { await res.body?.cancel?.(); } catch { /* ignore */ }
        throw new NuiteeError(statusCode(res.status), `HTTP ${res.status}`, res.status);
      }
      if (notification) { try { await res.body?.cancel?.(); } catch { /* ignore */ } return null; }
      const text = await readBody(res, merged);
      const ct = String(res.headers?.get?.('content-type') ?? '').toLowerCase();
      let msg;
      if (ct.includes('text/event-stream')) {
        msg = parseEvents(text, id);
      } else {
        try { msg = JSON.parse(text); } catch { msg = null; }
        if (msg && msg.id !== id) msg = null;
      }
      if (!msg) throw upstream('unreadable response');
      if (msg.error) throw upstream(`rpc error ${Number.isFinite(msg.error.code) ? msg.error.code : 'unknown'}`);
      return msg.result;
    } catch (e) {
      if (e instanceof NuiteeError) throw e;
      if (signal?.aborted) throw new NuiteeError('aborted', 'aborted');
      if (timeout.aborted) throw upstream('timed out');
      if (merged.aborted) throw new NuiteeError('aborted', 'aborted');
      throw upstream('network error');
    }
  }

  function ensureSession(signal) {
    if (!session) {
      session = (async () => {
        await rpc('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'beyond-borders', version: '0.1' },
        }, { signal });
        await rpc('notifications/initialized', {}, { signal, notification: true });
      })().catch((e) => { session = null; throw e; });
    }
    return session;
  }

  function unwrap(result) {
    if (result?.isError === true) {
      const text = (result.content ?? []).find((c) => c?.type === 'text')?.text ?? '';
      const status = Number(String(text).match(/API request failed:\s*(\d{3})/)?.[1]);
      throw new NuiteeError(Number.isFinite(status) ? statusCode(status) : 'upstream_unavailable',
        Number.isFinite(status) ? `tool error ${status}` : 'tool error', Number.isFinite(status) ? status : null);
    }
    const sc = result?.structuredContent;
    if (sc && typeof sc === 'object') return sc;
    const text = (result?.content ?? []).find((c) => c?.type === 'text')?.text;
    try { return JSON.parse(text); } catch { throw upstream('unreadable tool payload'); }
  }

  return {
    async callTool(name, args, { signal } = {}) {
      if (!ALLOWED_TOOLS.includes(name) || FORBIDDEN_TOOL_PATTERN.test(name)) {
        throw new NuiteeError('tool_not_allowed', 'tool not allowed', null, name);
      }
      try {
        await ensureSession(signal);
        return unwrap(await rpc('tools/call', { name, arguments: args ?? {} }, { signal }));
      } catch (e) {
        if (e instanceof NuiteeError && !e.tool) e.tool = name;
        throw e;
      }
    },
  };
}

import { resolveProxyConfig, isLoopbackHost } from './proxy.mjs';

/** Generic User-Agent shared with the geocoder; carries no personal data. */
export const DEFAULT_USER_AGENT = 'beyond-borders-prototype/0.1';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class OutboundError extends Error {
  /**
   * @param {'host_not_allowed'|'timeout'|'network'|'upstream_status'|'too_large'|'bad_content_type'|'too_many_redirects'} code
   * @param {string} message
   * @param {{ status?: number|null, url?: string|URL|null }} [info]
   */
  constructor(code, message, { status = null, url = null } = {}) {
    super(message);
    this.name = 'OutboundError';
    this.code = code;
    this.status = status;
    this.url = hostOf(url);
  }
}

/** Host only: never userinfo, path or query. */
function hostOf(url) {
  if (!url) return null;
  try {
    return new URL(String(url)).host;
  } catch {
    return null;
  }
}

/**
 * Allow-listed, size-capped, timeout-bound GET helper that honours APP_PROXY_URL.
 * @param {{ allowHosts: string[], userAgent?: string, timeoutMs?: number, maxBytes?: number, maxRedirects?: number, proxy?: ReturnType<typeof resolveProxyConfig>, fetchImpl?: (url: string, init: object) => Promise<Response> }} opts
 */
export function createOutboundFetch({
  allowHosts,
  userAgent = DEFAULT_USER_AGENT,
  timeoutMs = 10000,
  maxBytes = 2_000_000,
  maxRedirects = 3,
  proxy = resolveProxyConfig(process.env, { inheritEnv: true }),
  fetchImpl,
} = {}) {
  if (!Array.isArray(allowHosts) || allowHosts.length === 0) {
    throw new TypeError('allowHosts must be a non-empty array of hostnames');
  }
  const allowed = new Set(allowHosts.map((h) => String(h).toLowerCase()));

  let proxied = null;
  /** undici fetch + ProxyAgent, imported lazily and memoised. */
  function getProxied() {
    proxied ??= (async () => {
      const { fetch: doFetch, ProxyAgent, EnvHttpProxyAgent } = await import('undici');
      const dispatcher = proxy.source === 'env'
        ? new EnvHttpProxyAgent({ httpProxy: proxy.url, httpsProxy: proxy.url, noProxy: proxy.noProxy ?? '' })
        : new ProxyAgent(proxy.url);
      return { doFetch, dispatcher };
    })().catch((err) => {
      proxied = null;
      throw err;
    });
    return proxied;
  }

  async function send(url, init) {
    if (fetchImpl) return fetchImpl(url.href, init);
    if (!proxy?.url || isLoopbackHost(url.hostname)) return globalThis.fetch(url, init);
    const { doFetch, dispatcher } = await getProxied();
    return doFetch(url, { ...init, dispatcher });
  }

  function checkUrl(url) {
    const host = url.hostname.toLowerCase();
    if (!allowed.has(host)) throw new OutboundError('host_not_allowed', 'host not allowed', { url });
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (isLoopbackHost(host) || proxy?.url))) {
      throw new OutboundError('host_not_allowed', 'insecure or unsupported scheme', { url });
    }
  }

  const isAbort = (err) => err?.name === 'TimeoutError' || err?.name === 'AbortError';

  async function get(
    input,
    { accept = '*/*', expectTypes, maxBytes: limit = maxBytes, timeoutMs: ms = timeoutMs } = {},
  ) {
    const signal = AbortSignal.timeout(ms);
    let url;
    try {
      url = new URL(String(input));
    } catch {
      throw new OutboundError('host_not_allowed', 'invalid URL');
    }
    try {
      for (let hops = 0; ; hops++) {
        checkUrl(url);
        let res;
        try {
          res = await send(url, {
            method: 'GET',
            redirect: 'manual',
            headers: { 'user-agent': userAgent, accept },
            signal,
          });
        } catch (err) {
          if (err instanceof OutboundError) throw err;
          if (isAbort(err) || signal.aborted) throw new OutboundError('timeout', 'request timed out', { url });
          throw new OutboundError('network', 'network error', { url });
        }
        const location = res.headers.get('location');
        if (REDIRECT_STATUSES.has(res.status) && location) {
          await res.body?.cancel().catch(() => {});
          if (hops >= maxRedirects) throw new OutboundError('too_many_redirects', 'too many redirects', { url });
          try {
            url = new URL(location, url);
          } catch {
            throw new OutboundError('upstream_status', 'invalid redirect', { status: res.status, url });
          }
          continue;
        }
        if (res.status < 200 || res.status > 299) {
          await res.body?.cancel().catch(() => {});
          throw new OutboundError('upstream_status', `upstream responded ${res.status}`, { status: res.status, url });
        }
        const contentType = res.headers.get('content-type') ?? '';
        if (expectTypes) {
          const type = contentType.split(';')[0].trim().toLowerCase();
          if (!expectTypes.some((t) => String(t).toLowerCase() === type)) {
            await res.body?.cancel().catch(() => {});
            throw new OutboundError('bad_content_type', 'unexpected content type', { status: res.status, url });
          }
        }
        const declared = Number(res.headers.get('content-length'));
        if (res.headers.get('content-length') && declared > limit) {
          await res.body?.cancel().catch(() => {});
          throw new OutboundError('too_large', 'response too large', { status: res.status, url });
        }
        const chunks = [];
        let total = 0;
        try {
          if (res.body) {
            for await (const chunk of res.body) {
              total += chunk.length;
              if (total > limit) {
                await res.body.cancel().catch(() => {});
                throw new OutboundError('too_large', 'response too large', { status: res.status, url });
              }
              chunks.push(chunk);
            }
          }
        } catch (err) {
          if (err instanceof OutboundError) throw err;
          if (isAbort(err) || signal.aborted) throw new OutboundError('timeout', 'request timed out', { url });
          throw new OutboundError('network', 'network error', { url });
        }
        return { status: res.status, url: url.href, contentType, body: Buffer.concat(chunks) };
      }
    } catch (err) {
      if (err instanceof OutboundError) throw err;
      throw new OutboundError('network', 'network error');
    }
  }

  async function getJson(url, opts = {}) {
    const res = await get(url, { ...opts, accept: 'application/json', expectTypes: ['application/json'] });
    try {
      return JSON.parse(res.body.toString('utf8'));
    } catch {
      throw new OutboundError('upstream_status', 'invalid JSON', { status: res.status, url: res.url });
    }
  }

  return { get, getJson };
}

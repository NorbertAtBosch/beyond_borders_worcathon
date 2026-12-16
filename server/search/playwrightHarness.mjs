/** Read-only Playwright browser for future real-site adapters. */
import { resolveProxyConfig, browserProxyOptions, redactProxyUrl } from '../net/proxy.mjs';

export class HarnessError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'HarnessError';
    this.code = code;
  }
}

export class ReadOnlyViolationError extends Error {
  /** @param {{method:string,url:string,reason:string}[]} violations */
  constructor(violations) {
    super(`Read-only browser blocked ${violations.length} request(s): ${violations.map((v) => `${v.method} ${v.url} (${v.reason})`).join('; ')}`);
    this.name = 'ReadOnlyViolationError';
    this.code = 'read_only_violation';
    this.violations = violations;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const STATIC_TYPES = new Set(['image', 'font', 'stylesheet']);

/** Lowercase hostname of a URL, or '' when it does not parse. */
export function landingHost(finalUrl) {
  try {
    return new URL(String(finalUrl)).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** True when host equals an allowed host or is a subdomain of one. */
export function isHostAllowed(host, allowHosts) {
  const h = String(host || '').toLowerCase();
  if (!h) return false;
  return (allowHosts || []).some((a) => {
    const x = String(a).toLowerCase();
    return h === x || h.endsWith(`.${x}`);
  });
}

/** Chromium launch options; the proxy (when set) is applied at launch level. */
export function launchOptions({ headless, proxy }) {
  const opts = browserProxyOptions(proxy);
  return { headless, ...(opts ? { proxy: opts } : {}) };
}

/**
 * @param {{headless?: boolean, allowHosts: string[], userAgent?: string, javaScriptEnabled?: boolean, locale?: string, proxy?: ReturnType<typeof resolveProxyConfig>}} opts
 */
export function createReadOnlyBrowser({ headless = true, allowHosts, formPostHosts = [], userAgent, javaScriptEnabled = true, locale, proxy = resolveProxyConfig(process.env) } = {}) {
  const hosts = (allowHosts || []).map((h) => h.toLowerCase());
  const hostAllowed = (host) => isHostAllowed(host, hosts);
  const postHosts = (formPostHosts || []).map((h) => String(h).toLowerCase());
  const isLoopback = (h) => h === '127.0.0.1' || h === 'localhost';
  let browser = null;
  let launching = null;

  async function launch() {
    if (browser) return browser;
    launching ??= (async () => {
      const { chromium } = await import('playwright');
      try {
        browser = await chromium.launch(launchOptions({ headless, proxy }));
      } catch (e) {
        if (/Executable doesn't exist|playwright install/i.test(String(e?.message))) {
          throw new HarnessError('browser_missing', 'Run: npx playwright install chromium');
        }
        if (e instanceof Error) e.message = redactProxyUrl(e.message);
        throw e;
      } finally {
        launching = null;
      }
      return browser;
    })();
    return launching;
  }

  return {
    /**
     * Run fn(page) in a fresh, storage-less context; throws if any write was attempted.
     * @template T
     * @param {(page: import('playwright').Page) => Promise<T>} fn
     * @param {{signal?: AbortSignal}} [opts]
     * @returns {Promise<T>}
     */
    async withPage(fn, { signal } = {}) {
      if (signal?.aborted) throw new HarnessError('aborted', 'Search was cancelled.');
      const b = await launch();
      const context = await b.newContext({ acceptDownloads: false, serviceWorkers: 'block', ...(userAgent ? { userAgent } : {}), javaScriptEnabled, ...(locale ? { locale } : {}) });
      const violations = [];
      let posted = false;
      const postForm = async (url, fields, { timeoutMs = 15000 } = {}) => {
        if (signal?.aborted) throw new HarnessError('aborted', 'Search was cancelled.');
        const refuse = (reason) => {
          const v = { method: 'POST', url: String(url), reason };
          violations.push(v);
          throw new ReadOnlyViolationError([v]);
        };
        let u;
        try { u = new URL(String(url)); } catch { return refuse('write method'); }
        const host = u.hostname.toLowerCase();
        const protocolOk = u.protocol === 'https:' || (u.protocol === 'http:' && isLoopback(host));
        if (!protocolOk || !postHosts.includes(host)) return refuse('write method');
        if (posted) return refuse('write limit');
        posted = true;
        try {
          const res = await context.request.post(u.href, {
            form: fields, maxRedirects: 0, failOnStatusCode: false, timeout: timeoutMs,
            headers: userAgent ? { 'user-agent': userAgent } : undefined,
          });
          return { status: res.status(), location: res.headers().location ?? null };
        } catch (e) {
          if (e instanceof Error) e.message = redactProxyUrl(e.message);
          throw e;
        }
      };
      const onAbort = () => context.close().catch(() => {});
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        await context.route('**/*', async (route) => {
          const request = route.request();
          const method = request.method().toUpperCase();
          const url = request.url();
          if (!SAFE_METHODS.has(method)) {
            violations.push({ method, url, reason: 'write method' });
            return route.abort('blockedbyclient');
          }
          let host = '';
          try {
            const u = new URL(url);
            if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return route.continue();
            host = u.hostname.toLowerCase();
          } catch {
            return route.abort('blockedbyclient');
          }
          if (!hostAllowed(host) && !STATIC_TYPES.has(request.resourceType())) {
            violations.push({ method, url, reason: 'host not allowed' });
            return route.abort('blockedbyclient');
          }
          return route.continue();
        });
        const page = await context.newPage();
        let result;
        try {
          result = await fn(page, { postForm });
        } catch (e) {
          if (violations.length) throw new ReadOnlyViolationError(violations);
          throw e;
        }
        if (violations.length) throw new ReadOnlyViolationError(violations);
        return result;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        await context.close().catch(() => {});
      }
    },
    async close() {
      const b = browser ?? (await launching?.catch(() => null));
      browser = null;
      await b?.close().catch(() => {});
    },
  };
}

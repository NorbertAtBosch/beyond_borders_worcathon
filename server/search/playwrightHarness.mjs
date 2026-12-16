/** Read-only Playwright browser for future real-site adapters. */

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

/**
 * @param {{headless?: boolean, allowHosts: string[], userAgent?: string}} opts
 */
export function createReadOnlyBrowser({ headless = true, allowHosts, userAgent } = {}) {
  const hosts = (allowHosts || []).map((h) => h.toLowerCase());
  const hostAllowed = (host) => hosts.some((h) => host === h || host.endsWith(`.${h}`));
  let browser = null;
  let launching = null;

  async function launch() {
    if (browser) return browser;
    launching ??= (async () => {
      const { chromium } = await import('playwright');
      try {
        browser = await chromium.launch({ headless });
      } catch (e) {
        if (/Executable doesn't exist|playwright install/i.test(String(e?.message))) {
          throw new HarnessError('browser_missing', 'Run: npx playwright install chromium');
        }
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
      const context = await b.newContext({ acceptDownloads: false, serviceWorkers: 'block', ...(userAgent ? { userAgent } : {}) });
      const violations = [];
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
          result = await fn(page);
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

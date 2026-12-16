/** App-level outbound proxy setting (APP_PROXY_URL): parsing, redaction and per-consumer shapes. */

export const PROXY_ENV_VAR = 'APP_PROXY_URL';
export const NO_PROXY_HOSTS = 'localhost,127.0.0.1';

const PROXY_KEYS = new Set(['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY']);
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Hide userinfo in any text: `scheme://user:pass@` and a bare `user:pass@host`.
 * @param {string} text
 */
export function redactProxyUrl(text) {
  return String(text)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/(^|[\s"'(])[^\s/@:"']+:[^\s/@"']+@(?=[^\s@])/g, '$1***@');
}

/** Redact an unparsed raw value: everything up to the last `@` is treated as userinfo. */
function redactRawValue(raw) {
  const at = raw.lastIndexOf('@');
  if (at < 0) return raw;
  const scheme = raw.match(SCHEME_RE)?.[0] ?? '';
  return `${scheme}***${raw.slice(at)}`;
}

/** @returns {{ url: string } | { reason: string }} */
function parseProxy(raw) {
  const hasScheme = SCHEME_RE.test(raw);
  const withScheme = hasScheme ? raw : `http://${raw}`;
  const scheme = withScheme.slice(0, withScheme.indexOf(':')).toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') return { reason: 'unsupported scheme' };
  const rest = withScheme.slice(withScheme.indexOf('//') + 2);
  const authority = rest.split(/[/?#]/)[0];
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
  const portMatch = hostPort.match(/:([^:\]]*)$/);
  const host = portMatch ? hostPort.slice(0, -portMatch[0].length) : hostPort;
  if (!host) return { reason: 'missing host' };
  if (portMatch) {
    const port = Number(portMatch[1]);
    if (!/^\d+$/.test(portMatch[1]) || port < 1 || port > 65535) return { reason: 'missing or invalid port' };
  } else if (!hasScheme) {
    return { reason: 'missing or invalid port' };
  }
  let u;
  try {
    u = new URL(withScheme);
  } catch {
    return { reason: 'unparseable' };
  }
  if (u.pathname !== '/' || u.search || u.hash) return { reason: 'unexpected path' };
  const cred = u.username ? `${u.username}${u.password ? `:${u.password}` : ''}@` : '';
  return { url: `${u.protocol}//${cred}${u.host}` };
}

/**
 * Resolve APP_PROXY_URL. Pure: never throws, never logs, never mutates `env`.
 * @param {Record<string, string|undefined>} [env]
 * @returns {{url: string|null, display: string|null, source: 'app'|'inherited', warning?: string}}
 */
export function resolveProxyConfig(env = process.env) {
  const none = { url: null, display: null, source: 'inherited' };
  let raw;
  try {
    raw = String(env?.[PROXY_ENV_VAR] ?? '').trim();
  } catch {
    return none;
  }
  if (!raw) return none;
  let parsed;
  try {
    parsed = parseProxy(raw);
  } catch {
    parsed = { reason: 'unparseable' };
  }
  if ('reason' in parsed) {
    return {
      ...none,
      warning: `${PROXY_ENV_VAR} is invalid (${parsed.reason}): "${redactRawValue(raw)}"; falling back to the inherited proxy environment.`,
    };
  }
  return { url: parsed.url, display: redactProxyUrl(parsed.url), source: 'app' };
}

/**
 * Env for the CLI child, or null when there is no override (caller then passes no `env`).
 * @param {Record<string, string|undefined>} baseEnv
 * @param {{url: string|null}} proxy
 */
export function buildChildEnv(baseEnv, proxy) {
  if (!proxy?.url) return null;
  const env = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (!PROXY_KEYS.has(k.toUpperCase())) env[k] = v;
  }
  for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy']) env[k] = proxy.url;
  env.NO_PROXY = NO_PROXY_HOSTS;
  env.no_proxy = NO_PROXY_HOSTS;
  return env;
}

/** Playwright `proxy` launch option; `server` never carries credentials. */
export function browserProxyOptions(proxy) {
  if (!proxy?.url) return undefined;
  const u = new URL(proxy.url);
  return {
    server: `${u.protocol}//${u.host}`,
    bypass: NO_PROXY_HOSTS,
    ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
    ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
  };
}

/** @param {string} hostname */
export function isLoopbackHost(hostname) {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(hostname).toLowerCase());
}

/** One redacted startup log line. */
export function describeProxy(proxy) {
  return proxy?.url
    ? `[proxy] using ${PROXY_ENV_VAR} ${proxy.display} (NO_PROXY=${NO_PROXY_HOSTS})`
    : `[proxy] ${PROXY_ENV_VAR} not set; inheriting proxy environment`;
}

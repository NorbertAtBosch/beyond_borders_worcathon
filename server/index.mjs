import { spawn } from 'node:child_process';
import { HOST, startServer } from './app.mjs';
import { loadAdapters } from './search/registry.mjs';
import { resolveProxyConfig, describeProxy, PROXY_ENV_VAR } from './net/proxy.mjs';

const PORT = Number(process.env.PORT) || 4173;

// Fail fast on an unknown TRAVEL_PROVIDERS id instead of on the first search.
const adapters = loadAdapters(process.env);

const proxy = resolveProxyConfig(process.env);
if (proxy.warning) console.warn(`[proxy] ${proxy.warning}`);
else if (process.env[PROXY_ENV_VAR]?.trim()) console.log(describeProxy(proxy));
if (proxy.url) {
  import('undici').catch(() => console.warn('[proxy] undici is not installed; run npm install (geocoder cannot use APP_PROXY_URL)'));
}

await startServer(PORT, { adapters });
const url = `http://${HOST}:${PORT}`;
console.log(`Travel agent prototype running at ${url}`);
if (process.argv.includes('--open') && process.platform === 'win32') {
  spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' }).unref();
}

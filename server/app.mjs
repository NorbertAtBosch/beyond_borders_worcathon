import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendError, sendJson } from './http.mjs';
import { createAgentRoutes } from './routes/agent.mjs';
import { createSearchRoutes } from './routes/search.mjs';
import { createGeocodeRoutes } from './routes/geocode.mjs';
import { createPhotoRoutes } from './routes/photos.mjs';
import { createBookingRoutes } from './routes/booking.mjs';
import { createFactsRoutes } from './routes/facts.mjs';
import { providerIds } from './search/registry.mjs';
import { termsExceptions } from './search/real/termsGate.mjs';

/** The only address the server ever binds to. */
export const HOST = '127.0.0.1';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = path.join(ROOT, 'web');
const LEAFLET_DIR = path.join(ROOT, 'node_modules', 'leaflet', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

/**
 * Trust-boundary check for /api requests: the Host header must name this loopback
 * server (stops DNS rebinding), and a POST must be JSON from a same-origin page
 * (or from a client that sends no Origin at all).
 * @returns {boolean} true when the request may proceed
 */
export function isTrustedRequest(req) {
  const port = req.socket?.localPort;
  const allowed = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const host = String(req.headers.host || '').toLowerCase();
  if (!allowed.has(host)) return false;
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return false;
  const origin = req.headers.origin;
  return origin === undefined || origin === `http://${host}`;
}

/** Resolve a request path inside baseDir, or null when it escapes. */
function safeJoin(baseDir, rel) {
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const full = path.resolve(baseDir, '.' + path.sep + decoded);
  return full === baseDir || full.startsWith(baseDir + path.sep) ? full : null;
}

function serveFile(res, file) {
  return new Promise((resolve) => {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return resolve(false);
      res.writeHead(200, {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'content-length': st.size,
      });
      const stream = fs.createReadStream(file);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
      resolve(true);
    });
  });
}

/** @returns {'found'|'missing'} */
function claudeCliStatus() {
  const cmd = process.env.CLAUDE_CMD || 'claude';
  if (path.isAbsolute(cmd)) return fs.existsSync(cmd) ? 'found' : 'missing';
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      if (fs.existsSync(path.join(dir, cmd + ext))) return 'found';
    }
  }
  return 'missing';
}

/** Mirrors loadFallback without building the adapter. */
function healthFallback(providers) {
  const v = (process.env.TRAVEL_FALLBACK || 'fixture').trim() || 'fixture';
  return v === 'fixture' && !providers.includes('fixture') ? 'fixture' : null;
}

/**
 * Create the app and listen on HOST.
 * @param {number} port 0 picks a free port
 * @param {Parameters<typeof createApp>[0]} [deps]
 * @returns {Promise<http.Server>}
 */
export function startServer(port, deps) {
  const server = createApp(deps);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => resolve(server));
  });
}

/**
 * Build the HTTP server (not yet listening).
 * @param {{agentRuntime?: any, adapters?: any, fallback?: any, geocoder?: any, bookingService?: any, photoService?: any, factsRuntime?: any, factsGrounding?: any}} [deps]
 * @returns {http.Server}
 */
export function createApp({ agentRuntime, adapters, fallback, geocoder, bookingService, photoService, factsRuntime, factsGrounding } = {}) {
  const routes = [
    createAgentRoutes({ agentRuntime }),
    createSearchRoutes({ adapters, fallback }),
    createGeocodeRoutes({ geocoder }),
    createPhotoRoutes({ photoService }),
    createBookingRoutes({ bookingService }),
    createFactsRoutes({ factsRuntime, factsGrounding }),
  ];

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');

      if (url.pathname.startsWith('/api/') && !isTrustedRequest(req)) {
        return sendError(res, 403, 'forbidden_origin', 'Requests must come from this app on the local server.');
      }

      if (req.method === 'GET' && url.pathname === '/api/health') {
        const providers = providerIds(process.env);
        const excepted = new Set(termsExceptions().map((e) => e.providerId));
        return sendJson(res, 200, {
          ok: true,
          claudeCli: claudeCliStatus(),
          providers,
          fallback: healthFallback(providers),
          termsExceptions: providers.filter((id) => excepted.has(id)),
        });
      }

      for (const route of routes) {
        if (await route(req, res, url)) return;
      }

      if (url.pathname.startsWith('/api/')) {
        return sendError(res, 404, 'not_found', 'No such endpoint.');
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        const vendor = '/vendor/leaflet/';
        let file = null;
        if (url.pathname.startsWith(vendor)) {
          file = safeJoin(LEAFLET_DIR, url.pathname.slice(vendor.length));
        } else {
          file = safeJoin(WEB_DIR, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
        }
        if (file && (await serveFile(res, file))) return;
      }

      sendError(res, 404, 'not_found', 'Not found.');
    } catch (e) {
      if (!res.headersSent) sendError(res, 500, 'internal_error', 'Unexpected server error.');
      else res.end();
    }
  });
}

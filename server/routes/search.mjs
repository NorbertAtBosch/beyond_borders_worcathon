import { readJson, sendError, sendJson } from '../http.mjs';
import { validateTripRequest } from '../agent/schema.mjs';
import { createRegistry, loadAdapters, loadFallback, searchWithFallback } from '../search/registry.mjs';

/**
 * POST /api/search body {request} -> {offers, errors, fallback}
 * @param {{adapters?: import('../search/SearchAdapter.mjs').SearchAdapter[], fallback?: import('../search/SearchAdapter.mjs').SearchAdapter|null}} [deps]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) => Promise<boolean>}
 */
export function createSearchRoutes(deps) {
  let registry = null;
  const getRegistry = () => (registry ??= createRegistry(deps?.adapters ?? loadAdapters(process.env)));

  let fallback;
  const getFallback = () => (fallback ??= deps?.fallback === undefined ? loadFallback(process.env) : deps.fallback);

  return async (req, res, url) => {
    if (url.pathname !== '/api/search') return false;
    if (req.method !== 'POST') {
      sendError(res, 405, 'method_not_allowed', 'Use POST for /api/search.');
      return true;
    }
    let body;
    try {
      body = await readJson(req, res);
    } catch {
      return true;
    }
    const check = validateTripRequest(body?.request);
    if (!check.ok) {
      sendError(res, 400, 'bad_request', check.errors.join('; '));
      return true;
    }
    try {
      sendJson(res, 200, await searchWithFallback(getRegistry(), body.request, { fallback: getFallback(), log: (m) => console.warn(m) }));
    } catch (e) {
      sendError(res, 500, 'search_failed', e?.message || 'Search failed.');
    }
    return true;
  };
}

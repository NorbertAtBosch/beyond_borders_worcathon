import { sendJson, sendError } from '../http.mjs';
import { createDefaultGeocoder } from '../geo/nominatim.mjs';

/**
 * GET /api/geocode?q=
 * @param {{ geocoder?: { geocode: (q: string) => Promise<{name:string,lat:number,lon:number}|null> } }} [deps]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) => Promise<boolean>}
 */
export function createGeocodeRoutes(deps) {
  let geocoder = deps?.geocoder;
  return async (req, res, url) => {
    if (url.pathname !== '/api/geocode' || req.method !== 'GET') return false;
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) {
      sendError(res, 400, 'bad_request', 'Query parameter q is required.');
      return true;
    }
    geocoder ??= createDefaultGeocoder();
    try {
      const place = await geocoder.geocode(q);
      if (!place) sendError(res, 404, 'not_found', `No place found for '${q}'.`);
      else sendJson(res, 200, place);
    } catch {
      sendError(res, 502, 'geocoder_unavailable', 'Map search is unavailable right now.');
    }
    return true;
  };
}

import { createBookingService } from '../booking/bookingService.mjs';
import { readJson, sendError, sendJson } from '../http.mjs';

/**
 * Routes for the simulated booking flow.
 * @param {{bookingService?: ReturnType<typeof createBookingService>}} [deps]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) => Promise<boolean>}
 */
export function createBookingRoutes(deps) {
  const service = deps?.bookingService ?? createBookingService();

  return async (req, res, url) => {
    if (req.method !== 'POST') return false;
    const prepare = url.pathname === '/api/booking/prepare';
    if (!prepare && url.pathname !== '/api/booking/confirm') return false;

    let body;
    try {
      body = await readJson(req, res);
    } catch {
      return true; // readJson already answered
    }
    try {
      if (!body || typeof body !== 'object') throw Object.assign(new Error('A JSON object body is required.'), { status: 400, code: 'bad_request' });
      if (prepare) sendJson(res, 200, service.prepare(body.trip));
      else sendJson(res, 200, service.confirm(body.confirmToken));
    } catch (e) {
      sendError(res, e.status ?? 500, e.code ?? 'internal_error', e.message);
    }
    return true;
  };
}

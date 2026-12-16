/** Thin client for the local server API. */

export class ApiError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

/**
 * @param {string} url
 * @param {RequestInit} [init]
 */
async function call(url, init) {
  let res;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError('network', 'Could not reach the local server. Is it running?');
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON body handled below
  }
  if (!res.ok || (body && body.error)) {
    throw new ApiError(body?.error || 'http_' + res.status, body?.message || `Request failed (${res.status}).`);
  }
  return body;
}

/** @param {string} url @param {unknown} payload @param {RequestInit} [init] */
function post(url, payload, init = {}) {
  return call(url, {
    ...init,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export const agentTurn = (conversation) => post('/api/agent/turn', { conversation });
export const search = (request) => post('/api/search', { request });
export const geocode = (q) => call('/api/geocode?q=' + encodeURIComponent(q));
export const prepareBooking = (trip) => post('/api/booking/prepare', { trip });
export const confirmBooking = (token) => post('/api/booking/confirm', { confirmToken: token });

/** AI-written historical facts for a destination. */
export async function destinationFacts({ destination, startDate }, { signal } = {}) {
  return post('/api/destination-facts', { destination, startDate }, { signal });
}

/** Photo metadata for a destination, or null when none exists. */
export async function destinationPhoto(name) {
  try {
    return await call('/api/destination-photo?name=' + encodeURIComponent(name));
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not_found') return null;
    throw e;
  }
}

/** Hero and landmark photo metadata for a destination, or null when none exists. */
export async function destinationPhotos(name) {
  try {
    return await call('/api/destination-photos?name=' + encodeURIComponent(name));
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not_found') return null;
    throw e;
  }
}

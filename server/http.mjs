/** Small HTTP helpers shared by route modules. */

const MAX_BODY = 64 * 1024;

/**
 * Send a JSON response.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} body
 */
export function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
  });
  res.end(data);
}

/**
 * Send an error response `{ error, message }`.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {string} code
 * @param {string} message
 */
export function sendError(res, status, code, message) {
  sendJson(res, status, { error: code, message });
}

/**
 * Read and parse a JSON request body (64 KB limit).
 * Rejects with an error carrying `status`, `code` and `message`.
 * On oversize it also sends 413 `{error:"payload_too_large"}`.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} [res]
 * @returns {Promise<any>}
 */
export function readJson(req, res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (status, code, message) => {
      if (done) return;
      done = true;
      if (res && !res.headersSent) sendError(res, status, code, message);
      reject(Object.assign(new Error(message), { status, code }));
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        fail(413, 'payload_too_large', 'Request body is larger than 64 KB.');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
      } catch {
        const message = 'Request body is not valid JSON.';
        if (res && !res.headersSent) sendError(res, 400, 'bad_json', message);
        reject(Object.assign(new Error(message), { status: 400, code: 'bad_json' }));
      }
    });
    req.on('error', (e) => fail(400, 'bad_request', e.message));
  });
}

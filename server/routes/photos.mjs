import { sendJson, sendError } from '../http.mjs';
import { createDefaultPhotoService } from '../photos/fixturePhotos.mjs';

const IMAGE_PREFIX = '/api/destination-photo/image/';
const KEY_RE = /^[a-f0-9]{16}$/;
const MAX_NAME = 100;
const PHOTOS_PATH = '/api/destination-photos';

function publicPhoto(meta) {
  const { key, title, src, width, height, alt, author, licence, licenceUrl, sourceUrl } = meta;
  return { key, name: meta.name, title, src, width, height, alt, author, licence, licenceUrl, sourceUrl };
}

/**
 * GET /api/destination-photo?name=  and  GET /api/destination-photo/image/<key>
 * @param {{ photoService?: { lookup: (name: string) => Promise<any|null>, readImage: (key: string) => Promise<{contentType: string, body: Buffer}|null> } }} [deps]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) => Promise<boolean>}
 */
export function createPhotoRoutes(deps) {
  let photoService = deps?.photoService;
  return async (req, res, url) => {
    const isImage = url.pathname.startsWith(IMAGE_PREFIX);
    if (!isImage && url.pathname !== '/api/destination-photo' && url.pathname !== PHOTOS_PATH) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    photoService ??= createDefaultPhotoService();

    if (isImage) {
      const key = url.pathname.slice(IMAGE_PREFIX.length);
      let image = null;
      if (KEY_RE.test(key)) {
        try {
          image = await photoService.readImage(key);
        } catch {
          image = null;
        }
      }
      if (!image) {
        sendError(res, 404, 'not_found', 'No such photo.');
        return true;
      }
      res.writeHead(200, {
        'content-type': image.contentType,
        'content-length': image.body.length,
        'cache-control': 'private, max-age=604800',
        'x-content-type-options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : image.body);
      return true;
    }

    const name = (url.searchParams.get('name') || '').trim();
    if (!name || name.length > MAX_NAME) {
      sendError(res, 400, 'bad_request', 'Query parameter name is required (max 100 characters).');
      return true;
    }
    if (url.pathname === PHOTOS_PATH) {
      let hero = null;
      let heroFailed = false;
      try {
        hero = (await photoService.lookup(name)) || null;
      } catch {
        heroFailed = true;
      }
      let landmarks = [];
      if (typeof photoService.landmarks === 'function') {
        try {
          landmarks = (await photoService.landmarks(name)) || [];
        } catch {
          landmarks = [];
        }
      }
      if (!hero && landmarks.length === 0) {
        if (heroFailed) sendError(res, 502, 'photo_unavailable', 'Destination photos are unavailable right now.');
        else sendError(res, 404, 'not_found', `No photos found for '${name}'.`);
        return true;
      }
      sendJson(res, 200, {
        name,
        hero: hero ? publicPhoto(hero) : null,
        landmarks: landmarks.map((l) => ({ ...publicPhoto(l), landmark: l.landmark })),
      });
      return true;
    }
    try {
      const meta = await photoService.lookup(name);
      if (!meta) {
        sendError(res, 404, 'not_found', `No photo found for '${name}'.`);
      } else {
        sendJson(res, 200, publicPhoto(meta));
      }
    } catch {
      sendError(res, 502, 'photo_unavailable', 'Destination photos are unavailable right now.');
    }
    return true;
  };
}

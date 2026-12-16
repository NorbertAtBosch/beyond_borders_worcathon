import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createWikimediaPhotoService, photoKey } from './wikimedia.mjs';

const DIR = new URL('../../fixtures/photos/', import.meta.url);
const KEY_RE = /^[a-f0-9]{16}$/;
const normalize = (name) => String(name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 100);

/** Local, network-free photo source backed by fixtures/photos/index.json. */
export function createFixturePhotoService() {
  const entries = JSON.parse(readFileSync(new URL('index.json', DIR), 'utf8'));
  const byKey = new Map();
  for (const [name, { file, ...rest }] of Object.entries(entries)) {
    const key = photoKey(name);
    byKey.set(key, {
      file,
      meta: { key, name, ...rest, src: `/api/destination-photo/image/${key}`, ext: 'jpg', contentType: 'image/jpeg' },
    });
  }
  return {
    async lookup(name) {
      return byKey.get(photoKey(normalize(name)))?.meta ?? null;
    },
    async readImage(key) {
      if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
      const hit = byKey.get(key);
      if (!hit) return null;
      try {
        return { contentType: 'image/jpeg', body: await readFile(new URL(hit.file, DIR)) };
      } catch {
        return null;
      }
    },
  };
}

/** Photo source that never has a photo. */
export function createOffPhotoService() {
  return { lookup: async () => null, readImage: async () => null };
}

/** Pick the photo source from TRAVEL_PHOTOS (fixture | off | anything else = Wikimedia). */
export function createDefaultPhotoService(env = process.env) {
  if (env.TRAVEL_PHOTOS === 'fixture') return createFixturePhotoService();
  if (env.TRAVEL_PHOTOS === 'off') return createOffPhotoService();
  return createWikimediaPhotoService();
}

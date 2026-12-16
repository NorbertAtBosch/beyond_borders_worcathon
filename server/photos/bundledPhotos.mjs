import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { photoKey } from './wikimedia.mjs';

const DEFAULT_DIR = new URL('../../data/photos/', import.meta.url);
const KEY_RE = /^[a-f0-9]{16}$/;
const SRC_PREFIX = '/api/destination-photo/image/';
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Lower-case, diacritics-free, whitespace-collapsed name, cut at the first "," or "(". */
export function bundledCitySlug(name) {
  return String(name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[,(]/)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

function loadIndex(dir) {
  try {
    const raw = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function metaFor(key, name, title, photo) {
  const ext = String(photo.file).split('.').pop().toLowerCase();
  const { file, ...rest } = photo;
  return {
    ...rest,
    key,
    name,
    title,
    src: `${SRC_PREFIX}${key}`,
    ext: ext === 'jpeg' ? 'jpg' : ext,
    contentType: TYPES[ext] ?? 'image/jpeg',
  };
}

/**
 * Offline photo source backed by an index.json of cities with a hero and landmarks.
 * @param {{ dir?: URL }} [opts]
 */
export function createBundledPhotoService({ dir = DEFAULT_DIR } = {}) {
  const index = loadIndex(dir);
  const byName = new Map();
  const byKey = new Map();
  const cities = [];
  for (const [slug, city] of Object.entries(index)) {
    try {
      if (!city?.hero?.file) continue;
      const name = String(city.name ?? slug);
      const heroKey = photoKey(slug);
      const hero = metaFor(heroKey, name, name, city.hero);
      const landmarks = [];
      byKey.set(heroKey, city.hero.file);
      for (const lm of Array.isArray(city.landmarks) ? city.landmarks : []) {
        if (!lm?.file || !lm.slug) continue;
        const key = photoKey(`${slug}#${lm.slug}`);
        landmarks.push({ ...metaFor(key, name, String(lm.name), lm), landmark: String(lm.name) });
        byKey.set(key, lm.file);
      }
      const entry = { slug, name, hero, landmarks };
      cities.push(entry);
      for (const n of [slug, name, ...(Array.isArray(city.aliases) ? city.aliases : [])]) {
        const k = bundledCitySlug(n);
        if (k && !byName.has(k)) byName.set(k, entry);
      }
    } catch {
      // skip a malformed city entry
    }
  }
  const find = (name) => byName.get(bundledCitySlug(name)) ?? null;
  return {
    async lookup(name) {
      return find(name)?.hero ?? null;
    },
    async landmarks(name) {
      return find(name)?.landmarks ?? [];
    },
    async readImage(key) {
      if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
      const file = byKey.get(key);
      if (!file) return null;
      try {
        const ext = String(file).split('.').pop().toLowerCase();
        return { contentType: TYPES[ext] ?? 'image/jpeg', body: await readFile(new URL(file, dir)) };
      } catch {
        return null;
      }
    },
    cities() {
      return cities.map((c) => ({ slug: c.slug, name: c.name }));
    },
  };
}

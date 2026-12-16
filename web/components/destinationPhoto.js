import { el } from '../dom.js';
import { destinationPhoto, destinationPhotos } from '../api.js';
import { photoCreditOf } from './attribution.js';

const cache = new Map();
const strips = new Map();

const keyOf = (name) => String(name ?? '').trim().toLowerCase();

function lookup(name) {
  const key = keyOf(name);
  if (!cache.has(key)) {
    cache.set(key, Promise.resolve().then(() => destinationPhoto(name.trim())).catch(() => null));
  }
  return cache.get(key);
}

/** Forget every cached lookup (tests). */
export function clearPhotoCache() {
  cache.clear();
  strips.clear();
}

function link(href, text) {
  return el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
}

/** The credit line (author, licence, Commons link) for a photo. */
export function photoCaption(credit) {
  return el('figcaption', { className: 'photo-credit', testid: 'photo-credit' },
    `Photo: ${credit.author}`, ' · ',
    credit.licenceUrl ? link(credit.licenceUrl, credit.licence) : credit.licence,
    ' · ',
    link(credit.sourceUrl, 'Wikimedia Commons'));
}

/** A figure showing the destination's photo with credit, or `fallback()` when none is available. */
export function destinationArt(name, { fallback, variant = 'card' } = {}) {
  const fig = el('figure', {
    className: `dest-photo dest-photo--${variant}`,
    testid: 'dest-photo',
    dataset: { state: 'loading' },
  });
  const toFallback = () => {
    fig.dataset.state = 'fallback';
    fig.removeAttribute('aria-busy');
    fig.replaceChildren(fallback());
  };
  if (!keyOf(name)) {
    toFallback();
    return fig;
  }
  const skeleton = el('span', { className: 'skeleton dest-photo__skeleton', attrs: { 'aria-hidden': 'true' } });
  fig.setAttribute('aria-busy', 'true');
  fig.append(skeleton);

  lookup(name).then((meta) => {
    const credit = photoCreditOf(meta);
    if (!credit || typeof meta.src !== 'string' || !meta.src) return toFallback();
    const img = el('img', {
      className: 'dest-photo__img',
      src: meta.src,
      alt: meta.alt ?? '',
      width: meta.width,
      height: meta.height,
      loading: 'lazy',
      decoding: 'async',
    });
    img.addEventListener('load', () => {
      skeleton.remove();
      fig.dataset.state = 'photo';
      fig.removeAttribute('aria-busy');
      fig.append(photoCaption(credit));
    });
    img.addEventListener('error', toFallback);
    fig.append(img);
  });
  return fig;
}

/** An honest per-city tile: the city name on a colour derived from it, no illustration. */
export function cityTile(name) {
  const text = String(name ?? '').trim();
  const lower = text.toLowerCase();
  let sum = 0;
  for (let i = 0; i < lower.length; i += 1) sum += lower.charCodeAt(i);
  const hue = (sum * 37) % 360;
  return el('div', {
    className: 'city-tile',
    testid: 'city-tile',
    attrs: { 'aria-hidden': 'true', style: `--tile-hue:${hue}` },
  }, el('span', { className: 'city-tile__name' }, text || 'Your trip'));
}

function landmarksFor(name) {
  const key = keyOf(name);
  if (!strips.has(key)) {
    strips.set(key, Promise.resolve().then(() => destinationPhotos(name.trim())).catch(() => null));
  }
  return strips.get(key);
}

/** Landmark photos with credits; stays hidden until at least one photo is available. */
export function landmarkStrip(name) {
  const label = String(name ?? '').trim();
  const strip = el('section', {
    className: 'landmark-strip',
    testid: 'landmark-strip',
    hidden: true,
    attrs: { 'aria-label': `Landmarks in ${label}` },
  });
  if (!label) return strip;
  landmarksFor(label).then((data) => {
    const list = Array.isArray(data?.landmarks) ? data.landmarks : [];
    for (const lm of list) {
      const credit = photoCreditOf(lm);
      if (!credit || typeof lm.src !== 'string' || !lm.src) continue;
      const img = el('img', {
        src: lm.src,
        alt: lm.alt ?? '',
        width: lm.width,
        height: lm.height,
        loading: 'lazy',
        decoding: 'async',
      });
      const fig = el('figure', { className: 'landmark', testid: 'landmark-photo' },
        img,
        el('p', { className: 'landmark__name', testid: 'landmark-name' }, lm.landmark || lm.name || ''),
        photoCaption(credit));
      img.addEventListener('error', () => {
        fig.remove();
        if (!strip.querySelector('.landmark')) strip.hidden = true;
      });
      strip.append(fig);
      strip.hidden = false;
    }
  });
  return strip;
}

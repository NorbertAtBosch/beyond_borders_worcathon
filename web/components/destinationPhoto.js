import { el } from '../dom.js';
import { destinationPhoto } from '../api.js';
import { photoCreditOf } from './attribution.js';

const cache = new Map();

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
}

function link(href, text) {
  return el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
}

function caption(credit) {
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
      fig.append(caption(credit));
    });
    img.addEventListener('error', toFallback);
    fig.append(img);
  });
  return fig;
}

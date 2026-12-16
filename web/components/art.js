const ALIASES = [
  ['vienna', /\b(vienna|wien)\b/],
  ['lisbon', /\b(lisbon|lisboa)\b/],
  ['barcelona', /\bbarcelona\b/],
];

/** Which bundled city art matches a destination or trip title, if any. */
export function citySlug(name) {
  if (!name) return null;
  const n = String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  for (const [slug, re] of ALIASES) if (re.test(n)) return slug;
  return null;
}

export function cityArtSrc(name) {
  const slug = citySlug(name);
  return slug ? `assets/art/${slug}.svg` : null;
}

let counter = 0;
export function nextArtId() {
  counter += 1;
  return `a${counter}`;
}

const SHAPES = {
  hotel: '<rect x="30" y="38" width="60" height="62" fill="var(--art-mid)"/><rect x="22" y="32" width="76" height="8" fill="var(--art-near)"/><g fill="var(--art-sun)"><rect x="38" y="48" width="9" height="11"/><rect x="55" y="48" width="9" height="11"/><rect x="72" y="48" width="9" height="11"/><rect x="38" y="68" width="9" height="11"/><rect x="72" y="68" width="9" height="11"/></g><rect x="54" y="78" width="12" height="22" fill="var(--art-near)"/>',
  activity: '<path d="M0 84 30 54l22 22 20-30 48 54z" fill="var(--art-far)"/><path d="M0 100 40 70l30 22 50-24v32z" fill="var(--art-mid)"/><circle cx="92" cy="30" r="10" fill="var(--art-sun)"/>',
  flight: '<path d="M0 88h120v32H0z" fill="var(--art-near)"/><path d="M26 54l50-14 14 6-30 12 6 14-8 2-14-12-18 4z" fill="var(--art-sun)"/>',
  trip: '<rect x="14" y="58" width="22" height="42" fill="var(--art-mid)"/><rect x="40" y="40" width="26" height="60" fill="var(--art-near)"/><rect x="70" y="64" width="20" height="36" fill="var(--art-mid)"/><rect x="94" y="50" width="16" height="50" fill="var(--art-far)"/><circle cx="96" cy="24" r="9" fill="var(--art-sun)"/>',
};

/** Inline vignette for an offer kind. Output depends only on the kind and a sanitised id. */
export function offerArtSvg(kind, uid) {
  const shape = (Object.hasOwn(SHAPES, kind) ? SHAPES[kind] : SHAPES.trip);
  const id = `art-sky-${String(uid).replace(/[^\w-]/g, '')}`;
  return `<svg viewBox="0 0 120 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--art-sky-1)"/><stop offset=".6" stop-color="var(--art-sky-2)"/><stop offset="1" stop-color="var(--art-sky-3)"/></linearGradient></defs><rect width="120" height="100" fill="url(#${id})"/>${shape}</svg>`;
}

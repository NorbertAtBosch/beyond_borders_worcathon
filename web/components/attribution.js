/** Attribution text and link for an offer, or null when it carries none. */
export function attributionOf(o) {
  const text = o?.details?.attribution;
  if (!text) return null;
  return { text, href: o.url || null };
}

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isHttps = (v) => typeof v === 'string' && v.startsWith('https://');

/** Credit for a destination photo, or null when it cannot be shown with proper attribution. */
export function photoCreditOf(meta) {
  if (!meta || !isText(meta.author) || !isText(meta.licence) || !isHttps(meta.sourceUrl)) return null;
  return {
    author: meta.author,
    licence: meta.licence,
    licenceUrl: isHttps(meta.licenceUrl) ? meta.licenceUrl : null,
    sourceUrl: meta.sourceUrl,
  };
}

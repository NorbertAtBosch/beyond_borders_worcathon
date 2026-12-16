/** Attribution text and link for an offer, or null when it carries none. */
export function attributionOf(o) {
  const text = o?.details?.attribution;
  if (!text) return null;
  return { text, href: o.url || null };
}

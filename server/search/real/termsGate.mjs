// Terms gate: a provider may only be used by a real adapter after its site terms were reviewed.

export const PROVIDER_USER_AGENT = 'BeyondBordersTravelAgent/0.1 (personal prototype; read-only)';

export const TERMS_REGISTRY = Object.freeze([
  Object.freeze({
    providerId: 'wikivoyage',
    hosts: Object.freeze(['en.wikivoyage.org']),
    termsUrl: 'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use',
    reviewedOn: '2026-12-16',
    verdict: 'allowed',
    license: 'CC BY-SA 4.0',
    attribution: 'Wikivoyage contributors, CC BY-SA 4.0',
    notes: 'Open content; read-only GET with a generic honest user agent.',
  }),
]);

export const TERMS_RECIPE = Object.freeze([
  'Read the site terms of service and robots.txt; automated read access must be permitted.',
  'The site must not require login.',
  'The site must not need a cookie-consent click to show results.',
  'Use GET requests only.',
  'Every offer must carry a price; offers without a price are skipped.',
  'Add an entry to TERMS_REGISTRY with verdict, license, attribution and reviewedOn.',
  'Add the adapter under server/search/real/.',
  'Add a recorded fixture and tests for the adapter.',
]);

function notCleared(providerId, reason) {
  const err = new Error(`terms_not_cleared: ${providerId}: ${reason}`);
  err.code = 'terms_not_cleared';
  return err;
}

export function assertTermsAllowed(providerId, registry = TERMS_REGISTRY) {
  const entry = registry.find((e) => e && e.providerId === providerId);
  if (!entry) throw notCleared(providerId, 'no registry entry');
  if (entry.verdict !== 'allowed') throw notCleared(providerId, `verdict ${entry.verdict}`);
  for (const f of ['termsUrl', 'reviewedOn', 'license']) {
    if (!entry[f] || typeof entry[f] !== 'string') throw notCleared(providerId, `missing ${f}`);
  }
  if (!Array.isArray(entry.hosts) || entry.hosts.length === 0) throw notCleared(providerId, 'missing hosts');
  return entry;
}

export function allowedHosts(providerId) {
  return [...assertTermsAllowed(providerId).hosts];
}

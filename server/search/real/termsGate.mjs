// Terms gate: a provider may only be used by a real adapter after its site terms were reviewed.
// Verdicts: 'allowed' = terms permit automated read access; 'restricted' = terms restrict or forbid it,
// usable only under an ownerException; 'blocked' = never usable.

export const PROVIDER_USER_AGENT = 'BeyondBordersTravelAgent/0.1 (personal prototype; read-only)';

export const VERDICTS = Object.freeze(['allowed', 'restricted', 'blocked']);

const OWNER_EXCEPTION = Object.freeze({
  acceptedBy: 'product owner',
  acceptedOn: '2026-12-16',
  reason: 'product owner chose these sites for a local personal prototype',
  mitigations: Object.freeze([
    'read-only: GET only, JavaScript disabled, no form or POST',
    'throttled: at most one page every 3 s per provider',
    'cached: 30 min per search, 10 min cool-down after a block',
    'no login, no cookies kept, no consent click, no CAPTCHA solving, no stealth or bot-detection bypass',
    'honest user agent',
    'robots.txt-disallowed paths are never requested',
    'labelled sample-data fallback when blocked',
  ]),
});

const GOOGLE_OWNER_EXCEPTION = Object.freeze({
  ...OWNER_EXCEPTION,
  mitigations: Object.freeze([
    "read-only: GET only, JavaScript disabled, no form or POST — except one consent POST to consent.google.com / consent.youtube.com per search (product owner's instruction)",
    'throttled: at most one page every 3 s per provider',
    'cached: 30 min per search, 10 min cool-down after a block',
    'no login, consent cookie kept only for one search and then discarded, no CAPTCHA solving, no stealth or bot-detection bypass',
    'honest user agent',
    'robots.txt-disallowed paths are never requested',
    'labelled sample-data fallback when blocked',
  ]),
});

export const TERMS_REGISTRY = Object.freeze([
  Object.freeze({
    providerId: 'nuitee',
    access: 'licensed-api',
    hosts: Object.freeze(['mcp.connect.nuitee.com']),
    termsUrl: 'https://docs.nuitee.com/reference/mcp-for-ai-agents.md',
    reviewedOn: '2026-12-16',
    verdict: 'allowed',
    license: 'Licensed API access with the account holder’s key (Nuitee Connect)',
    attribution: 'Nuitee Connect',
    credentialEnv: 'NUITEE_API_KEY',
    notes: 'Search tools only; booking tools are refused by the client allow-list',
  }),
  Object.freeze({
    providerId: 'wikivoyage',
    hosts: Object.freeze(['en.wikivoyage.org']),
    termsUrl: 'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use',
    reviewedOn: '2026-12-16',
    verdict: 'allowed',
    license: 'CC BY-SA 4.0',
    attribution: 'Wikivoyage contributors, CC BY-SA 4.0',
    termsSummary: 'Open content under CC BY-SA 4.0; reuse with attribution is permitted.',
    robots: 'Article pages are not disallowed for generic agents.',
    notes: 'Open content; read-only GET with a generic honest user agent.',
  }),
  Object.freeze({
    providerId: 'wikidata',
    hosts: Object.freeze(['www.wikidata.org']),
    termsUrl: 'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use',
    reviewedOn: '2026-12-16',
    verdict: 'allowed',
    license: 'CC0 1.0',
    attribution: 'Wikidata',
    termsSummary: 'Wikidata data is released under CC0 1.0; API reads with an honest user agent are permitted.',
    robots: 'The api.php read endpoint is not disallowed for generic agents.',
    notes: "Used only to resolve a destination's Tripadvisor geo id (P3134)",
  }),
  Object.freeze({
    providerId: 'google-flights',
    hosts: Object.freeze(['www.google.com']),
    termsUrl: 'https://policies.google.com/terms',
    reviewedOn: '2026-12-16',
    verdict: 'restricted',
    license: 'proprietary (Google); prices shown for personal comparison only',
    attribution: 'Prices as shown on Google Flights',
    termsSummary: 'Forbids "using automated means to access content from any of our services in violation of the machine-readable instructions on our web pages (for example, robots.txt files that disallow crawling…)".',
    robots: 'Disallow /travel/flights/search, /travel/flights/s/, /travel/flights/booking; /travel/flights?q= not disallowed',
    consentPostHosts: Object.freeze(['consent.google.com', 'consent.youtube.com']),
    notes: 'EU visitors are redirected to consent.google.com; on the product owner\'s instruction (2026-12-16) the adapter submits "Accept all" once per search inside a throwaway browser context (GOOGLE_CONSENT=accept, default on); results are loaded by script (POST), only server-rendered HTML is read',
    ownerException: GOOGLE_OWNER_EXCEPTION,
  }),
  Object.freeze({
    providerId: 'tripadvisor',
    hosts: Object.freeze(['www.tripadvisor.com']),
    termsUrl: 'https://tripadvisor.mediaroom.com/us-terms-of-use',
    reviewedOn: '2026-12-16',
    verdict: 'restricted',
    license: 'proprietary (Tripadvisor)',
    attribution: 'Listing from Tripadvisor',
    termsSummary: 'Forbids (ii) accessing or copying "any Content of the Services … using any robot, spider, scraper or other automated means … without our express written permission"; (x) using "any robot, spider, artificial intelligence (AI) system, or other automated device … to access, retrieve, copy, scrape, aggregate, collect, download, or otherwise index any portion of the Services"; and violating "the restrictions in any robot exclusion headers".',
    robots: 'Disallow /Search, /data, partner/commerce paths; /Hotels-g… and /Attractions-g… not disallowed',
    notes: 'Bot protection (DataDome) answers 403 with a CAPTCHA to automated clients',
    ownerException: OWNER_EXCEPTION,
  }),
]);

export const TERMS_RECIPE = Object.freeze([
  'Read the site terms of service and robots.txt; automated read access must be permitted.',
  "If the terms restrict automated access, the verdict is 'restricted' and the provider may run only with an ownerException that names who accepted it, when, why, and the mitigations; never mark it 'allowed'.",
  'The site must not require login.',
  'The site must not need a cookie-consent click to show results, unless the product owner explicitly allows a consent submit for that provider (recorded in its ownerException and consentPostHosts; currently Google Flights only).',
  'Use GET requests only (the one exception is an owner-approved consent POST).',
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

function assertOwnerException(providerId, ex) {
  if (!ex || typeof ex !== 'object') throw notCleared(providerId, 'verdict restricted without owner exception');
  if (typeof ex.acceptedBy !== 'string' || !ex.acceptedBy.trim()) throw notCleared(providerId, 'incomplete owner exception: acceptedBy');
  if (typeof ex.acceptedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ex.acceptedOn)) throw notCleared(providerId, 'incomplete owner exception: acceptedOn');
  if (typeof ex.reason !== 'string' || !ex.reason.trim()) throw notCleared(providerId, 'incomplete owner exception: reason');
  if (!Array.isArray(ex.mitigations) || ex.mitigations.length === 0) throw notCleared(providerId, 'incomplete owner exception: mitigations');
}

export function assertTermsAllowed(providerId, registry = TERMS_REGISTRY) {
  const entry = registry.find((e) => e && e.providerId === providerId);
  if (!entry) throw notCleared(providerId, 'no registry entry');
  if (entry.access === 'licensed-api') {
    // Licensed API access is not scraping: no robots, owner-exception or consent rules, but a key is required.
    if (entry.verdict !== 'allowed' || typeof entry.credentialEnv !== 'string' || !entry.credentialEnv.trim()
      || entry.ownerException !== undefined || entry.consentPostHosts !== undefined || entry.robots !== undefined) {
      throw notCleared(providerId, 'licensed-api entry malformed');
    }
  }
  if (!VERDICTS.includes(entry.verdict) || entry.verdict === 'blocked') {
    throw notCleared(providerId, `verdict ${entry.verdict}`);
  }
  const required = ['termsUrl', 'reviewedOn', 'license'];
  if (entry.verdict === 'restricted') {
    assertOwnerException(providerId, entry.ownerException);
    required.push('termsSummary');
  }
  for (const f of required) {
    if (!entry[f] || typeof entry[f] !== 'string') throw notCleared(providerId, `missing ${f}`);
  }
  if (!Array.isArray(entry.hosts) || entry.hosts.length === 0) throw notCleared(providerId, 'missing hosts');
  return entry;
}

export function termsExceptions(registry = TERMS_REGISTRY) {
  return registry
    .filter((e) => e && e.verdict === 'restricted' && e.ownerException)
    .map((e) => ({
      providerId: e.providerId,
      reason: e.ownerException.reason,
      mitigations: [...e.ownerException.mitigations],
    }));
}

export function consentPostHosts(providerId) {
  return [...(assertTermsAllowed(providerId).consentPostHosts ?? [])];
}

export function allowedHosts(providerId) {
  return [...assertTermsAllowed(providerId).hosts];
}

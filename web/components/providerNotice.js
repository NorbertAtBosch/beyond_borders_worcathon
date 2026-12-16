import { KIND_LABEL } from './offerView.js';

export const PROVIDER_ERROR_TEXT = Object.freeze({
  consent_required: 'asks for cookie consent first, and this app could not get past it.',
  blocked: 'blocked automated access (bot check). This app does not try to get around it.',
  upstream_unavailable: 'did not return results right now.',
  rate_limited: 'asked us to slow down. Try again in a few minutes.',
  missing_api_key: 'has no API key set (for Nuitee: NUITEE_API_KEY). Set it and restart the app.',
  unauthorized: 'rejected the API key (unauthorized). Check the key and restart the app.',
  adapter_timeout: 'took too long to answer.',
  read_only_violation: 'needed a request that read-only mode does not allow.',
  browser_missing: 'needs the Playwright browser: run npx playwright install chromium.',
  terms_not_cleared: 'is not cleared in the terms gate.',
  default: 'failed.',
});

/** Fixed client text for the whitelisted error hints a provider may attach (unknown hints are ignored). */
export const PROVIDER_HINT_TEXT = Object.freeze({
  sandbox_key: 'The key looks like a sandbox key, which may not include every product (for example flights or activities).',
});

export function providerNotices(results) {
  const failures = (results?.errors || []).map((e) => {
    const label = e.label || e.providerId;
    const fragment = Object.hasOwn(PROVIDER_ERROR_TEXT, e.code) && e.code !== 'default' ? PROVIDER_ERROR_TEXT[e.code] : PROVIDER_ERROR_TEXT.default;
    const hint = Object.hasOwn(PROVIDER_HINT_TEXT, e.hint) ? ` ${PROVIDER_HINT_TEXT[e.hint]}` : '';
    return { label, code: e.code, text: `${label}: ${fragment}${hint}` };
  });
  const fb = results?.fallback;
  let sample = null;
  if (fb) {
    const kinds = Array.isArray(fb.kinds) ? fb.kinds : [];
    const names = kinds.map((k) => (KIND_LABEL[k] || k).toLowerCase()).join(' and ');
    sample = { kinds, text: `Sample data: ${names || 'offers'} below are made-up offers, not from a real site.` };
  }
  return { failures, sample };
}

export const isSample = (offer) => offer?.providerId === 'fixture' || offer?.details?.sampleData === true;

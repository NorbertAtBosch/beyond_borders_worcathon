import { assertOffer, assertSearchAdapter } from './SearchAdapter.mjs';
import { createFixtureAdapter } from './fixtureAdapter.mjs';
import { REAL_PROVIDER_FACTORIES } from './real/index.mjs';

/** Adapter factories keyed by provider id. */
export const ADAPTER_FACTORIES = {
  fixture: () => createFixtureAdapter(),
  ...REAL_PROVIDER_FACTORIES,
};

/**
 * @param {import('./SearchAdapter.mjs').SearchAdapter[]} adapters
 */
export function createRegistry(adapters) {
  const list = adapters.map((a) => assertSearchAdapter(a));
  return { adapters: list };
}

/** Providers used when `TRAVEL_PROVIDERS` is unset. */
export const DEFAULT_PROVIDERS = Object.freeze(['nuitee']);

/**
 * Configured provider ids: `TRAVEL_PROVIDERS` split on commas, else the defaults.
 * @param {Record<string,string|undefined>} [env]
 * @returns {string[]}
 */
export function providerIds(env = process.env) {
  const ids = (env.TRAVEL_PROVIDERS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.length ? ids : [...DEFAULT_PROVIDERS];
}

/**
 * The sample-data fallback adapter, or null when disabled.
 * `TRAVEL_FALLBACK` is `fixture` (default) or `none`; no fallback when fixture is itself a provider.
 * @param {Record<string,string|undefined>} [env]
 */
export function loadFallback(env = process.env) {
  const v = (env.TRAVEL_FALLBACK || 'fixture').trim() || 'fixture';
  if (v !== 'fixture' && v !== 'none') throw new Error(`Unknown TRAVEL_FALLBACK '${v}'. Use fixture or none.`);
  if (v === 'none' || providerIds(env).includes('fixture')) return null;
  return createFixtureAdapter();
}

/**
 * Build adapters from `TRAVEL_PROVIDERS` (default nuitee).
 * @param {Record<string,string|undefined>} [env]
 */
export function loadAdapters(env = process.env) {
  return providerIds(env).map((id) => {
    if (!Object.hasOwn(ADAPTER_FACTORIES, id)) {
      throw new Error(`Unknown provider '${id}'. Known: ${Object.keys(ADAPTER_FACTORIES).join(', ')}`);
    }
    return ADAPTER_FACTORIES[id]();
  });
}

/**
 * Fan a request out to every adapter in parallel; one failure never fails all.
 * @param {{adapters: import('./SearchAdapter.mjs').SearchAdapter[]}} registry
 * @param {any} request
 * @param {{timeoutMs?: number, log?: (msg:string)=>void}} [opts]
 * @returns {Promise<{offers: import('./SearchAdapter.mjs').Offer[], errors: {providerId:string,label:string,code:string,message:string,hint?:string}[]}>}
 */
export async function searchAll(registry, request, { timeoutMs = 30000, log = () => {} } = {}) {
  const offers = [];
  const errors = [];
  await Promise.all(
    registry.adapters.map(async (adapter) => {
      const ctl = new AbortController();
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          ctl.abort();
          reject(Object.assign(new Error(`${adapter.label} did not answer within ${timeoutMs} ms.`), { code: 'adapter_timeout' }));
        }, timeoutMs);
      });
      try {
        const result = await Promise.race([adapter.search(request, { signal: ctl.signal, log }), timeout]);
        if (!Array.isArray(result)) throw new TypeError('adapter returned a non-array result');
        for (const offer of result) {
          try {
            assertOffer(offer);
            offers.push(offer);
          } catch (e) {
            log(`Dropped invalid offer from ${adapter.id}: ${e.message}`);
          }
        }
      } catch (e) {
        errors.push({
          providerId: adapter.id,
          label: adapter.label,
          code: typeof e?.code === 'string' ? e.code : 'adapter_failed',
          message: e?.message || 'Search failed.',
          ...(typeof e?.hint === 'string' && /^[a-z_]{1,40}$/.test(e.hint) ? { hint: e.hint } : {}),
        });
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return { offers, errors };
}

const SAMPLE_LABEL = 'Sample data (offline)';
const SAMPLE_ATTRIBUTION = 'Sample data — made-up offer, not from a real site';

/**
 * `searchAll`, then fill every kind a real provider serves but returned nothing for
 * with labelled sample offers from `fallback`. A failing fallback never fails the search.
 * @param {{adapters: import('./SearchAdapter.mjs').SearchAdapter[]}} registry
 * @param {any} request
 * @param {{fallback?: import('./SearchAdapter.mjs').SearchAdapter|null, timeoutMs?: number, log?: (msg:string)=>void}} [opts]
 */
export async function searchWithFallback(registry, request, { fallback = null, timeoutMs, log = () => {} } = {}) {
  const result = await searchAll(registry, request, { timeoutMs, log });
  const out = { offers: result.offers, errors: result.errors, fallback: null };
  if (!fallback) return out;

  const real = registry.adapters.filter((a) => a.id !== 'fixture');
  const served = new Set(real.flatMap((a) => a.kinds));
  const have = new Set(result.offers.map((o) => o.kind));
  const missing = [...served].filter((k) => !have.has(k));
  if (!missing.length) return out;

  let sample;
  try {
    sample = await fallback.search(request);
    if (!Array.isArray(sample)) throw new TypeError('fallback returned a non-array result');
  } catch (e) {
    log(`Fallback ${fallback.id} failed: ${e?.message}`);
    return out;
  }
  const added = [];
  for (const offer of sample) {
    if (!missing.includes(offer.kind)) continue;
    try {
      assertOffer(offer);
    } catch (e) {
      log(`Dropped invalid fallback offer: ${e.message}`);
      continue;
    }
    offer.details = { ...offer.details, sampleData: true };
    if (!offer.details.attribution) offer.details.attribution = SAMPLE_ATTRIBUTION;
    added.push(offer);
  }
  if (!added.length) return out;

  const kinds = missing.filter((k) => added.some((o) => o.kind === k));
  const byId = new Map(real.map((a) => [a.id, a]));
  const reasons = result.errors
    .filter((e) => byId.get(e.providerId)?.kinds.some((k) => kinds.includes(k)))
    .map((e) => ({ providerId: e.providerId, label: e.label, code: e.code }));
  out.offers = [...result.offers, ...added];
  out.fallback = { providerId: 'fixture', label: SAMPLE_LABEL, kinds, reasons };
  return out;
}

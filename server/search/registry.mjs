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

/**
 * Build adapters from `TRAVEL_PROVIDERS` (default `fixture`).
 * @param {Record<string,string|undefined>} [env]
 */
export function loadAdapters(env = process.env) {
  const ids = (env.TRAVEL_PROVIDERS || 'fixture')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return (ids.length ? ids : ['fixture']).map((id) => {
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
 * @returns {Promise<{offers: import('./SearchAdapter.mjs').Offer[], errors: {providerId:string,code:string,message:string}[]}>}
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
          code: typeof e?.code === 'string' ? e.code : 'adapter_failed',
          message: e?.message || 'Search failed.',
        });
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return { offers, errors };
}

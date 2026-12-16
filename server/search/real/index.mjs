import { createWikivoyageAdapter } from './wikivoyage.mjs';

/** Real (read-only, GET-only) provider factories keyed by provider id. */
export const REAL_PROVIDER_FACTORIES = {
  wikivoyage: () => createWikivoyageAdapter(),
};

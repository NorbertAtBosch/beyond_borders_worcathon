import { createWikivoyageAdapter } from './wikivoyage.mjs';
import { createGoogleFlightsAdapter } from './googleFlights.mjs';
import { createTripadvisorAdapter } from './tripadvisor.mjs';

/** Real (read-only, GET-only) provider factories keyed by provider id. */
export const REAL_PROVIDER_FACTORIES = {
  wikivoyage: () => createWikivoyageAdapter(),
  'google-flights': () => createGoogleFlightsAdapter(),
  tripadvisor: () => createTripadvisorAdapter(),
};

/**
 * Local-storage trips store. Persists `{version:1, trips}` under `bb.trips.v1`.
 * No DOM access at import time, so it loads under Node.
 * @module store/trips
 */

const KEY = 'bb.trips.v1';
const RESET_NOTICE = 'Saved trips could not be read and were reset.';
const FULL_MESSAGE = 'Could not save: browser storage is full.';

/** @type {string|null} */
let notice = null;

export class StoreError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'StoreError';
    this.code = 'storage_full';
  }
}

/** Return and clear the pending reset notice, or null. */
export function takeStoreNotice() {
  const n = notice;
  notice = null;
  return n;
}

function resolve(storage) {
  return storage ?? globalThis.localStorage;
}

function moveAside(storage, raw) {
  try {
    storage.setItem(`${KEY}.corrupt-${Date.now()}`, raw);
  } catch {
    // best effort: still reset below
  }
  try {
    storage.removeItem(KEY);
  } catch {
    // ignore
  }
  notice = RESET_NOTICE;
}

function readAll(storage) {
  const raw = storage.getItem(KEY);
  if (raw == null) return [];
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    moveAside(storage, raw);
    return [];
  }
  if (!data || data.version !== 1 || !Array.isArray(data.trips)) {
    moveAside(storage, raw);
    return [];
  }
  return data.trips;
}

function writeAll(storage, trips) {
  try {
    storage.setItem(KEY, JSON.stringify({ version: 1, trips }));
  } catch (err) {
    const quota = err && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014);
    if (quota) throw new StoreError(FULL_MESSAGE);
    throw err;
  }
}

/**
 * @param {Storage} [storage]
 * @returns {object[]} saved trips sorted by request.startDate ascending
 */
export function loadTrips(storage) {
  const trips = readAll(resolve(storage));
  return [...trips].sort((a, b) => String(a.request?.startDate ?? '').localeCompare(String(b.request?.startDate ?? '')));
}

/**
 * Insert or update a trip by id.
 * @param {object} trip
 * @param {Storage} [storage]
 * @returns {object} the stored trip
 */
export function saveTrip(trip, storage) {
  const s = resolve(storage);
  const saved = {
    ...trip,
    id: trip.id || globalThis.crypto.randomUUID(),
    savedAt: trip.savedAt || new Date().toISOString(),
  };
  const trips = readAll(s);
  const i = trips.findIndex((t) => t.id === saved.id);
  if (i >= 0) trips[i] = saved;
  else trips.push(saved);
  writeAll(s, trips);
  return saved;
}

/**
 * @param {string} id
 * @param {Storage} [storage]
 */
export function deleteTrip(id, storage) {
  const s = resolve(storage);
  writeAll(s, readAll(s).filter((t) => t.id !== id));
}

/**
 * @param {string} id
 * @param {Storage} [storage]
 * @returns {object|null}
 */
export function getTrip(id, storage) {
  return readAll(resolve(storage)).find((t) => t.id === id) ?? null;
}

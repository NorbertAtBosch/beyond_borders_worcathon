/**
 * Local-storage notification store. Persists `{version:1, items}` under `bb.notifications.v1`.
 * No DOM access at import time, so it loads under Node. Never throws from mutations.
 * @module store/notifications
 */

export const NOTIFICATIONS_KEY = 'bb.notifications.v1';
export const MAX_NOTIFICATIONS = 50;
export const FACTS_PENDING_MAX_MS = 5 * 60 * 1000;
const MAX_FACTS = 5;
const RESET_NOTICE = 'Notifications could not be read and were reset.';
const FULL_NOTICE = 'Notifications could not be saved: browser storage is full.';
const FACT_STATES = new Set(['none', 'pending', 'ready', 'failed']);
const PATCHABLE = ['facts', 'factsState', 'factsSource', 'read', 'title', 'body'];

/** @type {string|null} */
let notice = null;
/** @type {{storage: object, items: object[]}|null} */
let memory = null;
const listeners = new Set();

export class NotificationStoreError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'NotificationStoreError';
    this.code = 'storage_full';
  }
}

/** Return and clear the pending notice, or null. */
export function takeNotificationsNotice() {
  const n = notice;
  notice = null;
  return n;
}

function resolve(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage;
  } catch {
    return null; // blocked storage throws SecurityError on access
  }
}

function emit(event) {
  for (const fn of [...listeners]) {
    try {
      fn(event);
    } catch {
      // a bad subscriber must not break the store
    }
  }
}

/** @param {(e: {type: 'add'|'update'|'change', item?: object}) => void} fn */
export function subscribe(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Tell subscribers storage changed elsewhere (cross-tab). */
export function emitExternalChange() {
  emit({ type: 'change' });
}

function moveAside(storage, rawValue) {
  try {
    storage.setItem(`${NOTIFICATIONS_KEY}.corrupt-${Date.now()}`, rawValue);
  } catch {
    // best effort
  }
  try {
    storage.removeItem(NOTIFICATIONS_KEY);
  } catch {
    // ignore
  }
  notice = RESET_NOTICE;
}

function normalize(it) {
  if (!it || typeof it !== 'object') return null;
  if (typeof it.id !== 'string' || !it.id || typeof it.title !== 'string' || !it.title) return null;
  if (typeof it.createdAt !== 'string' || Number.isNaN(Date.parse(it.createdAt))) return null;
  const facts = Array.isArray(it.facts) ? it.facts.filter((f) => typeof f === 'string') : [];
  const subject = it.subject && typeof it.subject === 'object' && typeof it.subject.destination === 'string'
    ? { destination: it.subject.destination, startDate: typeof it.subject.startDate === 'string' ? it.subject.startDate : null }
    : null;
  const src = it.factsSource;
  return {
    id: it.id,
    kind: typeof it.kind === 'string' ? it.kind : 'info',
    title: it.title,
    body: typeof it.body === 'string' ? it.body : '',
    createdAt: it.createdAt,
    read: it.read === true,
    simulated: it.simulated === true,
    subject,
    facts,
    factsState: FACT_STATES.has(it.factsState) ? it.factsState : 'none',
    factsSource: src && typeof src.title === 'string' && typeof src.url === 'string' ? { title: src.title, url: src.url } : null,
  };
}

function sortNewest(items) {
  return [...items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** Read from storage (or the in-memory fallback). Never throws. */
function readAll(storage) {
  if (memory && memory.storage === storage) return memory.items.map((i) => ({ ...i }));
  let rawValue;
  try {
    rawValue = storage.getItem(NOTIFICATIONS_KEY);
  } catch {
    return [];
  }
  if (rawValue == null) return [];
  let data;
  try {
    data = JSON.parse(rawValue);
  } catch {
    moveAside(storage, rawValue);
    return [];
  }
  if (!data || data.version !== 1 || !Array.isArray(data.items)) {
    moveAside(storage, rawValue);
    return [];
  }
  return sortNewest(data.items.map(normalize).filter(Boolean));
}

function isQuota(err) {
  return !!err && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014);
}

function tryWrite(storage, items) {
  try {
    storage.setItem(NOTIFICATIONS_KEY, JSON.stringify({ version: 1, items }));
  } catch (err) {
    throw isQuota(err) ? new NotificationStoreError(FULL_NOTICE) : err;
  }
}

/** Persist items (newest first). Falls back to memory; never throws. */
function writeAll(storage, all) {
  let items = sortNewest(all).slice(0, MAX_NOTIFICATIONS);
  try {
    tryWrite(storage, items);
    memory = null;
    return;
  } catch (err) {
    if (err instanceof NotificationStoreError) {
      const kept = items.filter((i) => !i.read);
      if (kept.length < items.length) {
        items = kept;
        try {
          tryWrite(storage, items);
          memory = null;
          return;
        } catch {
          // fall through to memory
        }
      }
    }
  }
  memory = { storage, items };
  notice = FULL_NOTICE;
}

function cleanFacts(facts) {
  return facts
    .filter((f) => typeof f === 'string')
    .map((f) => f.trim())
    .filter(Boolean)
    .slice(0, MAX_FACTS);
}

/**
 * @param {Storage} [storage]
 * @returns {object[]} notifications, newest first
 */
export function loadNotifications(storage) {
  const now = Date.now();
  return readAll(resolve(storage)).map((i) => (
    i.factsState === 'pending' && now - Date.parse(i.createdAt) > FACTS_PENDING_MAX_MS
      ? { ...i, factsState: 'failed' }
      : i
  ));
}

/**
 * @param {{kind?: string, title: string, body?: string, facts?: string[], factsPending?: boolean, simulated?: boolean, subject?: object|null}} input
 * @param {Storage} [storage]
 * @returns {object|null} the stored item, or null when the title is empty
 */
export function notify(input, storage) {
  try {
    const { kind = 'info', title, body = '', facts, factsPending = false, simulated = false, subject = null } = input ?? {};
    const t = typeof title === 'string' ? title.trim() : '';
    if (!t) return null;
    const hasFacts = Array.isArray(facts);
    const item = normalize({
      id: globalThis.crypto.randomUUID(),
      kind,
      title: t,
      body: typeof body === 'string' ? body : '',
      createdAt: new Date().toISOString(),
      read: false,
      simulated,
      subject,
      facts: hasFacts ? cleanFacts(facts) : [],
      factsState: hasFacts ? 'ready' : (factsPending ? 'pending' : 'none'),
      factsSource: null,
    });
    const s = resolve(storage);
    writeAll(s, [item, ...readAll(s)]);
    emit({ type: 'add', item });
    return item;
  } catch {
    return null;
  }
}

/**
 * @param {string} id
 * @param {object} patch only facts, factsState, factsSource, read, title, body apply
 * @param {Storage} [storage]
 * @returns {object|null}
 */
export function updateNotification(id, patch, storage) {
  try {
    const s = resolve(storage);
    const items = readAll(s);
    const i = items.findIndex((x) => x.id === id);
    if (i < 0) return null;
    const next = { ...items[i] };
    for (const k of PATCHABLE) if (patch && k in patch) next[k] = patch[k];
    if (Array.isArray(next.facts)) next.facts = cleanFacts(next.facts).slice(0, MAX_FACTS);
    const clean = normalize(next);
    if (!clean) return null;
    items[i] = clean;
    writeAll(s, items);
    emit({ type: 'update', item: clean });
    return clean;
  } catch {
    return null;
  }
}

/** @returns {object|null} */
export function markRead(id, storage) {
  return updateNotification(id, { read: true }, storage);
}

export function markAllRead(storage) {
  try {
    const s = resolve(storage);
    const items = readAll(s);
    if (!items.some((i) => !i.read)) return;
    writeAll(s, items.map((i) => ({ ...i, read: true })));
    emit({ type: 'change' });
  } catch {
    // never throws
  }
}

export function clearNotifications(storage) {
  try {
    const s = resolve(storage);
    writeAll(s, []);
    emit({ type: 'change' });
  } catch {
    // never throws
  }
}

/** @returns {number} */
export function unreadCount(storage) {
  return readAll(resolve(storage)).filter((i) => !i.read).length;
}

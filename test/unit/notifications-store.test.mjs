import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadNotifications, notify, updateNotification, markRead, markAllRead,
  clearNotifications, unreadCount, subscribe, emitExternalChange,
  takeNotificationsNotice, NOTIFICATIONS_KEY, MAX_NOTIFICATIONS, FACTS_PENDING_MAX_MS,
} from '../../web/store/notifications.js';

function memoryStorage({ quota = false, maxLen = Infinity, throwing = false } = {}) {
  const m = new Map();
  const boom = () => { throw new Error('storage unavailable'); };
  return {
    getItem: (k) => (throwing ? boom() : (m.has(k) ? m.get(k) : null)),
    setItem: (k, v) => {
      if (throwing) boom();
      if (quota || (k === NOTIFICATIONS_KEY && String(v).length > maxLen)) {
        const e = new Error('full');
        e.name = 'QuotaExceededError';
        throw e;
      }
      m.set(k, String(v));
    },
    removeItem: (k) => { if (throwing) boom(); m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    _keys: () => [...m.keys()],
  };
}

const put = (s, items) => s.setItem(NOTIFICATIONS_KEY, JSON.stringify({ version: 1, items }));
const raw = (over = {}) => ({
  id: 'x', kind: 'info', title: 'T', body: '', createdAt: new Date().toISOString(), read: false,
  simulated: false, subject: null, facts: [], factsState: 'none', factsSource: null, ...over,
});

test('notify stores an unread item with id and createdAt', () => {
  const s = memoryStorage();
  const n = notify({ title: 'Trip booked', body: 'b' }, s);
  assert.ok(n.id);
  assert.ok(!Number.isNaN(Date.parse(n.createdAt)));
  assert.equal(n.read, false);
  assert.equal(n.kind, 'info');
  assert.equal(n.factsState, 'none');
  assert.deepEqual(loadNotifications(s), [n]);
  assert.equal(unreadCount(s), 1);
});

test('empty title returns null and stores nothing', () => {
  const s = memoryStorage();
  assert.equal(notify({ title: '  ' }, s), null);
  assert.equal(notify({}, s), null);
  assert.equal(s.getItem(NOTIFICATIONS_KEY), null);
});

test('newest first and capped at 50', () => {
  const s = memoryStorage();
  for (let i = 0; i < MAX_NOTIFICATIONS + 5; i++) notify({ title: `n${i}` }, s);
  const all = loadNotifications(s);
  assert.equal(all.length, MAX_NOTIFICATIONS);
  assert.equal(all[0].title, `n${MAX_NOTIFICATIONS + 4}`);
  assert.equal(all.at(-1).title, 'n5');
});

test('markRead, markAllRead, unreadCount, clear', () => {
  const s = memoryStorage();
  const a = notify({ title: 'a' }, s);
  notify({ title: 'b' }, s);
  assert.equal(unreadCount(s), 2);
  markRead(a.id, s);
  assert.equal(unreadCount(s), 1);
  markAllRead(s);
  assert.equal(unreadCount(s), 0);
  clearNotifications(s);
  assert.deepEqual(loadNotifications(s), []);
});

test('updateNotification patches allowed fields only', () => {
  const s = memoryStorage();
  const a = notify({ title: 'a', factsPending: true }, s);
  assert.equal(a.factsState, 'pending');
  const u = updateNotification(a.id, { facts: ['x'], factsState: 'ready', factsSource: { title: 'W', url: 'u' }, id: 'hack', kind: 'zzz', bogus: 1 }, s);
  assert.equal(u.id, a.id);
  assert.equal(u.kind, 'info');
  assert.equal(u.bogus, undefined);
  assert.deepEqual(u.facts, ['x']);
  assert.equal(loadNotifications(s)[0].factsState, 'ready');
  assert.equal(updateNotification('nope', { read: true }, s), null);
});

test('facts array cleaned and capped at 5', () => {
  const s = memoryStorage();
  const n = notify({ title: 'a', facts: [' one ', '', 3, null, 'two', 'three', 'four', 'five', 'six'] }, s);
  assert.deepEqual(n.facts, ['one', 'two', 'three', 'four', 'five']);
  assert.equal(n.factsState, 'ready');
});

test('corrupt JSON and unknown version are moved aside once with a notice', () => {
  for (const bad of ['{nope', JSON.stringify({ version: 2, items: [] }), JSON.stringify({ version: 1, items: 'x' })]) {
    const s = memoryStorage();
    s.setItem(NOTIFICATIONS_KEY, bad);
    takeNotificationsNotice();
    assert.deepEqual(loadNotifications(s), []);
    assert.equal(takeNotificationsNotice(), 'Notifications could not be read and were reset.');
    assert.equal(s._keys().filter((k) => k.startsWith(`${NOTIFICATIONS_KEY}.corrupt-`)).length, 1);
    assert.deepEqual(loadNotifications(s), []);
    assert.equal(takeNotificationsNotice(), null);
  }
});

test('malformed items dropped, unknown factsState becomes none', () => {
  const s = memoryStorage();
  put(s, [raw({ id: 'ok', factsState: 'weird' }), raw({ id: 5 }), raw({ id: 'nt', title: 7 }), raw({ id: 'bd', createdAt: 'garbage' }), null]);
  const all = loadNotifications(s);
  assert.equal(all.length, 1);
  assert.equal(all[0].factsState, 'none');
  assert.equal(takeNotificationsNotice(), null);
});

test('quota: drops read items and retries', () => {
  const s = memoryStorage({ maxLen: 3000 });
  const old = Array.from({ length: 6 }, (_, i) => raw({ id: `r${i}`, read: true, body: 'x'.repeat(100), createdAt: new Date(Date.now() - 1e6 + i).toISOString() }));
  put(s, old);
  takeNotificationsNotice();
  const n = notify({ title: 'fresh', body: 'y'.repeat(1500) }, s);
  assert.ok(n);
  const all = loadNotifications(s);
  assert.ok(all.some((i) => i.id === n.id));
  assert.ok(all.length < 7);
  assert.equal(takeNotificationsNotice(), null);
});

test('quota still failing: in-memory copy, notice, no throw, still emits', () => {
  const s = memoryStorage({ quota: true });
  takeNotificationsNotice();
  const events = [];
  const off = subscribe((e) => events.push(e.type));
  const n = notify({ title: 'a' }, s);
  off();
  assert.ok(n);
  assert.deepEqual(events, ['add']);
  assert.equal(takeNotificationsNotice(), 'Notifications could not be saved: browser storage is full.');
  assert.equal(loadNotifications(s)[0].id, n.id);
  assert.doesNotThrow(() => updateNotification(n.id, { read: true }, s));
  assert.equal(unreadCount(s), 0);
});

test('storage throwing on every call gives [] and notify does not throw', () => {
  const s = memoryStorage({ throwing: true });
  assert.deepEqual(loadNotifications(s), []);
  assert.equal(unreadCount(s), 0);
  assert.doesNotThrow(() => notify({ title: 'a' }, s));
  assert.doesNotThrow(() => markAllRead(s));
  assert.doesNotThrow(() => clearNotifications(s));
});

test('stale pending reads as failed; fresh pending stays', () => {
  const s = memoryStorage();
  put(s, [
    raw({ id: 'old', factsState: 'pending', createdAt: new Date(Date.now() - FACTS_PENDING_MAX_MS - 1000).toISOString() }),
    raw({ id: 'new', factsState: 'pending' }),
  ]);
  const by = Object.fromEntries(loadNotifications(s).map((i) => [i.id, i.factsState]));
  assert.equal(by.old, 'failed');
  assert.equal(by.new, 'pending');
});

test('subscribe receives add/update/change events; unsubscribe stops them', () => {
  const s = memoryStorage();
  const events = [];
  const off = subscribe((e) => events.push(e));
  const n = notify({ title: 'a' }, s);
  updateNotification(n.id, { title: 'b' }, s);
  emitExternalChange();
  assert.deepEqual(events.map((e) => e.type), ['add', 'update', 'change']);
  assert.equal(events[0].item.id, n.id);
  off();
  notify({ title: 'c' }, s);
  assert.equal(events.length, 3);
});

test('a throwing globalThis.localStorage getter never throws from reads', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new Error('SecurityError'); },
  });
  try {
    assert.deepEqual(loadNotifications(), []);
    assert.equal(unreadCount(), 0);
  } finally {
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
    else delete globalThis.localStorage;
  }
});

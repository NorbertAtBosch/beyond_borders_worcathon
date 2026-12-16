import { destinationFacts } from './api.js';
import { notify, updateNotification, loadNotifications } from './store/notifications.js';

let resumed = false;

/**
 * Fill the facts of notification `id` in place. Never rejects.
 * @param {string} id
 * @param {{destination: string, startDate: string|null}} subject
 */
export async function fillFacts(id, subject, { fetchFacts = destinationFacts, storage, timeoutMs = 100000 } = {}) {
  try {
    const body = await fetchFacts(subject, { signal: AbortSignal.timeout(timeoutMs) });
    if (!body || !Array.isArray(body.facts)) throw new Error('no facts');
    updateNotification(id, { facts: body.facts.slice(0, 5), factsState: 'ready', factsSource: body.source ?? null }, storage);
  } catch {
    try {
      updateNotification(id, { factsState: 'failed' }, storage);
    } catch {
      // never rejects
    }
  }
}

/**
 * Add a "Trip booked" notification, then fill facts in the background.
 * @returns {object|null}
 */
export function notifyTripBooked(input, { fetchFacts = destinationFacts, storage } = {}) {
  try {
    const { request, booking } = input;
    const { destination, startDate, endDate } = request;
    const dates = endDate ? `${startDate} – ${endDate}` : `${startDate}`;
    const subject = { destination, startDate };
    const item = notify({
      kind: 'booking',
      title: 'Trip booked',
      body: `${destination} · ${dates} · ${booking.reference} · Simulated – no real booking was made`,
      simulated: true,
      factsPending: true,
      subject,
    }, storage);
    if (!item) return null;
    fillFacts(item.id, subject, { fetchFacts, storage });
    return item;
  } catch {
    return null;
  }
}

/** Once per page load, refetch facts for items still pending. */
export function resumePendingFacts({ fetchFacts = destinationFacts, storage } = {}) {
  if (resumed) return;
  resumed = true;
  try {
    for (const it of loadNotifications(storage)) {
      if (it.factsState === 'pending' && it.subject) fillFacts(it.id, it.subject, { fetchFacts, storage });
    }
  } catch {
    // never throws
  }
}

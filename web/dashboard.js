import { geocode } from './api.js';
import { attributionOf } from './components/attribution.js';
import { createMap } from './components/map.js';
import { loadTrips, deleteTrip, getTrip, takeStoreNotice } from './store/trips.js';

const DELETE_TEXT = 'Delete this trip from this browser?';
const EMPTY_TEXT = 'No trips yet. Plan one on the Search tab.';

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  const { testid, ...rest } = props;
  Object.assign(e, rest);
  if (testid) e.dataset.testid = testid;
  e.append(...kids);
  return e;
}

/** @param {{amount:number,currency:string}[]} totals */
function formatTotals(totals) {
  if (!totals.length) return '0.00';
  return totals.map((t) => `${Number(t.amount).toFixed(2)} ${t.currency}`).join(' + ');
}

/** Totals per currency: the booking's own totals when booked, else the sum of offers. */
function tripTotals(trip) {
  if (Array.isArray(trip.booking?.totals)) return trip.booking.totals;
  const sums = new Map();
  for (const o of trip.offers || []) {
    if (!o.price) continue;
    sums.set(o.price.currency, (sums.get(o.price.currency) || 0) + Number(o.price.amount));
  }
  return [...sums].map(([currency, amount]) => ({ currency, amount }));
}

function travellersText(t) {
  const adults = t?.adults ?? 0;
  const children = t?.children ?? 0;
  const a = `${adults} adult${adults === 1 ? '' : 's'}`;
  return children ? `${a}, ${children} child${children === 1 ? '' : 'ren'}` : a;
}

/** @param {HTMLElement} root */
export function mountDashboard(root) {
  let map = null;
  /** @type {string|null} */
  let notice = null;
  let message = '';

  function destroyMap() {
    map?.destroy();
    map = null;
  }

  function renderList() {
    destroyMap();
    let trips = [];
    try {
      trips = loadTrips();
    } catch {
      trips = [];
    }
    notice = takeStoreNotice() || notice;
    const page = el('section', { className: 'dashboard' }, el('h1', {}, 'Trips'));
    if (notice) page.append(el('p', { className: 'store-notice', testid: 'store-notice', role: 'alert' }, notice));
    if (message) page.append(el('p', { className: 'dashboard-message', role: 'status' }, message));
    if (!trips.length) {
      page.append(el('p', { className: 'empty-state', testid: 'empty-state' }, EMPTY_TEXT));
    }
    const list = el('ul', { className: 'trip-list' });
    for (const trip of trips) list.append(card(trip));
    if (trips.length) page.append(list);
    root.replaceChildren(page);
  }

  function card(trip) {
    const r = trip.request || {};
    const li = el('li', { className: 'trip-card', testid: 'trip-card' });
    li.dataset.tripId = trip.id;
    const open = el('button', { type: 'button', testid: 'trip-open' }, 'Open');
    open.addEventListener('click', () => renderDetail(trip.id));
    const del = el('button', { type: 'button', testid: 'trip-delete' }, 'Delete');
    del.addEventListener('click', () => {
      if (!window.confirm(DELETE_TEXT)) return;
      message = '';
      try {
        deleteTrip(trip.id);
      } catch (e) {
        message = e?.message || 'Could not delete the trip.';
      }
      renderList();
    });
    li.append(
      el('h2', {}, trip.title || r.destination || 'Trip'),
      el('p', { className: 'trip-dates' }, `${r.startDate ?? '?'} – ${r.endDate ?? '?'}`),
      el('p', { className: 'trip-travellers' }, travellersText(r.travellers)),
      el('span', { className: `badge badge-${trip.status}`, testid: 'trip-status' }, trip.status || 'draft'),
      el('p', { className: 'trip-total' }, `Total: ${formatTotals(tripTotals(trip))}`),
    );
    if (trip.booking?.reference) {
      li.append(el('p', { className: 'trip-reference', testid: 'trip-reference' }, trip.booking.reference));
    }
    li.append(el('div', { className: 'trip-actions' }, open, del));
    return li;
  }

  function renderDetail(id) {
    destroyMap();
    const trip = getTrip(id);
    if (!trip) {
      message = 'That trip no longer exists.';
      renderList();
      return;
    }
    const r = trip.request || {};
    const back = el('button', { type: 'button' }, 'Back to trips');
    back.addEventListener('click', () => {
      message = '';
      renderList();
    });
    const mapEl = el('div', { className: 'map', testid: 'map' });
    const items = el('ul', { className: 'trip-items' });
    for (const o of trip.offers || []) {
      const li = el('li', {}, `${o.title} (${o.kind}) – ${Number(o.price?.amount ?? 0).toFixed(2)} ${o.price?.currency ?? ''}`);
      const attr = attributionOf(o);
      if (attr) {
        li.append(' ');
        if (attr.href) li.append(el('a', { href: attr.href, target: '_blank', rel: 'noopener noreferrer' }, attr.text));
        else li.append(el('span', {}, attr.text));
      }
      items.append(li);
    }
    const detail = el(
      'section',
      { className: 'trip-detail', testid: 'trip-detail' },
      back,
      el('h1', {}, trip.title || r.destination || 'Trip'),
      el('p', {}, `${r.startDate ?? '?'} – ${r.endDate ?? '?'} · ${travellersText(r.travellers)} · ${trip.status || 'draft'}`),
      el('p', { className: 'trip-total' }, `Total: ${formatTotals(tripTotals(trip))}`),
    );
    if (trip.booking?.reference) detail.append(el('p', {}, `Reference: ${trip.booking.reference}`));
    detail.append(mapEl, items);
    root.replaceChildren(detail);

    map = createMap(mapEl);
    const mine = map;
    mine.showOffers(trip.offers || []).catch(() => {});
    if (r.destination) {
      geocode(r.destination)
        .then((p) => mine.showDestination({ name: r.destination, lat: p.lat, lon: p.lon }))
        .catch(() => {});
    }
  }

  renderList();
}

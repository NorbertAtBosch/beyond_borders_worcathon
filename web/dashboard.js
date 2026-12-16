import { geocode } from './api.js';
import { attributionOf } from './components/attribution.js';
import { createMap } from './components/map.js';
import { el, svg } from './dom.js';
import { icon } from './components/icons.js';
import { destinationArt } from './components/destinationPhoto.js';
import { cityArtSrc, nextArtId, offerArtSvg } from './components/art.js';
import { buildItinerary } from './components/itinerary.js';
import { formatMoney, formatTotals, sumByCurrency } from './format.js';
import { loadTrips, deleteTrip, getTrip, takeStoreNotice } from './store/trips.js';

const DELETE_TEXT = 'Delete this trip from this browser?';
const EMPTY_TEXT = 'No trips yet. Plan one on the Search tab.';

/** Totals per currency: the booking's own totals when booked, else the sum of offers. */
function tripTotals(trip) {
  if (Array.isArray(trip.booking?.totals)) return trip.booking.totals;
  return sumByCurrency(trip.offers);
}

function travellersText(t) {
  const adults = t?.adults ?? 0;
  const children = t?.children ?? 0;
  const a = `${adults} adult${adults === 1 ? '' : 's'}`;
  return children ? `${a}, ${children} child${children === 1 ? '' : 'ren'}` : a;
}

const KIND_ICON = { flight: 'plane', hotel: 'bed', activity: 'ticket' };
const FILTERS = [['all', 'All'], ['booked', 'Booked'], ['draft', 'Drafts']];

function artFor(name, kind = 'trip') {
  const src = cityArtSrc(name);
  if (src) return el('img', { src, width: 800, height: 400, alt: '' });
  return svg(offerArtSvg(kind, nextArtId()));
}

function photoFor(name, variant) {
  return destinationArt(name, { variant, fallback: () => artFor(name) });
}

function statusTag(trip) {
  const status = trip.status || 'draft';
  return el('span', { className: `tag ${status === 'booked' ? 'tag--ok' : 'tag--draft'}`, testid: 'trip-status' }, status);
}

function dayLabel(day) {
  if (!day) return 'Other items';
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** @param {HTMLElement} root */
export function mountDashboard(root) {
  let map = null;
  /** @type {string|null} */
  let notice = null;
  let message = '';
  let filter = 'all';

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
    const page = el('section', { className: 'trips-page' });
    const head = el('header', { className: 'trips-head' },
      el('div', {}, el('h1', { className: 'h-screen' }, 'Your trips'),
        el('p', { className: 'meta' }, `${trips.length} ${trips.length === 1 ? 'trip' : 'trips'} · saved in this browser`)));
    const chips = el('div', { className: 'chip-row', attrs: { role: 'radiogroup', 'aria-label': 'Filter trips' } });
    for (const [value, label] of FILTERS) {
      const b = el('button', { type: 'button', className: 'chip', attrs: { role: 'radio', 'aria-checked': String(filter === value) } }, label);
      b.addEventListener('click', () => {
        filter = value;
        renderList();
      });
      chips.append(b);
    }
    head.append(chips, el('a', { className: 'btn btn--primary', href: '#/' }, 'Plan a trip'));
    page.append(head);
    if (notice) page.append(el('p', { className: 'store-notice panel', testid: 'store-notice', attrs: { role: 'alert' } }, notice));
    if (message) page.append(el('p', { className: 'dashboard-message meta', attrs: { role: 'status' } }, message));
    if (!trips.length) {
      const art = el('div', { className: 'empty-art' });
      art.append(artFor('Vienna'));
      page.append(el('div', { className: 'panel empty-panel' }, art,
        el('p', { className: 'empty-state', testid: 'empty-state' }, EMPTY_TEXT),
        el('a', { className: 'btn btn--primary', href: '#/' }, 'Plan a trip')));
    } else {
      const shown = trips.filter((t) => filter === 'all' || (t.status || 'draft') === filter);
      if (!shown.length) page.append(el('p', { className: 'meta' }, 'No trips match this filter.'));
      const list = el('ul', { className: 'trip-list' });
      for (const trip of shown) list.append(card(trip));
      page.append(list);
    }
    root.replaceChildren(page);
  }

  function card(trip) {
    const r = trip.request || {};
    const li = el('li', { className: 'card trip-card', testid: 'trip-card' });
    li.dataset.tripId = trip.id;
    const open = el('button', { type: 'button', className: 'btn btn--secondary', testid: 'trip-open' }, 'View itinerary');
    open.addEventListener('click', () => renderDetail(trip.id));
    const del = el('button', { type: 'button', className: 'btn btn--ghost', testid: 'trip-delete' });
    del.append(svg(icon('trash')), 'Delete');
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
    const art = el('div', { className: 'trip-art' });
    art.append(photoFor(r.destination || trip.title, 'card'));
    const tags = el('div', { className: 'trip-tags' }, statusTag(trip));
    if (trip.booking?.reference) {
      tags.append(el('span', { className: 'tag tag--sim' }, 'Simulated'),
        el('span', { className: 'ref trip-reference', testid: 'trip-reference' }, trip.booking.reference));
    }
    li.append(art, el('div', { className: 'trip-body' },
      el('h2', { className: 'display trip-city' }, trip.title || r.destination || 'Trip'),
      el('p', { className: 'meta' }, `${r.startDate ?? '?'} – ${r.endDate ?? '?'} · ${travellersText(r.travellers)}`),
      tags,
      el('p', { className: 'trip-total price' }, `Total: ${formatTotals(tripTotals(trip))}`),
      el('div', { className: 'trip-actions' }, open, del)));
    return li;
  }

  function itinerary(offers) {
    const wrap = el('div', { className: 'itinerary' });
    for (const group of buildItinerary(offers)) {
      const ol = el('ol', { className: 'itin-list' });
      for (const { time, offer: o } of group.items) {
        const node = el('span', { className: 'itin-node' });
        node.append(svg(icon(Object.hasOwn(KIND_ICON, o.kind) ? KIND_ICON[o.kind] : 'ticket', { size: 'sm' })));
        const body = el('div', { className: 'itin-body' }, el('p', { className: 'itin-name' }, o.title),
          el('p', { className: 'meta' }, `${o.kind} – ${o.price ? formatMoney(o.price) : ''}`.trim()));
        const attr = attributionOf(o);
        if (attr) {
          if (attr.href) body.append(el('a', { className: 'attribution', href: attr.href, target: '_blank', rel: 'noopener noreferrer' }, attr.text));
          else body.append(el('span', { className: 'attribution' }, attr.text));
        }
        ol.append(el('li', {}, el('span', { className: 'itin-time num' }, time || ''), node, body));
      }
      wrap.append(el('section', { className: 'itin-day' }, el('h3', { className: 'label' }, dayLabel(group.day)), ol));
    }
    return wrap;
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
    const back = el('button', { type: 'button', className: 'btn btn--ghost' });
    back.append(svg(icon('arrow-left')), 'Back to trips');
    back.addEventListener('click', () => {
      message = '';
      renderList();
    });
    const mapEl = el('div', { className: 'map', testid: 'map' });
    const art = el('div', { className: 'trip-art' });
    art.append(photoFor(r.destination || trip.title, 'detail'));
    const tags = el('div', { className: 'trip-tags' }, statusTag(trip));
    if (trip.booking?.reference) tags.append(el('span', { className: 'tag tag--sim' }, 'Simulated'));
    const info = el('div', { className: 'trip-info' },
      el('h1', { className: 'h-screen' }, trip.title || r.destination || 'Trip'),
      el('p', { className: 'meta' }, `${r.startDate ?? '?'} – ${r.endDate ?? '?'} · ${travellersText(r.travellers)} · ${trip.status || 'draft'}`),
      tags);
    if (trip.booking?.reference) info.append(el('p', {}, `Reference: ${trip.booking.reference}`));
    info.append(el('p', { className: 'trip-total price' }, `Total: ${formatTotals(tripTotals(trip))}`));
    const detail = el('section', { className: 'card trip-detail', testid: 'trip-detail' },
      back, el('div', { className: 'trip-detail-top' }, art, info), mapEl, itinerary(trip.offers || []));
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

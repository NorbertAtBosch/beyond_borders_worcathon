import { geocode } from '../api.js';
import { formatMoney, pinLabel } from '../format.js';

const LEAFLET_JS = '/vendor/leaflet/leaflet.js';
const LEAFLET_CSS = '/vendor/leaflet/leaflet.css';

/** @returns {Promise<any>} */
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  return new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = LEAFLET_CSS;
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = LEAFLET_JS;
    s.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet missing')));
    s.onerror = () => reject(new Error('Leaflet failed to load'));
    document.head.appendChild(s);
  });
}

const esc = (v) =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Leaflet map with destination pin and offer markers.
 * @param {HTMLElement} el
 * @param {{onSelect?: (offerId: string) => void}} [opts]
 */
export function createMap(el, { onSelect } = {}) {
  let map = null;
  let failed = false;
  /** @type {Map<string, any>} */
  const markers = new Map();
  let destMarker = null;
  let version = 0;

  const fail = () => {
    failed = true;
    if (map) {
      map.remove();
      map = null;
    }
    markers.clear();
    destMarker = null;
    el.classList.add('map--unavailable');
    el.textContent = 'Map unavailable';
  };

  const ready = loadLeaflet().then((L) => {
    map = L.map(el).setView([48, 10], 4);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    }).addTo(map);
    tiles.on('tileerror', () => {
      if (!failed) el.dataset.tilesError = 'true';
    });
    return L;
  });
  const safe = ready.catch(() => {
    fail();
    return null;
  });

  const offerIcon = (L, o) => {
    const kind = o.kind === 'hotel' ? 'hotel' : 'activity';
    return L.divIcon({
      className: `marker marker-${kind}`,
      html: `<span class="pin pin--${kind}" data-offer-id="${esc(o.id ?? '')}">${esc(pinLabel(o.price))}</span>`,
      iconSize: null,
    });
  };
  const destIcon = (L, name) =>
    L.divIcon({
      className: 'marker marker-destination',
      html: `<span class="pin pin--dest" data-offer-id="destination" aria-label="${esc(name)}"></span>`,
      iconSize: null,
    });

  function clearOffers() {
    for (const m of markers.values()) m.remove();
    markers.clear();
  }

  function highlight(offerId) {
    for (const [id, m] of markers) {
      m.getElement()?.classList.toggle('marker-active', id === offerId);
      m.setZIndexOffset(id === offerId ? 1000 : 0);
    }
    markers.get(offerId)?.openPopup();
  }

  return {
    async showDestination({ name, lat, lon }) {
      const L = await safe;
      if (!L || !map) return;
      destMarker?.remove();
      destMarker = L.marker([lat, lon], { icon: destIcon(L, name) })
        .addTo(map)
        .bindPopup(`<strong class="pop-title">${esc(name)}</strong>`);
      map.setView([lat, lon], 11);
    },

    async showOffers(offers) {
      const L = await safe;
      if (!L || !map) return;
      const mine = ++version;
      clearOffers();
      const points = [];
      for (const o of offers || []) {
        if (o.kind === 'flight' || !o.location) continue;
        let { lat, lon } = o.location;
        if ((lat == null || lon == null) && o.location.name) {
          try {
            const p = await geocode(o.location.name);
            lat = p.lat;
            lon = p.lon;
          } catch {
            if (mine !== version || !map) return;
            continue; // one unknown place must not take the whole map down
          }
          if (mine !== version || !map) return;
        }
        if (lat == null || lon == null) continue;
        const price = o.price ? `<span class="pop-price">${esc(formatMoney(o.price))}</span>` : '';
        const m = L.marker([lat, lon], { icon: offerIcon(L, o) })
          .addTo(map)
          .bindPopup(`<strong class="pop-title">${esc(o.title)}</strong>${price}`);
        m.on('click', () => {
          highlight(o.id);
          onSelect?.(o.id);
        });
        markers.set(o.id, m);
        points.push([lat, lon]);
      }
      if (points.length) map.fitBounds(points, { padding: [30, 30], maxZoom: 14 });
    },

    highlight,

    /** Hover/focus link between a card and its pin; null clears. */
    link(offerId) {
      for (const [id, m] of markers) {
        m.getElement()?.classList.toggle('marker-linked', id === offerId);
      }
    },

    /** Recompute size after the container was hidden (mobile List/Map toggle). */
    invalidate() {
      map?.invalidateSize();
    },

    destroy() {
      version++;
      if (map) map.remove();
      map = null;
      markers.clear();
      destMarker = null;
    },
  };
}

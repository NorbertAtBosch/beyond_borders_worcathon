import { geocode } from '../api.js';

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
 */
export function createMap(el) {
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

  const icon = (L, cls, id) =>
    L.divIcon({ className: `marker ${cls}`, html: `<span data-offer-id="${esc(id ?? '')}"></span>`, iconSize: [22, 22] });

  function clearOffers() {
    for (const m of markers.values()) m.remove();
    markers.clear();
  }

  return {
    async showDestination({ name, lat, lon }) {
      const L = await safe;
      if (!L || !map) return;
      destMarker?.remove();
      destMarker = L.marker([lat, lon], { icon: icon(L, 'marker-destination', 'destination') })
        .addTo(map)
        .bindPopup(`<strong>${esc(name)}</strong>`);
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
        const cls = o.kind === 'hotel' ? 'marker-hotel' : 'marker-activity';
        const price = o.price ? `${esc(o.price.amount)} ${esc(o.price.currency)}` : '';
        const m = L.marker([lat, lon], { icon: icon(L, cls, o.id) })
          .addTo(map)
          .bindPopup(`<strong>${esc(o.title)}</strong><br>${price}`);
        markers.set(o.id, m);
        points.push([lat, lon]);
      }
      if (points.length) map.fitBounds(points, { padding: [30, 30], maxZoom: 14 });
    },

    highlight(offerId) {
      for (const [id, m] of markers) {
        m.getElement()?.classList.toggle('marker-active', id === offerId);
      }
      markers.get(offerId)?.openPopup();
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

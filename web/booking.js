import { prepareBooking, confirmBooking } from './api.js';
import { confirmDialog } from './components/confirmDialog.js';
import { el as h, svg } from './dom.js';
import { icon } from './components/icons.js';
import { KIND_LABEL } from './components/offerView.js';
import { notifyTripBooked } from './notifyBooking.js';
import { formatMoney, formatTotals, sumByCurrency, budgetShare } from './format.js';

const KIND_ICON = { flight: 'plane', hotel: 'bed', activity: 'ticket' };

/**
 * Mount the trip basket.
 * @param {HTMLElement} el
 * @param {{request: object, onChange?: (items: object[]) => void}} opts
 * @returns {{add(offer: object): void, remove(id: string): void, clear(): void, items(): object[]}}
 */
export function mountBasket(el, { request, onChange }) {
  /** @type {any[]} */
  let offers = [];
  let error = '';
  let booked = null;
  let saved = false;
  let busy = false;

  const items = () => offers.map((o) => ({ ...o }));

  function add(offer) {
    if (offer.kind === 'flight' || offer.kind === 'hotel') offers = offers.filter((o) => o.kind !== offer.kind);
    offers = offers.filter((o) => o.id !== offer.id);
    offers.push(offer);
    booked = null;
    render();
  }
  function remove(id) {
    offers = offers.filter((o) => o.id !== id);
    render();
  }
  function clear() {
    offers = [];
    render();
  }

  async function book() {
    error = '';
    saved = false;
    busy = true;
    render();
    try {
      const prepared = await prepareBooking({ request, offers });
      const confirmed = await confirmDialog(prepared.summary);
      if (!confirmed) return;
      const { booking } = await confirmBooking(prepared.confirmToken);
      booked = booking;
      try {
        const { saveTrip } = await import('./store/trips.js');
        saveTrip({
          status: 'booked',
          title: `${request.destination} ${request.startDate}`,
          request,
          offers: items(),
          booking: { reference: booking.reference, createdAt: booking.createdAt, totals: booking.totals },
        });
        saved = true;
        notifyTripBooked({ request, booking });
      } catch (e) {
        error = e?.message || 'The booking was made but the trip could not be saved.';
      }
      offers = [];
    } catch (e) {
      error = e?.message || 'Something went wrong.';
    } finally {
      busy = false;
      render();
    }
  }

  function render() {
    el.textContent = '';
    const section = h('section', { className: 'basket', testid: 'basket' });
    const list = items();
    section.append(
      h('header', { className: 'bsk-head' }, h('h2', { className: 'h-panel' }, 'Your trip'),
        h('span', { className: 'tag' }, `${list.length} ${list.length === 1 ? 'item' : 'items'}`)),
    );

    if (error) {
      section.append(h('p', { className: 'booking-error', testid: 'booking-error', attrs: { role: 'alert' } }, error));
    }
    if (booked) {
      const check = h('span', { className: 'success-ico' });
      check.append(svg(icon('check')));
      section.append(
        h('div', { className: 'booking-success', attrs: { role: 'status' } },
          check,
          h('h3', { className: 'h-panel' }, saved ? 'Trip saved' : 'Booking confirmed'),
          h('span', { className: 'label' }, 'Reference'),
          h('span', { className: 'ref display', testid: 'booking-reference' }, booked.reference),
          h('span', { className: 'tag tag--sim' }, 'Simulated'),
          h('p', { className: 'sim-note' }, 'Simulated – no real booking was made'),
          ...(saved ? [h('a', { className: 'btn btn--secondary', href: '#/trips' }, 'View in Trips')] : [])),
      );
    }
    if (offers.length === 0 && !booked) {
      section.append(h('p', { className: 'basket-empty meta' }, 'Add a flight, a stay or something to do.'));
    }
    const ul = h('ul', { className: 'bsk-list' });
    for (const o of offers) {
      const ico = h('span', { className: 'bsk-ico' });
      ico.append(svg(icon(Object.hasOwn(KIND_ICON, o.kind) ? KIND_ICON[o.kind] : 'ticket', { size: 'sm' })));
      const rm = h('button', { type: 'button', className: 'icon-btn bsk-remove', attrs: { 'aria-label': `Remove ${o.title}` } });
      rm.append(svg(icon('x')));
      rm.addEventListener('click', () => remove(o.id));
      ul.append(
        h('li', { className: 'bsk-line' }, ico,
          h('span', { className: 'bsk-text' }, h('span', { className: 'bsk-title' }, o.title), h('span', { className: 'fine' }, KIND_LABEL[o.kind] || o.kind)),
          h('span', { className: 'price' }, formatMoney(o.price)), rm),
      );
    }
    section.append(ul);

    const totals = sumByCurrency(list);
    const end = h('div', { className: 'bsk-end' });
    const sum = h('div', { className: 'bsk-sum' }, h('span', { className: 'label' }, 'Total'), h('span', { className: 'display bsk-total' }, formatTotals(totals)));
    const share = budgetShare(totals, request?.budget);
    if (share !== null && list.length) {
      const meter = h('span', { className: 'meter', attrs: { role: 'img', 'aria-label': `${share}% of budget used` } }, h('span', { className: 'meter-fill' }));
      meter.firstChild.style.width = `${share}%`;
      sum.append(h('span', { className: 'fine' }, `Budget ${formatMoney(request.budget)}`), meter);
    }
    const btn = h('button', { type: 'button', className: 'btn btn--primary btn--lg', testid: 'book-button' }, 'Book trip');
    btn.disabled = busy || offers.length === 0;
    btn.addEventListener('click', book);
    end.append(sum, h('span', { className: 'tag tag--sim' }, 'Simulated · no payment'), btn);
    section.append(end);
    el.append(section);
    onChange?.(items());
  }

  render();
  return { add, remove, clear, items };
}

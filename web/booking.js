import { prepareBooking, confirmBooking } from './api.js';
import { confirmDialog } from './components/confirmDialog.js';

/**
 * Mount the trip basket.
 * @param {HTMLElement} el
 * @param {{request: object}} opts
 * @returns {{add(offer: object): void, remove(id: string): void, clear(): void, items(): object[]}}
 */
export function mountBasket(el, { request }) {
  /** @type {any[]} */
  let offers = [];
  let error = '';
  let booked = null;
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
    const section = document.createElement('section');
    section.dataset.testid = 'basket';
    const h = document.createElement('h2');
    h.textContent = 'Trip basket';
    section.append(h);

    if (error) {
      const b = document.createElement('p');
      b.className = 'booking-error';
      b.setAttribute('role', 'alert');
      b.dataset.testid = 'booking-error';
      b.textContent = error;
      section.append(b);
    }
    if (booked) {
      const r = document.createElement('p');
      r.className = 'booking-reference';
      r.dataset.testid = 'booking-reference';
      r.textContent = booked.reference;
      const note = document.createElement('p');
      note.textContent = 'Simulated – no real booking was made';
      section.append(r, note);
    }
    if (offers.length === 0 && !booked) {
      const p = document.createElement('p');
      p.className = 'basket-empty';
      p.textContent = 'Your basket is empty.';
      section.append(p);
    }
    const ul = document.createElement('ul');
    for (const o of offers) {
      const li = document.createElement('li');
      li.textContent = `${o.title} – ${o.price.amount.toFixed(2)} ${o.price.currency} `;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = 'Remove';
      rm.addEventListener('click', () => remove(o.id));
      li.append(rm);
      ul.append(li);
    }
    section.append(ul);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Book';
    btn.dataset.testid = 'book-button';
    btn.disabled = busy || offers.length === 0;
    btn.addEventListener('click', book);
    section.append(btn);
    el.append(section);
  }

  render();
  return { add, remove, clear, items };
}

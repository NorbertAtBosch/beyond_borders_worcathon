import { el, svg } from '../dom.js';
import { icon } from './icons.js';
import { formatMoney } from '../format.js';

const KIND_ICON = { flight: 'plane', hotel: 'bed', activity: 'ticket' };

/**
 * Show a native confirmation dialog for a prepared simulated booking.
 * @param {{lines:{title:string,kind:string,price:{amount:number,currency:string}}[], totals:{currency:string,amount:number}[]}} summary
 * @returns {Promise<boolean>} true only when the person clicks "Confirm booking"
 */
export function confirmDialog(summary) {
  return new Promise((resolve) => {
    const heading = el('h2', { id: 'confirm-title', className: 'h-panel' }, 'Confirm simulated booking');
    const dialog = el('dialog', { className: 'panel confirm-dialog', testid: 'confirm-dialog', attrs: { 'aria-labelledby': 'confirm-title' } });

    const ul = el('ul', { className: 'confirm-lines' });
    for (const l of summary.lines) {
      const ico = el('span', { className: 'confirm-ico' });
      ico.append(svg(icon(Object.hasOwn(KIND_ICON, l.kind) ? KIND_ICON[l.kind] : 'ticket')));
      ul.append(
        el('li', {}, ico,
          el('span', { className: 'confirm-what' }, el('span', { className: 'offer-title' }, l.title), el('span', { className: 'offer-meta' }, l.kind)),
          el('span', { className: 'price' }, formatMoney(l.price))),
      );
    }
    const totals = el('p', { className: 'confirm-totals display' }, 'Total: ' + summary.totals.map(formatMoney).join(' + '));
    const notice = el('p', { className: 'sim-note confirm-notice' }, 'This is a simulation. No real booking or payment will be made.');

    const cancel = el('button', { type: 'button', className: 'btn btn--secondary', testid: 'cancel-booking', autofocus: true }, 'Cancel');
    const ok = el('button', { type: 'button', className: 'btn btn--primary', testid: 'confirm-booking' }, 'Confirm booking');
    dialog.append(heading, ul, totals, notice, el('div', { className: 'confirm-actions' }, cancel, ok));

    let result = false;
    ok.addEventListener('click', () => { result = true; dialog.close(); });
    cancel.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });

    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

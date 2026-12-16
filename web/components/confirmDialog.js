/**
 * Show a native confirmation dialog for a prepared simulated booking.
 * @param {{lines:{title:string,kind:string,price:{amount:number,currency:string}}[], totals:{currency:string,amount:number}[]}} summary
 * @returns {Promise<boolean>} true only when the person clicks "Confirm booking"
 */
export function confirmDialog(summary) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'confirm-dialog';
    dialog.dataset.testid = 'confirm-dialog';

    const h = document.createElement('h2');
    h.textContent = 'Confirm simulated booking';
    const ul = document.createElement('ul');
    for (const l of summary.lines) {
      const li = document.createElement('li');
      li.textContent = `${l.title} (${l.kind}) – ${l.price.amount.toFixed(2)} ${l.price.currency}`;
      ul.append(li);
    }
    const totals = document.createElement('p');
    totals.className = 'confirm-totals';
    totals.textContent = 'Total: ' + summary.totals.map((t) => `${t.amount.toFixed(2)} ${t.currency}`).join(' + ');
    const notice = document.createElement('p');
    notice.className = 'confirm-notice';
    notice.textContent = 'This is a simulation. No real booking or payment will be made.';

    const actions = document.createElement('div');
    actions.className = 'confirm-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.dataset.testid = 'cancel-booking';
    cancel.autofocus = true;
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.textContent = 'Confirm booking';
    ok.dataset.testid = 'confirm-booking';
    actions.append(cancel, ok);

    dialog.append(h, ul, totals, notice, actions);

    let result = false;
    ok.addEventListener('click', () => { result = true; dialog.close(); });
    cancel.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });

    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

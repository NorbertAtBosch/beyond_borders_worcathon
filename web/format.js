/** @param {{amount:number,currency:string}} price */
export function formatMoney(price) {
  return `${Number(price.amount).toFixed(2)} ${price.currency}`;
}

/** Sum offer prices per currency, keeping first-seen currency order. Offers without a price are skipped. */
export function sumByCurrency(offers) {
  const sums = new Map();
  for (const o of offers || []) {
    if (!o.price) continue;
    sums.set(o.price.currency, (sums.get(o.price.currency) || 0) + Number(o.price.amount));
  }
  return [...sums].map(([currency, amount]) => ({ currency, amount }));
}

/** @param {{amount:number,currency:string}[]} totals */
export function formatTotals(totals) {
  if (!totals.length) return '0.00';
  return totals.map(formatMoney).join(' + ');
}

/** Compact price for a map pin, e.g. "€95". */
export function pinLabel(price) {
  if (!price) return '';
  const amount = Number(price.amount);
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: price.currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${Math.round(amount)} ${price.currency}`;
  }
}

/** Share of budget used as a 0-100 integer, or null when it cannot be told. */
export function budgetShare(totals, budget) {
  if (!budget || !(Number(budget.amount) > 0)) return null;
  if (!Array.isArray(totals) || totals.length !== 1) return null;
  if (totals[0].currency !== budget.currency) return null;
  return Math.min(100, Math.max(0, Math.round((Number(totals[0].amount) / Number(budget.amount)) * 100)));
}

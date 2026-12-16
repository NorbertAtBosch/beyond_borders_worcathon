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

/** Relative time such as "5 min ago"; local YYYY-MM-DD past a week; '' when invalid. */
export function timeAgo(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = (now - t) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return 'yesterday';
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} days ago`;
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

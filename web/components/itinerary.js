function anchor(o) {
  const d = o?.details || {};
  const s = o?.kind === 'flight' ? d.departAt : o?.kind === 'hotel' ? d.checkIn : o?.kind === 'activity' ? d.date : null;
  if (typeof s !== 'string') return { day: null, time: null };
  const day = /^\d{4}-\d\d-\d\d/.test(s) ? s.slice(0, 10) : null;
  const t = s.match(/T(\d\d:\d\d)/);
  return { day, time: day && t ? t[1] : null };
}

/** Group offers by day (ascending), then time (null last), then input order; undated offers trail with day:null. */
export function buildItinerary(offers) {
  const dated = new Map();
  const undated = [];
  (offers || []).forEach((offer, i) => {
    const { day, time } = anchor(offer);
    const item = { time, offer, i };
    if (!day) undated.push(item);
    else dated.set(day, [...(dated.get(day) || []), item]);
  });
  const order = (a, b) => (a.time === b.time ? a.i - b.i : a.time === null ? 1 : b.time === null ? -1 : a.time < b.time ? -1 : 1);
  const strip = (items) => items.sort(order).map(({ time, offer }) => ({ time, offer }));
  const out = [...dated.keys()].sort().map((day) => ({ day, items: strip(dated.get(day)) }));
  if (undated.length) out.push({ day: null, items: strip(undated) });
  return out;
}

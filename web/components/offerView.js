export const KIND_ORDER = ['flight', 'hotel', 'activity'];
export const KIND_LABEL = { flight: 'Flights', hotel: 'Hotels', activity: 'Activities' };

export function groupByKind(offers) {
  const g = { flight: [], hotel: [], activity: [], other: [] };
  for (const o of offers || []) (g[o.kind] && o.kind !== 'other' ? g[o.kind] : g.other).push(o);
  return g;
}

const join = (parts) => parts.filter((p) => p !== '' && p != null).join(' · ');

export function offerMeta(offer) {
  const d = offer?.details || {};
  if (offer?.kind === 'flight') {
    const route = d.from && d.to ? `${d.from} → ${d.to}` : d.from || d.to || '';
    const stops = d.stops == null ? '' : d.stops === 0 ? 'Nonstop' : `${d.stops} ${d.stops === 1 ? 'stop' : 'stops'}`;
    return join([route, stops]);
  }
  if (offer?.kind === 'hotel') {
    return join([d.nights != null ? `${d.nights} nights` : '', d.checkIn ? `check-in ${d.checkIn}` : '']);
  }
  if (offer?.kind === 'activity') {
    return join([d.date || '', d.durationHours != null ? `${d.durationHours} h` : '']);
  }
  return '';
}

const hhmm = (s) => (typeof s === 'string' && /T(\d\d:\d\d)/.test(s) ? s.match(/T(\d\d:\d\d)/)[1] : '');

export function flightTimes(offer) {
  const depart = hhmm(offer?.details?.departAt);
  const arrive = hhmm(offer?.details?.arriveAt);
  return depart || arrive ? { depart, arrive } : null;
}

export function searchPhase({ conversation, results, busy, error }) {
  if (results) return 'results';
  if (conversation.length === 0 && !busy && !error) return 'hero';
  return 'plan';
}

export function shouldAutoSearch({ turn, results, busy, error, startedFor }) {
  return (
    turn?.kind === 'ready' &&
    typeof turn.request === 'object' &&
    turn.request !== null &&
    !results &&
    !busy &&
    !error &&
    startedFor !== turn
  );
}

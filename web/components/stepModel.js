import { formatMoney, formatTotals, sumByCurrency } from '../format.js';

export const STEPS = Object.freeze([
  { key: 'flight', label: 'Flight', icon: 'plane', heading: 'Choose your flight' },
  { key: 'hotel', label: 'Hotel', icon: 'bed', heading: 'Choose your stay' },
  { key: 'activity', label: 'Activities', icon: 'ticket', heading: 'Add things to do' },
  { key: 'review', label: 'Review & book', icon: 'check', heading: 'Review & book' },
].map(Object.freeze));

export const STEP_KEYS = STEPS.map((s) => s.key);

const SINGLE_CHOICE = ['flight', 'hotel'];

export function stepOffers(groups, key) {
  if (key === 'flight') return groups.flight;
  if (key === 'hotel') return groups.hotel;
  if (key === 'activity') return [...groups.activity, ...groups.other];
  return [];
}

export function stepForOffer(offer) {
  if (offer?.kind === 'flight') return 'flight';
  if (offer?.kind === 'hotel') return 'hotel';
  return 'activity';
}

export function initialStep(groups) {
  return ['flight', 'hotel', 'activity'].find((k) => stepOffers(groups, k).length > 0) || 'flight';
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function stepStatus(key, groups, items) {
  if (key === 'review') {
    return {
      count: items.length,
      countText: plural(items.length, 'item'),
      done: false,
      choice: items.length ? formatTotals(sumByCurrency(items)) : '',
    };
  }
  const count = stepOffers(groups, key).length;
  const chosen = items.filter((i) => stepForOffer(i) === key);
  let choice = '';
  if (chosen.length === 1) choice = `${chosen[0].title} · ${formatMoney(chosen[0].price)}`;
  else if (chosen.length > 1) choice = `${chosen.length} selected · ${formatTotals(sumByCurrency(chosen))}`;
  return { count, countText: plural(count, 'option'), done: chosen.length > 0, choice };
}

export function missingKinds(groups, items) {
  return SINGLE_CHOICE.filter((k) => stepOffers(groups, k).length > 0 && !items.some((i) => stepForOffer(i) === k));
}

export function arrowTarget(index, keyName, n = 4) {
  if (keyName === 'ArrowRight' || keyName === 'ArrowDown') return (index + 1) % n;
  if (keyName === 'ArrowLeft' || keyName === 'ArrowUp') return (index + n - 1) % n;
  if (keyName === 'Home') return 0;
  if (keyName === 'End') return n - 1;
  return undefined;
}

export function neighbour(key, dir) {
  const i = STEP_KEYS.indexOf(key) + dir;
  return i < 0 || i >= STEP_KEYS.length ? null : STEP_KEYS[i];
}

export function suggestNext(offer) {
  if (offer?.kind === 'flight') return 'hotel';
  if (offer?.kind === 'hotel') return 'activity';
  return null;
}

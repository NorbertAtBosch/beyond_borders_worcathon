import test from 'node:test';
import assert from 'node:assert/strict';
import { groupByKind } from '../../web/components/offerView.js';
import { formatTotals, sumByCurrency } from '../../web/format.js';
import {
  STEPS, STEP_KEYS, stepOffers, stepForOffer, initialStep, stepStatus,
  missingKinds, arrowTarget, neighbour, suggestNext,
} from '../../web/components/stepModel.js';

const o = (kind, title = kind, amount = 120) => ({ kind, title, price: { amount, currency: 'EUR' } });
const groupsOf = (...offers) => groupByKind(offers);

test('STEPS lists Flight, Hotel, Activities, Review & book in order', () => {
  assert.deepEqual(STEPS.map((s) => s.key), ['flight', 'hotel', 'activity', 'review']);
  assert.deepEqual(STEPS.map((s) => s.label), ['Flight', 'Hotel', 'Activities', 'Review & book']);
  assert.deepEqual(STEP_KEYS, ['flight', 'hotel', 'activity', 'review']);
  assert.ok(Object.isFrozen(STEPS));
});

test('stepOffers buckets other kinds into activities and returns nothing for review', () => {
  const g = groupsOf(o('flight'), o('hotel'), o('activity', 'a'), o('car', 'c'));
  assert.equal(stepOffers(g, 'flight').length, 1);
  assert.equal(stepOffers(g, 'hotel').length, 1);
  assert.deepEqual(stepOffers(g, 'activity').map((x) => x.title), ['a', 'c']);
  assert.deepEqual(stepOffers(g, 'review'), []);
});

test('initialStep opens the first step that has offers', () => {
  assert.equal(initialStep(groupsOf(o('flight'), o('hotel'))), 'flight');
  assert.equal(initialStep(groupsOf(o('hotel'))), 'hotel');
  assert.equal(initialStep(groupsOf(o('activity'))), 'activity');
  assert.equal(initialStep(groupsOf()), 'flight');
});

test('stepStatus counts options and shows the single choice', () => {
  const g = groupsOf(o('flight', 'F1'), o('flight', 'F2'), o('flight', 'F3'));
  assert.deepEqual(stepStatus('flight', g, [g.flight[0]]), { count: 3, countText: '3 options', done: true, choice: 'F1 · 120.00 EUR' });
  const one = groupsOf(o('flight'));
  assert.equal(stepStatus('flight', one, []).countText, '1 option');
  assert.equal(stepStatus('flight', one, []).choice, '');
  assert.equal(stepStatus('flight', one, []).done, false);
});

test('stepStatus summarises several activities', () => {
  const items = [o('activity', 'a', 10), o('activity', 'b', 5)];
  const s = stepStatus('activity', groupsOf(...items), items);
  assert.equal(s.choice, `2 selected · ${formatTotals(sumByCurrency(items))}`);
  assert.equal(s.done, true);
});

test('stepStatus review counts items and is never done', () => {
  const g = groupsOf();
  assert.equal(stepStatus('review', g, []).countText, '0 items');
  assert.equal(stepStatus('review', g, [o('flight')]).countText, '1 item');
  assert.equal(stepStatus('review', g, [o('flight')]).done, false);
  assert.equal(stepStatus('review', g, [o('flight')]).choice, '120.00 EUR');
});

test('missingKinds lists single-choice kinds with offers but no choice', () => {
  const g = groupsOf(o('flight'), o('activity'));
  assert.deepEqual(missingKinds(g, []), ['flight']);
  assert.deepEqual(missingKinds(groupsOf(o('flight'), o('hotel')), [o('flight')]), ['hotel']);
  assert.deepEqual(missingKinds(groupsOf(o('activity')), []), []);
});

test('arrowTarget wraps like the old tabs', () => {
  assert.equal(arrowTarget(3, 'ArrowRight'), 0);
  assert.equal(arrowTarget(0, 'ArrowLeft'), 3);
  assert.equal(arrowTarget(1, 'ArrowDown'), 2);
  assert.equal(arrowTarget(1, 'ArrowUp'), 0);
  assert.equal(arrowTarget(2, 'Home'), 0);
  assert.equal(arrowTarget(0, 'End'), 3);
  assert.equal(arrowTarget(0, 'a'), undefined);
});

test('neighbour clamps at both ends', () => {
  assert.equal(neighbour('flight', -1), null);
  assert.equal(neighbour('review', 1), null);
  assert.equal(neighbour('hotel', 1), 'activity');
});

test('suggestNext points flight→hotel→activity only', () => {
  assert.equal(suggestNext(o('flight')), 'hotel');
  assert.equal(suggestNext(o('hotel')), 'activity');
  assert.equal(suggestNext(o('activity')), null);
});

test('stepForOffer maps unknown kinds to activity', () => {
  assert.equal(stepForOffer(o('flight')), 'flight');
  assert.equal(stepForOffer(o('hotel')), 'hotel');
  assert.equal(stepForOffer(o('car')), 'activity');
});

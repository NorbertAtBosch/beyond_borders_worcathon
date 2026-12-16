import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAgentTurn, validateAgentTurn, validateTripRequest, validateFactsRequest, validateDestinationFacts } from '../../server/agent/schema.mjs';

const req = () => ({ destination: 'Lisbon', startDate: '2027-03-10', endDate: '2027-03-14', travellers: { adults: 2, children: 0 }, interests: [] });

test('valid ready and clarify turns pass', () => {
  assert.equal(validateAgentTurn({ kind: 'ready', request: req(), summary: 's' }).ok, true);
  const q = { id: 'a', text: 't', type: 'choice', options: ['x'], field: 'startDate' };
  assert.equal(validateAgentTurn({ kind: 'clarify', questions: [q] }).ok, true);
});

test('unknown kind and empty questions fail', () => {
  assert.equal(validateAgentTurn({ kind: 'x' }).ok, false);
  assert.equal(validateAgentTurn({ kind: 'clarify', questions: [] }).ok, false);
  assert.equal(validateAgentTurn({ kind: 'clarify', questions: [{ id: 'a', text: 't', type: 'bad', field: 'f' }] }).ok, false);
});

test('errors name the field', () => {
  const r = validateTripRequest({ ...req(), endDate: '2027-03-01' });
  assert.match(r.errors.join(), /endDate/);
  assert.match(validateTripRequest({ ...req(), travellers: { adults: 0, children: 0 } }).errors.join(), /adults/);
  assert.match(validateTripRequest({ ...req(), travellers: { adults: 1, children: -1 } }).errors.join(), /children/);
  assert.match(validateTripRequest({ ...req(), startDate: '10/03/2027' }).errors.join(), /startDate/);
  assert.match(validateTripRequest({ ...req(), interests: 'food' }).errors.join(), /interests/);
  const t = validateAgentTurn({ kind: 'ready', request: { ...req(), startDate: 'x' }, summary: 's' });
  assert.match(t.errors.join(), /request\.startDate/);
});

test('validateFactsRequest accepts destination and optional startDate; rejects empty, >100 chars, bad date', () => {
  const a = validateFactsRequest({ destination: '  Lisbon ', startDate: '2027-03-10', extra: 1 });
  assert.deepEqual(a, { ok: true, value: { destination: 'Lisbon', startDate: '2027-03-10' } });
  assert.deepEqual(validateFactsRequest({ destination: 'Lisbon' }).value, { destination: 'Lisbon', startDate: null });
  assert.equal(validateFactsRequest({ destination: '   ' }).ok, false);
  assert.equal(validateFactsRequest({ destination: 'x'.repeat(101) }).ok, false);
  assert.equal(validateFactsRequest({ destination: 'x'.repeat(100) }).ok, true);
  assert.equal(validateFactsRequest({ destination: 'Lisbon', startDate: '2027-02-30' }).ok, false);
  assert.equal(validateFactsRequest({ destination: 'Lisbon', startDate: 'soon' }).ok, false);
  assert.equal(validateFactsRequest(null).ok, false);
});

const fact = (n) => `Fact number ${n} is a sentence about history.`;

test('validateDestinationFacts accepts 3-5 distinct sentences', () => {
  for (const n of [3, 4, 5]) {
    const r = validateDestinationFacts({ facts: Array.from({ length: n }, (_, i) => `  ${fact(i)} `) });
    assert.equal(r.ok, true);
    assert.equal(r.value.facts[0], fact(0));
    assert.equal(r.value.facts.length, n);
  }
});

test('validateDestinationFacts rejects 2 or 6 items, duplicates, URLs, newlines, too short/long', () => {
  const ok = [fact(1), fact(2), fact(3)];
  const bad = (facts) => validateDestinationFacts({ facts });
  assert.equal(bad([fact(1), fact(2)]).ok, false);
  assert.equal(bad([1, 2, 3, 4, 5, 6].map(fact)).ok, false);
  assert.equal(bad([...ok.slice(0, 2), fact(1).toUpperCase()]).ok, false);
  assert.equal(bad([...ok.slice(0, 2), 'See https://example.com for more']).ok, false);
  assert.equal(bad([...ok.slice(0, 2), 'Visit http://example.com for more']).ok, false);
  assert.equal(bad([...ok.slice(0, 2), 'A <b>bold</b> historical claim']).ok, false);
  assert.equal(bad([...ok.slice(0, 2), 'Two lines\nof history here']).ok, false);
  const short = bad([...ok.slice(0, 2), 'too short']);
  assert.deepEqual(short.errors, ['facts[2]: must be 10-220 characters']);
  assert.equal(bad([...ok.slice(0, 2), 'x'.repeat(221)]).ok, false);
  assert.equal(bad([...ok.slice(0, 2), 5]).ok, false);
  assert.equal(validateDestinationFacts(null).ok, false);
  assert.equal(validateDestinationFacts({}).ok, false);
});

const bare = () => { const r = req(); delete r.travellers; return { kind: 'ready', request: r, summary: 'Trip.' }; };

test('normalizeAgentTurn fills missing travellers and budget', () => {
  const { turn, filled } = normalizeAgentTurn(bare());
  assert.deepEqual(turn.request.travellers, { adults: 1, children: 0 });
  assert.deepEqual(turn.request.budget, { amount: 1000, currency: 'EUR' });
  assert.deepEqual(filled, ['travellers', 'budget']);
  assert.match(turn.summary, /^Trip\. Assuming 1 adult and a budget of 1000 EUR\.$/);
  assert.equal(validateAgentTurn(turn).ok, true);
});

test('normalizeAgentTurn fills only missing sub-fields', () => {
  const t = bare(); t.request.travellers = { adults: 2 }; t.request.budget = { amount: 500 };
  const { turn } = normalizeAgentTurn(t);
  assert.deepEqual(turn.request.travellers, { adults: 2, children: 0 });
  assert.deepEqual(turn.request.budget, { amount: 500, currency: 'EUR' });
  const m = bare(); m.request.budget = {};
  assert.equal(validateAgentTurn(normalizeAgentTurn(m).turn).ok, false);
});

test("normalizeAgentTurn keeps the model's values", () => {
  const t = { kind: 'ready', request: { ...req(), budget: { amount: 5, currency: 'USD' } }, summary: 's' };
  const r = normalizeAgentTurn(t);
  assert.deepEqual(r.turn, t);
  assert.deepEqual(r.filled, []);
});

test('normalizeAgentTurn does not mask invalid values', () => {
  const t = bare(); t.request.travellers = { adults: 0, children: 0 };
  const r = normalizeAgentTurn(t).turn;
  assert.equal(r.request.travellers.adults, 0);
  const v = validateAgentTurn(r);
  assert.equal(v.ok, false);
  assert.match(v.errors.join(), /adults/);
  const s = bare(); s.request.travellers = 'two';
  const rs = normalizeAgentTurn(s).turn;
  assert.equal(rs.request.travellers, 'two');
  assert.equal(validateAgentTurn(rs).ok, false);
});

test('normalizeAgentTurn passes clarify and non-objects through unchanged', () => {
  const c = { kind: 'clarify', questions: [] };
  assert.equal(normalizeAgentTurn(c).turn, c);
  assert.equal(normalizeAgentTurn('x').turn, 'x');
  assert.equal(normalizeAgentTurn(null).turn, null);
  const n = { kind: 'ready', request: 'nope' };
  assert.equal(normalizeAgentTurn(n).turn, n);
});

test('normalizeAgentTurn does not mutate its input', () => {
  const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
  const t = bare(); delete t.request.interests;
  const snap = JSON.parse(JSON.stringify(t));
  const { turn } = normalizeAgentTurn(deepFreeze(t));
  assert.deepEqual(t, snap);
  assert.deepEqual(turn.request.interests, []);
});

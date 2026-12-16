import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAgentTurn, validateTripRequest } from '../../server/agent/schema.mjs';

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

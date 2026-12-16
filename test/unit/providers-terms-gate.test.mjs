import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TERMS_REGISTRY, assertTermsAllowed, allowedHosts, PROVIDER_USER_AGENT, TERMS_RECIPE,
} from '../../server/search/real/termsGate.mjs';

const good = {
  providerId: 'x', hosts: ['x.example'], termsUrl: 'https://x.example/tos',
  reviewedOn: '2026-12-16', verdict: 'allowed', license: 'MIT', attribution: 'x', notes: '',
};

test('unknown provider throws terms_not_cleared', () => {
  assert.throws(() => assertTermsAllowed('nope'), { code: 'terms_not_cleared' });
});

test('blocked entry throws', () => {
  assert.throws(() => assertTermsAllowed('x', [{ ...good, verdict: 'blocked' }]), { code: 'terms_not_cleared' });
});

test('incomplete entries throw', () => {
  for (const f of ['termsUrl', 'reviewedOn', 'license', 'hosts']) {
    const e = { ...good }; delete e[f];
    assert.throws(() => assertTermsAllowed('x', [e]), { code: 'terms_not_cleared' }, f);
  }
  assert.throws(() => assertTermsAllowed('x', [{ ...good, hosts: [] }]), { code: 'terms_not_cleared' });
});

test('wikivoyage passes and hosts match', () => {
  const e = assertTermsAllowed('wikivoyage');
  assert.equal(e.license, 'CC BY-SA 4.0');
  assert.equal(e.attribution, 'Wikivoyage contributors, CC BY-SA 4.0');
  assert.deepEqual(allowedHosts('wikivoyage'), ['en.wikivoyage.org']);
  assert.ok(Object.isFrozen(TERMS_REGISTRY));
});

test('user agent is generic; recipe present', () => {
  assert.ok(!PROVIDER_USER_AGENT.includes('@'));
  assert.ok(TERMS_RECIPE.length >= 7 && TERMS_RECIPE.every((s) => typeof s === 'string'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TERMS_REGISTRY, assertTermsAllowed, allowedHosts, consentPostHosts, PROVIDER_USER_AGENT, TERMS_RECIPE, VERDICTS, termsExceptions,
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

const exc = {
  acceptedBy: 'product owner', acceptedOn: '2026-12-16', reason: 'r', mitigations: ['m'],
};
const restricted = { ...good, verdict: 'restricted', termsSummary: 'quote', ownerException: exc };

test('VERDICTS lists the three verdicts', () => {
  assert.deepEqual([...VERDICTS], ['allowed', 'restricted', 'blocked']);
});

test('restricted without ownerException throws', () => {
  const e = { ...restricted }; delete e.ownerException;
  assert.throws(() => assertTermsAllowed('x', [e]), /verdict restricted without owner exception/);
});

test('restricted with valid exception passes', () => {
  assert.equal(assertTermsAllowed('x', [restricted]).providerId, 'x');
});

test('restricted with incomplete ownerException throws per field', () => {
  const cases = {
    acceptedBy: { ...exc, acceptedBy: '' },
    acceptedOn: { ...exc, acceptedOn: '16/12/2026' },
    reason: { ...exc, reason: '' },
    mitigations: { ...exc, mitigations: [] },
  };
  for (const [f, ownerException] of Object.entries(cases)) {
    assert.throws(
      () => assertTermsAllowed('x', [{ ...restricted, ownerException }]),
      (err) => err.code === 'terms_not_cleared' && err.message.includes(`incomplete owner exception: ${f}`),
      f,
    );
  }
});

test('restricted requires termsSummary', () => {
  assert.throws(() => assertTermsAllowed('x', [{ ...restricted, termsSummary: '' }]), { code: 'terms_not_cleared' });
});

test('unknown verdict throws', () => {
  assert.throws(() => assertTermsAllowed('x', [{ ...good, verdict: 'maybe' }]), /verdict maybe/);
});

test('google-flights and tripadvisor pass only through their owner exception', () => {
  for (const id of ['google-flights', 'tripadvisor']) {
    const e = assertTermsAllowed(id);
    assert.equal(e.verdict, 'restricted');
    assert.ok(Object.isFrozen(e.ownerException));
    assert.equal(e.ownerException.reason, 'product owner chose these sites for a local personal prototype');
    const m = e.ownerException.mitigations.join('|');
    if (id === 'tripadvisor') assert.ok(m.includes('no consent click') && m.includes('GET only'));
    else assert.ok(m.includes('consent.google.com') && !m.includes('no consent click'));
    assert.match(e.reviewedOn, /^\d{4}-\d{2}-\d{2}$/);
    const stripped = { ...e }; delete stripped.ownerException;
    assert.throws(() => assertTermsAllowed(id, [stripped]), { code: 'terms_not_cleared' });
  }
  assert.deepEqual(allowedHosts('tripadvisor'), ['www.tripadvisor.com']);
  assert.equal(assertTermsAllowed('wikidata').verdict, 'allowed');
});

test('termsExceptions lists exactly the restricted providers', () => {
  const list = termsExceptions();
  assert.deepEqual(list.map((x) => x.providerId).sort(), ['google-flights', 'tripadvisor']);
  assert.ok(list.every((x) => x.reason && x.mitigations.length));
});

test('recipe mentions restricted and ownerException', () => {
  const r = TERMS_RECIPE.join('\n');
  assert.ok(r.includes('restricted') && r.includes('ownerException'));
});

test('consent POST hosts are allowed for google-flights only', () => {
  assert.deepEqual(consentPostHosts('google-flights'), ['consent.google.com', 'consent.youtube.com']);
  assert.deepEqual(consentPostHosts('tripadvisor'), []);
  assert.deepEqual(consentPostHosts('wikivoyage'), []);
  assert.match(TERMS_RECIPE.join('|'), /product owner explicitly allows a consent submit/);
  assert.match(assertTermsAllowed('google-flights').notes, /product owner/);
});

const licensed = { ...good, access: 'licensed-api', credentialEnv: 'X_KEY' };

test('nuitee is a licensed-api entry and passes; scraped entries are unchanged', () => {
  const e = assertTermsAllowed('nuitee');
  assert.equal(e.access, 'licensed-api');
  assert.deepEqual(TERMS_REGISTRY.filter((x) => x.access === 'licensed-api').map((x) => x.providerId), ['nuitee']);
  assert.deepEqual(termsExceptions().map((x) => x.providerId), ['google-flights', 'tripadvisor']);
  assert.ok(Object.isFrozen(TERMS_REGISTRY));
});

test('malformed licensed-api entries throw terms_not_cleared', () => {
  assert.doesNotThrow(() => assertTermsAllowed('x', [licensed]));
  const bad = [{ ...licensed, credentialEnv: undefined }, { ...licensed, credentialEnv: ' ' }, { ...licensed, ownerException: exc },
    { ...licensed, consentPostHosts: ['c.example'] }, { ...licensed, robots: 'r' }, { ...licensed, verdict: 'restricted' }];
  for (const e of bad) assert.throws(() => assertTermsAllowed('x', [e]), { code: 'terms_not_cleared' });
});

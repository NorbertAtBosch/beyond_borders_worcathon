import test from 'node:test';
import assert from 'node:assert/strict';
import { isHostAllowed, landingHost } from '../../server/search/playwrightHarness.mjs';

test('isHostAllowed allows the host and its subdomains', () => {
  assert.equal(isHostAllowed('google.com', ['google.com']), true);
  assert.equal(isHostAllowed('www.google.com', ['google.com']), true);
  assert.equal(isHostAllowed('WWW.Google.com', ['Google.com']), true);
});

test('isHostAllowed rejects suffix lookalikes and empty input', () => {
  assert.equal(isHostAllowed('evilgoogle.com', ['google.com']), false);
  assert.equal(isHostAllowed('google.com.evil.io', ['google.com']), false);
  assert.equal(isHostAllowed('', ['google.com']), false);
  assert.equal(isHostAllowed('google.com', []), false);
});

test('landingHost lowercases the hostname and returns empty for bad URLs', () => {
  assert.equal(landingHost('https://WWW.Google.COM/travel/flights?x=1'), 'www.google.com');
  assert.equal(landingHost('not a url'), '');
  assert.equal(landingHost(''), '');
  assert.equal(landingHost(undefined), '');
});

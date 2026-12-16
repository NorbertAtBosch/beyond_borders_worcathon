import test from 'node:test';
import assert from 'node:assert/strict';
import { attributionOf } from '../../web/components/attribution.js';

test('attributionOf links to the offer url when present', () => {
  assert.deepEqual(attributionOf({ url: 'https://x/y', details: { attribution: 'CC BY-SA' } }), {
    text: 'CC BY-SA',
    href: 'https://x/y',
  });
});

test('attributionOf is plain text without a url and null without attribution', () => {
  assert.deepEqual(attributionOf({ details: { attribution: 'CC BY-SA' } }), { text: 'CC BY-SA', href: null });
  assert.equal(attributionOf({ details: {} }), null);
  assert.equal(attributionOf({ title: 'x' }), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { FREE_LICENCE_RE, sniffImage } from '../../server/photos/wikimedia.mjs';

const dir = new URL('../../data/photos/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'));
const SLUGS = ['amsterdam', 'athens', 'barcelona', 'berlin', 'budapest', 'lisbon', 'london', 'madrid', 'paris', 'porto', 'prague', 'rome', 'vienna'];

function jpegWidth(buf) {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) return 0;
    const m = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return buf.readUInt16BE(i + 7);
    i += 2 + len;
  }
  return 0;
}

test('bundled photo index lists exactly the 13 cities', () => {
  assert.deepEqual(Object.keys(index).sort(), SLUGS);
});

test('every bundled photo is a small, wide, freely licensed JPEG with attribution', () => {
  let total = 0;
  for (const [slug, city] of Object.entries(index)) {
    assert.ok(city.name, slug);
    assert.ok(Array.isArray(city.aliases), slug);
    assert.ok(city.landmarks.length >= 2 && city.landmarks.length <= 3, `${slug} landmarks`);
    for (const p of [city.hero, ...city.landmarks]) {
      const label = `${slug}/${p.file}`;
      assert.ok(p.alt && p.author, label);
      if (p !== city.hero) assert.ok(p.name, label);
      const buf = readFileSync(new URL(p.file, dir));
      total += buf.length;
      assert.equal(sniffImage(buf), 'jpg', label);
      assert.ok(buf.length < 600_000, `${label} size`);
      assert.ok(jpegWidth(buf) >= 640, `${label} width`);
      assert.match(p.licence, FREE_LICENCE_RE, label);
      assert.match(p.sourceUrl, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/, label);
      assert.ok(p.licenceUrl === null || p.licenceUrl.startsWith('https:'), label);
    }
  }
  assert.ok(total < 12_000_000, `total ${total}`);
  assert.ok(statSync(new URL('index.json', dir)).size > 0);
});

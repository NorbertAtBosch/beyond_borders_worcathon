import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { ALLOWED_TOOLS } from '../../server/search/real/nuiteeMcp.mjs';
import { RECORDED_TOOLS } from '../helpers/fakeMcpServer.mjs';

const DIR = new URL('../fixtures/nuitee/', import.meta.url);

test('every allowed tool exists in the recorded tools list', () => {
  for (const name of ALLOWED_TOOLS) assert.ok(RECORDED_TOOLS.some((t) => t.name === name), name);
});

test('no fixture contains a key-like string; README lists every file', () => {
  const files = readdirSync(DIR);
  const readme = readFileSync(new URL('README.md', DIR), 'utf8');
  for (const f of files) {
    const text = readFileSync(new URL(f, DIR), 'utf8');
    if (f !== 'README.md') assert.doesNotMatch(text, /x-api-key\s*[:=]\s*\S|apiKey=|Bearer\s+\S/i, f);
    if (f !== 'README.md') assert.ok(readme.includes(f), `README mentions ${f}`);
  }
});

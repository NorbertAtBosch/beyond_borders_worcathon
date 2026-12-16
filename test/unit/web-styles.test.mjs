import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = new URL('../../web/', import.meta.url);
const read = (p) => readFileSync(new URL(p, WEB), 'utf8');
const cssFiles = ['styles.css', ...readdirSync(new URL('css/', WEB)).map((f) => `css/${f}`)];
const css = Object.fromEntries(cssFiles.map((f) => [f, read(f)]));

function walk(dir) {
  const out = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
const svgs = walk(fileURLToPath(new URL('assets/', WEB))).filter((p) => p.endsWith('.svg'));

test('web CSS and HTML reference no external URL, @import or @font-face', () => {
  for (const [f, text] of Object.entries(css)) {
    assert.doesNotMatch(text, /@import|@font-face/, f);
    assert.doesNotMatch(text, /https?:\/\//, f);
  }
  const html = read('index.html');
  assert.doesNotMatch(html, /https?:\/\//);
});

/** Selectors of every rule, with the stack of at-rule preludes enclosing it. */
function rules(text) {
  const out = [];
  const stack = [];
  let buf = '';
  for (const ch of text.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') {
      stack.push(buf.trim());
      buf = '';
    } else if (ch === '}') {
      const sel = stack.pop();
      out.push({ sel, ctx: [...stack] });
      buf = '';
    } else if (ch === ';') {
      buf = '';
    } else buf += ch;
  }
  return out;
}

test('every :hover selector sits inside an @media (hover: hover) block', () => {
  for (const [f, text] of Object.entries(css)) {
    for (const r of rules(text)) {
      if (!r.sel.startsWith('@') && /:hover/.test(r.sel)) {
        assert.ok(r.ctx.some((c) => /^@media\s*\(hover:\s*hover\)/.test(c)), `${f}: ${r.sel}`);
      }
    }
  }
});

test('styles.css has a prefers-reduced-motion block that zeroes durations', () => {
  const m = css['styles.css'].match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)$/);
  assert.ok(m, 'block missing');
  assert.match(m[1], /animation-duration:\s*0\.01ms/);
  assert.match(m[1], /transition-duration:\s*0\.01ms/);
});

test('mic pulse stops under prefers-reduced-motion', () => {
  const text = css['css/chat.css'];
  const blocks = [...text.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g)];
  const m = blocks.find((b) => /\.mic-btn/.test(b[1]));
  assert.ok(m, 'block missing');
  assert.match(m[1], /\.mic-btn[^{]*\{[^}]*animation:\s*none/);
  // equal specificity: the override must come after the pulse rule to win
  assert.ok(m.index > text.indexOf('.composer.is-listening .mic-btn { color'), 'override precedes pulse rule');
});

test('brand and art SVGs exist and have no external href', () => {
  for (const n of ['brand/mark.svg', 'art/vienna.svg', 'art/lisbon.svg', 'art/barcelona.svg']) {
    const s = read(`assets/${n}`);
    assert.match(s, /<svg/);
    assert.doesNotMatch(s.replace('http://www.w3.org/2000/svg', ''), /https?:\/\/|href=/);
  }
  assert.ok(svgs.length >= 4);
});

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
function tokens(block) {
  const t = {};
  for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})\b/g)) t[m[1]] = m[2];
  return t;
}
test('token text pairs meet 4.5:1 in light and dark', () => {
  const s = css['styles.css'];
  const light = tokens(s.match(/:root\s*\{([\s\S]*?)\n\}/)[1]);
  const dark = { ...light, ...tokens(s.match(/\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)[1]) };
  const pairs = [
    ['ink', 'bg'], ['ink', 'surface'], ['ink', 'surface-2'], ['ink', 'surface-3'],
    ['ink-muted', 'bg'], ['ink-muted', 'surface'], ['ink-muted', 'surface-2'],
    ['on-accent', 'accent'], ['accent-ink', 'surface'],
    ['ink-inverse', 'twilight'],
    ['danger', 'danger-soft'], ['sim', 'sim-soft'], ['ok', 'ok-soft'],
  ];
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    for (const [fg, bg] of pairs) {
      const r = ratio(t[fg], t[bg]);
      assert.ok(r >= 4.5, `${name} ${fg} on ${bg} = ${r.toFixed(2)}`);
    }
  }
});

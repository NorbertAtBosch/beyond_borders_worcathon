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
    ['on-accent', 'accent-2'],
    ...['hero-1', 'hero-2', 'hero-3'].flatMap((h) => [['ink', h], ['ink-muted', h]]),
    ...['appbar-1', 'appbar-2'].flatMap((a) => [['ink-inverse', a], ['twilight-ink', a]]),
    ['twilight-ink', 'twilight'],
    ['ok', 'surface'], ['danger', 'surface'], ['sim', 'surface'], ['ink-muted', 'surface'],
    ['ink', 'accent-soft'], ['ink', 'danger-soft'], ['ink', 'sim-soft'],
    ['danger', 'surface-2'],
  ];
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    for (const [fg, bg] of pairs) {
      const r = ratio(t[fg], t[bg]);
      assert.ok(r >= 4.5, `${name} ${fg} on ${bg} = ${r.toFixed(2)}`);
    }
  }
});

function rgbaToken(block, name) {
  const m = block.match(new RegExp('--' + name + ':\\s*rgba\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)\\s*\\)'));
  assert.ok(m, '--' + name + ' missing');
  return { rgb: [m[1], m[2], m[3]].map(Number), a: Number(m[4]) };
}
function composite(fg, bg, a) {
  const ch = (i) => Math.round(fg[i] * a + parseInt(bg.slice(1 + 2 * i, 3 + 2 * i), 16) * (1 - a));
  return '#' + [0, 1, 2].map((i) => ch(i).toString(16).padStart(2, '0')).join('');
}
test('glass surfaces keep 4.5:1 text over the worst backdrop', () => {
  const s = css['styles.css'];
  const lightBlock = s.match(/:root\s*\{([\s\S]*?)\n\}/)[1];
  const darkBlock = s.match(/\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)[1];
  const light = tokens(lightBlock);
  const dark = { ...light, ...tokens(darkBlock) };
  for (const [name, block, t, backdrop] of [['light', lightBlock, light, '#000000'], ['dark', darkBlock, dark, '#FFFFFF']]) {
    const glass = rgbaToken(block, 'glass-bg');
    const bar = rgbaToken(block, 'glass-appbar');
    assert.ok(glass.a >= 0.8 && bar.a >= 0.8, name + ' glass alpha too low');
    const g = composite(glass.rgb, backdrop, glass.a);
    const b = composite(bar.rgb, backdrop, bar.a);
    for (const fg of ['ink', 'ink-muted', 'accent-ink']) {
      assert.ok(ratio(t[fg], g) >= 4.5, name + ' ' + fg + ' on glass-bg = ' + ratio(t[fg], g).toFixed(2));
    }
    for (const fg of ['ink-inverse', 'twilight-ink']) {
      assert.ok(ratio(t[fg], b) >= 4.5, name + ' ' + fg + ' on glass-appbar = ' + ratio(t[fg], b).toFixed(2));
    }
  }
});

/** Rules with their own declarations (nested blocks excluded) and enclosing at-rule preludes. */
function rulesWithBody(text) {
  const out = [];
  const stack = [];
  for (const ch of text.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') {
      stack.push({ sel: '', body: '' });
      stack[stack.length - 1].sel = pending.trim();
      pending = '';
    } else if (ch === '}') {
      const r = stack.pop();
      r.body += pending;
      pending = '';
      out.push({ sel: r.sel, body: r.body, ctx: stack.map((s) => s.sel) });
    } else {
      pending += ch;
      if (ch === ';' && stack.length) {
        stack[stack.length - 1].body += pending;
        pending = '';
      }
    }
  }
  return out;
}
let pending = '';
const parsed = (text) => {
  pending = '';
  return rulesWithBody(text);
};
const REDUCE = /^@media\s*\(prefers-reduced-motion:\s*reduce\)/;
const splitSel = (sel) => sel.split(',').map((s) => s.trim().replace(/\s+/g, ' '));

test('glass rules have a webkit prefix and styles.css has an opaque fallback', () => {
  for (const [f, text] of Object.entries(css)) {
    for (const r of parsed(text)) {
      if (/(^|[;\s])backdrop-filter\s*:/.test(r.body)) {
        assert.match(r.body, /-webkit-backdrop-filter\s*:/, `${f}: ${r.sel}`);
      }
    }
  }
  const fb = parsed(css['styles.css']).find((r) => /^@supports not/.test(r.sel) && /backdrop-filter/.test(r.sel));
  assert.ok(fb, '@supports not (backdrop-filter) missing');
  const inner = css['styles.css'].slice(css['styles.css'].indexOf(fb.sel));
  assert.match(inner.slice(0, inner.indexOf('\n}') + 2), /--glass-bg\s*:/);
});

test('infinite animations are switched off under prefers-reduced-motion', () => {
  for (const [f, text] of Object.entries(css)) {
    const all = parsed(text);
    const reduced = all.filter((r) => r.ctx.some((c) => REDUCE.test(c)) && /animation\s*:\s*none/.test(r.body));
    const off = new Set(reduced.flatMap((r) => splitSel(r.sel)));
    for (const r of all) {
      if (r.sel.startsWith('@') || r.ctx.some((c) => REDUCE.test(c))) continue;
      if (/animation(-iteration-count)?\s*:[^;]*infinite/.test(r.body)) {
        for (const s of splitSel(r.sel)) assert.ok(off.has(s), `${f}: ${s} lacks reduced-motion animation: none`);
      }
    }
  }
});

test('every keyframes used is defined', () => {
  const defined = new Set();
  for (const text of Object.values(css)) for (const m of text.matchAll(/@keyframes\s+([\w-]+)/g)) defined.add(m[1]);
  const skip = new Set(['none', 'infinite', 'alternate', 'alternate-reverse', 'reverse', 'normal', 'forwards', 'backwards', 'both', 'running', 'paused', 'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'initial', 'inherit', 'unset']);
  for (const [f, text] of Object.entries(css)) {
    for (const r of parsed(text)) {
      for (const m of r.body.matchAll(/(?:^|[;\s])animation(-name)?\s*:\s*([^;]+)/g)) {
        for (const tok of m[2].split(/[\s,]+/)) {
          if (!/^[a-zA-Z_-][\w-]*$/.test(tok) || skip.has(tok) || tok.startsWith('var')) continue;
          if (/^(step-|cubic-)/.test(tok)) continue;
          assert.ok(defined.has(tok), `${f}: keyframes ${tok} undefined`);
        }
      }
    }
  }
});

test('new elements from other plans are styled', () => {
  const sels = new Set(Object.values(css).flatMap((t) => parsed(t).flatMap((r) => splitSel(r.sel))));
  const has = (c) => [...sels].some((s) => s.includes(c));
  for (const c of ['.mic-btn', '.composer.is-listening', '.voice-notice', '.notif-bell', '.notif-badge', '.notif-panel', '.notif-item', '.notif-facts', '.notif-ai', '.dest-photo', '.dest-photo__img', '.photo-credit', '.notice--warn', '.notice--sample', '.tag--sample']) {
    assert.ok(has(c), `${c} has no rule`);
  }
});

test('primary actions and app bar use the gradient tokens', () => {
  const s = css['styles.css'];
  const root = s.match(/:root\s*\{([\s\S]*?)\n\}/)[1];
  for (const t of ['--grad-accent', '--grad-hero', '--grad-appbar']) assert.match(root, new RegExp(t + '\\s*:'), t);
  const all = Object.values(css).flatMap((t) => parsed(t));
  const prim = all.filter((r) => splitSel(r.sel).includes('.btn--primary'));
  assert.ok(prim.some((r) => /var\(--grad-accent\)/.test(r.body)), '.btn--primary lacks --grad-accent');
  const bar = all.filter((r) => splitSel(r.sel).some((x) => x === '.appbar' || x.startsWith('.appbar::')));
  assert.ok(bar.length && bar.some((r) => /var\(--grad-appbar\)/.test(r.body)), '.appbar lacks --grad-appbar');
});

test('stepper styles: hidden panels, current step and reduced motion', () => {
  const all = Object.values(css).join('\n');
  const rs = Object.values(css).flatMap((t) => rules(t));
  const body = (t, sel) => {
    const i = t.indexOf(`${sel} {`);
    return i < 0 ? '' : t.slice(i, t.indexOf('}', i));
  };
  assert.match(body(css['css/chat.css'], '.step-panel[hidden]'), /display:\s*none/);
  assert.ok(rs.some((r) => /\[aria-current="step"\]/.test(r.sel)), 'current step rule');
  const rm = rs.filter((r) => r.ctx.some((c) => /prefers-reduced-motion:\s*reduce/.test(c)));
  assert.ok(rm.some((r) => /\.stepper-item::before/.test(r.sel)), 'connector transition off under reduced motion');
  assert.doesNotMatch(all, /\.tabs?(?![\w-])/, 'old tab selectors removed');
});

import { el, svg } from '../dom.js';
import { icon } from './icons.js';

export const VOICE_KEY = 'bb.voice.v1';

const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i;

export function getSpeechRecognition(win) {
  try {
    const ctor = win && (win.SpeechRecognition || win.webkitSpeechRecognition);
    return typeof ctor === 'function' ? ctor : null;
  } catch {
    return null;
  }
}

export function speechLang(nav) {
  const lang = nav && nav.language;
  return typeof lang === 'string' && LANG_RE.test(lang) ? lang : 'en-US';
}

export function readTranscript(event) {
  const finals = [];
  const interims = [];
  const results = (event && event.results) || [];
  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    const text = (item && item[0] && item[0].transcript) || '';
    (item && item.isFinal ? finals : interims).push(text);
  }
  return { finalText: finals.join('').trim(), interimText: interims.join('').trim() };
}

export function composeValue(base, spoken) {
  if (!spoken) return base;
  if (!base) return spoken;
  return `${base.trimEnd()} ${spoken}`;
}

export function voiceErrorMessage(code) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return "Microphone access is blocked. Allow it in the browser's site settings to use voice input.";
    case 'no-speech':
      return 'No speech was heard. Try again.';
    case 'audio-capture':
      return 'No microphone was found.';
    case 'network':
      return "The browser's speech service could not be reached. You can type instead.";
    case 'language-not-supported':
      return 'Voice input is not available for your browser language.';
    case 'aborted':
      return '';
    default:
      return 'Voice input stopped unexpectedly. You can type instead.';
  }
}

export function isBlockingError(code) {
  return code === 'not-allowed' || code === 'service-not-allowed';
}

export function readVoicePrefs(storage) {
  const prefs = { autoSend: false, noticeAccepted: false };
  try {
    const data = JSON.parse(storage.getItem(VOICE_KEY));
    if (data && typeof data === 'object') {
      if (typeof data.autoSend === 'boolean') prefs.autoSend = data.autoSend;
      if (typeof data.noticeAccepted === 'boolean') prefs.noticeAccepted = data.noticeAccepted;
    }
  } catch {
    // defaults
  }
  return prefs;
}

export function writeVoicePrefs(storage, prefs) {
  try {
    storage.setItem(VOICE_KEY, JSON.stringify({
      v: 1,
      autoSend: prefs.autoSend === true,
      noticeAccepted: prefs.noticeAccepted === true,
    }));
    return true;
  } catch {
    return false;
  }
}

const BLOCKED_TITLE = voiceErrorMessage('not-allowed');
const IDLE_TITLE = 'Speak instead of typing (click again or press Escape to stop)';
const NOTICE_TEXT = "Your browser turns speech into text. In Chrome and Edge the recorded audio is sent to the browser maker's speech service (for Chrome, Google) and does not stay on this computer. Beyond Borders itself records nothing. Typing stays fully local.";

let instance = null;
let noticeCount = 0;

export function getVoice({ win = window, storage } = {}) {
  if (instance) return instance;
  const Recognition = getSpeechRecognition(win);
  if (!Recognition) {
    instance = { supported: false, listening: false, attach: () => null, autoSendToggle: () => null, abort() {} };
    return instance;
  }
  const store = storage || win.localStorage;
  const prefs = readVoicePrefs(store);
  const mics = new Set();
  let blocked = false;
  let session = null;
  let statusEl = null;

  function ensureStatus() {
    if (statusEl && statusEl.isConnected) return statusEl;
    statusEl = el('div', {
      className: 'visually-hidden',
      id: 'voice-status',
      testid: 'voice-status',
      attrs: { role: 'status', 'aria-live': 'polite' },
    });
    document.body.append(statusEl);
    return statusEl;
  }

  function announce(text) {
    const node = ensureStatus();
    node.textContent = '';
    if (!text) return;
    const raf = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : (fn) => setTimeout(fn, 16);
    raf(() => { node.textContent = text; });
  }

  function paintBlocked(m) {
    if (blocked) {
      m.button.setAttribute('aria-disabled', 'true');
      m.button.title = BLOCKED_TITLE;
    }
  }

  function setBlocked() {
    blocked = true;
    for (const m of mics) {
      if (m.button.isConnected) paintBlocked(m);
      else mics.delete(m);
    }
  }

  function finish(s, { notify }) {
    if (!s || s.done) return;
    s.done = true;
    const { m, rec, input } = s;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    const spoken = notify ? s.finalText || s.interimText : s.finalText;
    input.value = composeValue(s.base, spoken);
    input.readOnly = s.wasReadOnly;
    input.placeholder = s.placeholder;
    m.button.setAttribute('aria-pressed', 'false');
    m.form.classList.remove('is-listening');
    if (notify && !s.errored) announce('Stopped listening.');
    if (session === s) session = null;
    if (notify && prefs.autoSend && !s.cancelled && spoken.trim() && m.onFinal) m.onFinal(spoken);
  }

  function fail(s, code) {
    const text = voiceErrorMessage(code);
    if (text) {
      s.errored = true;
      s.m.message.textContent = text;
      announce(text);
    }
    if (isBlockingError(code)) setBlocked();
  }

  function begin(m) {
    const { input, form, button } = m;
    const rec = new Recognition();
    rec.lang = speechLang(win.navigator || navigator);
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    const s = {
      m, rec, input, base: input.value, finalText: '', interimText: '', cancelled: false,
      errored: false, done: false, wasReadOnly: input.readOnly, placeholder: input.placeholder,
    };
    m.message.textContent = '';
    rec.onresult = (ev) => {
      const { finalText, interimText } = readTranscript(ev);
      s.finalText = finalText;
      s.interimText = interimText;
      input.value = composeValue(s.base, [finalText, interimText].filter(Boolean).join(' '));
      if (!input.isConnected) abort();
    };
    rec.onerror = (ev) => fail(s, ev && ev.error);
    rec.onend = () => finish(s, { notify: true });
    session = s;
    try {
      rec.start();
    } catch (err) {
      session = null;
      s.done = true;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      fail(s, err && err.name === 'NotAllowedError' ? 'not-allowed' : 'unknown');
      return;
    }
    button.setAttribute('aria-pressed', 'true');
    form.classList.add('is-listening');
    input.readOnly = true;
    input.placeholder = 'Listening…';
    announce('Listening. Speak your trip; press Escape to stop.');
  }

  function abort() {
    const s = session;
    if (!s) return;
    s.cancelled = true;
    s.interimText = '';
    finish(s, { notify: false });
    try { s.rec.abort(); } catch { /* already ended */ }
  }

  function closeNotice(m, focusMic) {
    const notice = m.form.nextElementSibling;
    if (notice && notice.dataset.testid === 'voice-notice') notice.remove();
    if (focusMic) m.button.focus();
  }

  function showNotice(m) {
    const next = m.form.nextElementSibling;
    if (next && next.dataset.testid === 'voice-notice') return;
    noticeCount += 1;
    const headingId = `voice-notice-heading-${noticeCount}`;
    const accept = el('button', { type: 'button', className: 'btn btn--primary', testid: 'voice-notice-accept' }, 'Use voice input');
    const dismiss = el('button', { type: 'button', className: 'btn btn--ghost', testid: 'voice-notice-dismiss' }, 'Not now');
    const notice = el(
      'div',
      { className: 'voice-notice panel', testid: 'voice-notice', attrs: { role: 'group', 'aria-labelledby': headingId } },
      el('h3', { id: headingId }, 'Voice input uses an online speech service'),
      el('p', {}, NOTICE_TEXT),
      el('div', { className: 'error-actions' }, accept, dismiss),
    );
    accept.addEventListener('click', () => {
      prefs.noticeAccepted = true;
      writeVoicePrefs(store, prefs);
      closeNotice(m, false);
      if (blocked) {
        announce(BLOCKED_TITLE);
        m.button.focus();
        return;
      }
      m.input.focus();
      begin(m);
    });
    dismiss.addEventListener('click', () => closeNotice(m, true));
    notice.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      closeNotice(m, true);
    });
    m.form.after(notice);
    accept.focus();
  }

  function onClick(m) {
    if (blocked) {
      announce(BLOCKED_TITLE);
      return;
    }
    if (session && session.m === m) {
      session.rec.stop();
      return;
    }
    if (session) abort();
    if (!prefs.noticeAccepted) {
      showNotice(m);
      return;
    }
    begin(m);
  }

  function attach({ input, form, label = 'Voice input', onFinal } = {}) {
    ensureStatus();
    const button = el(
      'button',
      {
        type: 'button',
        className: 'btn btn--ghost mic-btn',
        testid: 'mic-button',
        title: IDLE_TITLE,
        attrs: { 'aria-label': label, 'aria-pressed': 'false' },
      },
      svg(icon('mic')),
      el('span', { className: 'visually-hidden' }, label),
    );
    const message = el('p', { className: 'voice-message fine', testid: 'voice-message' });
    button.voiceMessage = message;
    const m = { input, form, button, message, onFinal };
    for (const old of mics) if (!old.button.isConnected) mics.delete(old);
    mics.add(m);
    paintBlocked(m);
    button.addEventListener('click', () => onClick(m));
    const onKey = (ev) => {
      if (ev.key !== 'Escape' || !session || session.m !== m) return;
      session.cancelled = true;
      session.rec.stop();
      ev.preventDefault();
      ev.stopPropagation();
    };
    input.addEventListener('keydown', onKey);
    button.addEventListener('keydown', onKey);
    return button;
  }

  function autoSendToggle() {
    const box = el('input', { type: 'checkbox', testid: 'voice-autosend', checked: prefs.autoSend });
    box.addEventListener('change', () => {
      prefs.autoSend = box.checked;
      writeVoicePrefs(store, prefs);
    });
    return el('label', { className: 'voice-autosend fine' }, box, ' Send when I stop speaking');
  }

  win.addEventListener('hashchange', () => abort());
  try {
    const q = win.navigator && win.navigator.permissions && win.navigator.permissions.query({ name: 'microphone' });
    if (q && typeof q.then === 'function') {
      q.then((status) => { if (status && status.state === 'denied') setBlocked(); }, () => {});
    }
  } catch {
    // best effort
  }

  instance = {
    supported: true,
    get listening() { return session !== null; },
    attach,
    autoSendToggle,
    abort,
  };
  return instance;
}

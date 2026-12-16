import { agentTurn, search, geocode } from './api.js';
import { createMap } from './components/map.js';
import { renderQuestionForm } from './components/questionForm.js';
import { mountBasket } from './booking.js';
import { saveTrip } from './store/trips.js';

const KEY = 'bb.chat.v1';

/** Restore {conversation, turn, results} saved by persist(); tolerates the old bare-array shape. */
function loadState() {
  const empty = { conversation: [], turn: null, results: null };
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (Array.isArray(v)) return { ...empty, conversation: v };
    if (!v || !Array.isArray(v.conversation)) return empty;
    return {
      conversation: v.conversation,
      turn: v.turn && (v.turn.kind === 'clarify' || v.turn.kind === 'ready') ? v.turn : null,
      results: v.results && Array.isArray(v.results.offers) ? v.results : null,
    };
  } catch {
    return empty;
  }
}

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  const { testid, ...rest } = props;
  Object.assign(e, rest);
  if (testid) e.dataset.testid = testid;
  e.append(...kids);
  return e;
}

/** @param {HTMLElement} root */
export function mountChat(root) {
  /** @type {{role:string,text:string}[]} */
  const saved = loadState();
  let conversation = saved.conversation;
  /** @type {any} */
  let turn = saved.turn; // last agent turn: clarify | ready
  let busy = false;
  let error = '';
  let retry = null;
  let results = saved.results; // {request, offers, errors}
  let map = null;

  const persist = () => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ conversation, turn, results }));
    } catch {
      // best effort
    }
  };

  async function run(action) {
    busy = true;
    error = '';
    retry = () => run(action);
    render();
    try {
      await action();
      retry = null;
    } catch (e) {
      error = e?.message || 'Something went wrong.';
    } finally {
      busy = false;
      render();
    }
  }

  async function sendConversation() {
    const t = await agentTurn(conversation);
    turn = t;
    if (t.kind === 'clarify') {
      conversation.push({ role: 'agent', text: t.questions.map((q) => q.text).join('\n') });
    } else {
      conversation.push({ role: 'agent', text: t.summary });
    }
    persist();
  }

  function sendUser(text) {
    conversation.push({ role: 'user', text });
    persist();
    return run(async () => {
      try {
        await sendConversation();
      } catch (e) {
        // keep the conversation consistent for Retry: drop nothing, resend as-is
        throw e;
      }
    });
  }

  function retryable() {
    // Retry re-sends the same conversation (the failed user message is already in it).
    return run(sendConversation);
  }

  async function doSearch() {
    const request = turn.request;
    const r = await search(request);
    results = { request, offers: r.offers || [], errors: r.errors || [] };
    persist();
  }

  function startOver() {
    conversation = [];
    turn = null;
    error = '';
    retry = null;
    results = null;
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // ignore
    }
    render();
  }

  function renderResults() {
    const { request, offers } = results;
    const wrap = el('section', { className: 'results' }, el('h2', {}, 'Results'));
    const mapEl = el('div', { className: 'map', testid: 'map' });
    const basketEl = el('div', { className: 'basket' });
    const list = el('ul', { className: 'result-list' });
    const msg = el('p', { className: 'save-message', role: 'status' });
    const basket = mountBasket(basketEl, { request });

    if (offers.length === 0) list.append(el('li', {}, 'No results found.'));
    for (const o of offers) {
      const li = el('li', { className: 'result-item', testid: 'result-item' });
      li.dataset.offerId = o.id;
      li.append(el('strong', {}, o.title), ` – ${Number(o.price.amount).toFixed(2)} ${o.price.currency} `);
      const attr = o.details?.attribution;
      if (attr) {
        if (o.url) li.append(el('a', { href: o.url, target: '_blank', rel: 'noopener noreferrer' }, attr));
        else li.append(el('span', {}, attr));
      }
      li.append(' ');
      const add = el('button', { type: 'button', testid: 'add-to-trip' }, 'Add to trip');
      add.addEventListener('click', (ev) => {
        ev.stopPropagation();
        basket.add(o);
      });
      li.append(add);
      li.addEventListener('click', () => map?.highlight(o.id));
      list.append(li);
    }

    const save = el('button', { type: 'button', testid: 'save-draft' }, 'Save as draft');
    save.addEventListener('click', () => {
      try {
        const items = basket.items();
        saveTrip({
          status: 'draft',
          title: `${request.destination} ${request.startDate}`,
          request,
          offers: items.length ? items : offers,
        });
        msg.textContent = 'Saved as draft.';
      } catch (e) {
        msg.textContent = e?.message || 'Could not save the trip.';
      }
    });

    wrap.append(mapEl, list, save, msg, basketEl);

    queueMicrotask(async () => {
      map = createMap(mapEl);
      try {
        const g = await geocode(request.destination);
        await map.showDestination({ name: request.destination, lat: g.lat, lon: g.lon });
      } catch {
        // destination pin is optional; offers can still be placed
      }
      map.showOffers(offers);
    });
    return wrap;
  }

  function render() {
    map?.destroy();
    map = null;
    root.textContent = '';
    const page = el('div', { className: 'chat' });
    page.append(el('h1', {}, 'Plan a trip'));

    const log = el('div', { className: 'chat-log', role: 'log' });
    for (const m of conversation) log.append(el('p', { className: `msg msg-${m.role}` }, m.text));
    page.append(log);

    if (busy) page.append(el('p', { className: 'thinking', testid: 'thinking', role: 'status' }, 'Thinking…'));
    if (error) {
      const b = el('div', { className: 'error-banner', testid: 'error-banner', role: 'alert' }, el('span', {}, error), ' ');
      const r = el('button', { type: 'button', testid: 'retry' }, 'Retry');
      r.addEventListener('click', () => (retry ? retry() : null));
      b.append(r);
      page.append(b);
    }

    if (!busy && turn?.kind === 'clarify' && !error) {
      const form = renderQuestionForm(turn.questions, (answers) => {
        turn = null;
        results = null;
        sendUser(answers.map((a) => `${a.question}: ${a.answer}`).join('\n'));
      });
      page.append(form);
    }
    if (turn?.kind === 'ready') {
      page.append(el('p', { className: 'summary', testid: 'summary' }, turn.summary));
      if (!results) {
        const b = el('button', { type: 'button', testid: 'search-button', disabled: busy }, 'Search');
        b.addEventListener('click', () => {
          run(doSearch);
        });
        page.append(b);
      }
    }

    const form = el('form', { className: 'chat-form' });
    const input = el('input', { type: 'text', placeholder: 'Describe your trip…', testid: 'chat-input', disabled: busy });
    input.setAttribute('aria-label', 'Trip request');
    const send = el('button', { type: 'submit', testid: 'chat-send', disabled: busy }, 'Send');
    form.append(input, send);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      results = null;
      turn = null;
      sendUser(text);
    });
    const so = el('button', { type: 'button', testid: 'start-over', disabled: busy }, 'Start over');
    so.addEventListener('click', startOver);
    form.append(so);
    page.append(form);

    if (results) page.append(renderResults());
    root.append(page);
  }

  render();
}

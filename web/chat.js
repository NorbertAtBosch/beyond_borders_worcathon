import { agentTurn, search, geocode } from './api.js';
import { createMap } from './components/map.js';
import { renderQuestionForm } from './components/questionForm.js';
import { mountBasket } from './booking.js';
import { saveTrip } from './store/trips.js';
import { el, svg } from './dom.js';
import { formatMoney } from './format.js';
import { icon } from './components/icons.js';
import { destinationArt } from './components/destinationPhoto.js';
import { cityArtSrc, nextArtId, offerArtSvg } from './components/art.js';
import { flightTimes, groupByKind, offerMeta, searchPhase, shouldAutoSearch } from './components/offerView.js';
import { createStepper } from './components/stepper.js';
import { STEPS, STEP_KEYS, initialStep, missingKinds, neighbour, stepForOffer, stepOffers, stepStatus, suggestNext } from './components/stepModel.js';
import { providerNotices } from './components/providerNotice.js';
import { getVoice } from './components/voice.js';

const KEY = 'bb.chat.v1';
const EXAMPLES = [
  'A long weekend in Lisbon in March for two, starting from Berlin',
  'Three nights in Barcelona in April, just me, starting from London',
  'Vienna in January with my partner, starting from Bucharest',
];
const CITIES = [
  { name: 'Lisbon', slug: 'lisbon', prompt: 'A trip to Lisbon please, starting from Paris' },
  { name: 'Barcelona', slug: 'barcelona', prompt: 'A trip to Barcelona please, starting from Amsterdam' },
  { name: 'Vienna', slug: 'vienna', prompt: 'A trip to Vienna please, starting from Rome' },
];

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

const withIcon = (name, size, ...kids) => {
  const s = el('span', { className: 'ico-wrap' });
  s.append(svg(icon(name, { size })));
  return [s, ...kids];
};
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function localStore() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** @param {HTMLElement} root */
export function mountChat(root) {
  const voice = getVoice({ storage: localStore() });
  /** @type {{role:string,text:string}[]} */
  const saved = loadState();
  let conversation = saved.conversation;
  /** @type {any} */
  let turn = saved.turn; // last agent turn: clarify | ready
  let busy = false;
  /** @type {'agent'|'search'} display only */
  let busyKind = 'agent';
  let error = '';
  let retry = null;
  let results = saved.results; // {request, offers, errors}
  let map = null;
  /** @type {'list'|'map'} */
  let viewMode = 'list';
  /** Current stepper step; null until results render (not persisted). */
  let currentStep = null;
  /** The ready turn a search was started for (not persisted). */
  let searchStartedFor = null;

  const persist = () => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ conversation, turn, results }));
    } catch {
      // best effort
    }
  };

  async function run(action, kind = 'agent') {
    busy = true;
    busyKind = kind;
    error = '';
    retry = () => run(action, kind);
    render();
    try {
      await action();
      retry = null;
    } catch (e) {
      error = e?.message || 'Something went wrong.';
    } finally {
      busy = false;
      if (!startSearchIfReady()) render();
    }
  }

  function startSearchIfReady() {
    if (!shouldAutoSearch({ turn, results, busy, error, startedFor: searchStartedFor })) return false;
    searchStartedFor = turn;
    run(doSearch, 'search');
    return true;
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
    return run(sendConversation);
  }

  async function doSearch() {
    const request = turn.request;
    const r = await search(request);
    results = { request, offers: r.offers || [], errors: r.errors || [], fallback: r.fallback ?? null };
    currentStep = null;
    persist();
  }

  function startOver() {
    conversation = [];
    turn = null;
    error = '';
    retry = null;
    results = null;
    currentStep = null;
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // ignore
    }
    render();
  }

  /** The one chat form: used as the hero composer and as the chat column composer. */
  function chatForm({ hero }) {
    const input = el('input', { type: 'text', placeholder: 'Describe your trip…', testid: 'chat-input', disabled: busy, attrs: { 'aria-label': 'Trip request' } });
    const send = el('button', { type: 'submit', className: hero ? 'btn btn--primary btn--lg' : 'btn btn--primary icon-send', testid: 'chat-send', disabled: busy });
    if (hero) send.append('Plan trip');
    else send.append(svg(icon('send')), el('span', { className: 'visually-hidden' }, 'Send'));
    if (!hero) send.setAttribute('aria-label', 'Send');
    const form = el('form', { className: 'composer chat-form' }, input, send);
    const mic = voice.attach({ input, form, onFinal: () => form.requestSubmit() });
    let extras = [];
    if (mic) {
      mic.disabled = busy;
      form.textContent = '';
      form.append(input, mic, send);
      extras = [voice.autoSendToggle(), mic.voiceMessage].filter(Boolean);
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      results = null;
      turn = null;
      sendUser(text);
    });
    return { form, input, extras };
  }

  function startOverButton() {
    const so = el('button', { type: 'button', className: 'btn btn--ghost', testid: 'start-over', disabled: busy }, 'Start over');
    so.addEventListener('click', startOver);
    return so;
  }

  function renderHero() {
    const { form, input, extras } = chatForm({ hero: true });
    const fill = (text) => {
      voice.abort();
      input.value = text;
      input.focus();
    };
    const examples = el('div', { className: 'chip-row' });
    for (const text of EXAMPLES) {
      const b = el('button', { type: 'button', className: 'chip' }, text);
      b.addEventListener('click', () => fill(text));
      examples.append(b);
    }
    const tiles = el('div', { className: 'tile-grid' });
    for (const c of CITIES) {
      const img = el('img', { src: `assets/art/${c.slug}.svg`, width: 800, height: 400, alt: `${c.name} skyline at dusk` });
      const t = el('button', { type: 'button', className: 'card card--lift city-tile' },
        img, el('span', { className: 'display' }, c.name), el('span', { className: 'meta' }, 'Flights, stays and things to do'));
      t.addEventListener('click', () => fill(c.prompt));
      tiles.append(t);
    }
    return el('div', { className: 'hero-wrap' },
      el('section', { className: 'firstrun' },
        el('h1', { className: 'h-hero' }, "Describe a trip. We'll find the flights, the stay and things to do."),
        el('p', { className: 'meta' }, 'Tell the agent where and when. It fills in the rest itself, then searches.'),
        form,
        ...(extras.length ? [el('div', { className: 'voice-row' }, ...extras)] : []),
        examples,
      ),
      el('section', { className: 'firstrun-tiles' }, el('h2', { className: 'h-panel' }, 'Popular destinations'), tiles),
    );
  }

  function summaryCard() {
    const r = turn?.request || results?.request || {};
    const art = el('div', { className: 'summary-art' });
    art.append(destinationArt(r.destination, {
      variant: 'summary',
      fallback: () => {
        const src = cityArtSrc(r.destination);
        return src ? el('img', { src, width: 800, height: 400, alt: '' }) : svg(offerArtSvg('trip', nextArtId()));
      },
    }));

    const card = el('article', { className: 'panel trip-summary trip-summary--compact', testid: 'summary' });
    card.append(art, el('h2', { className: 'display' }, r.destination || 'Your trip'),
      el('p', { className: 'meta' }, `${r.startDate ?? '?'} – ${r.endDate ?? '?'}`),
      el('span', { className: 'tag' }, `Searched · ${results.offers.length} ${results.offers.length === 1 ? 'offer' : 'offers'}`));
    return card;
  }

  function loadingPanel() {
    const skel = el('div', { className: 'skeleton-list', attrs: { 'aria-hidden': 'true' } });
    for (let i = 0; i < 3; i += 1) {
      skel.append(el('div', { className: 'card offer skeleton-card' },
        el('div', { className: 'skeleton offer-art' }),
        el('div', { className: 'offer-body' }, el('div', { className: 'skeleton skeleton--title' }), el('div', { className: 'skeleton skeleton--line' }))));
    }
    const r = turn?.request || {};
    return el('div', { className: 'state-loading panel' },
      el('p', { className: 'thinking h-panel', testid: 'thinking', attrs: { role: 'status' } }, 'Searching for offers…'),
      el('p', { className: 'meta' }, `${r.destination ?? ''} · ${r.startDate ?? '?'} – ${r.endDate ?? '?'}`), skel);
  }

  function renderChatCol() {
    const col = el('aside', { className: 'chat-col', attrs: { 'aria-label': 'Trip chat' } });
    const head = el('header', { className: 'chat-head' }, el('h1', { className: 'h-panel' }, 'Plan a trip'));
    if (!error) head.append(startOverButton());
    const log = el('div', { className: 'chat-log', attrs: { role: 'log', tabindex: '0', 'aria-label': 'Conversation' } });
    for (const m of conversation) {
      log.append(el('p', { className: `msg msg-${m.role} bubble bubble--${m.role === 'user' ? 'user' : 'agent'}` }, m.text));
    }
    if (busy && busyKind === 'agent') {
      log.append(el('p', { className: 'bubble bubble--agent thinking', testid: 'thinking', attrs: { role: 'status' } }, 'Thinking…'));
    }
    if (error) {
      const alert = el('div', { className: 'error-banner', testid: 'error-banner', attrs: { role: 'alert' } },
        el('strong', { className: 'error-title' }, 'Something went wrong'), el('span', {}, error));
      const r = el('button', { type: 'button', className: 'btn btn--secondary', testid: 'retry' }, 'Retry');
      r.addEventListener('click', () => (retry ? retry() : null));
      alert.append(el('div', { className: 'error-actions' }, r, startOverButton()));
      log.append(alert);
    }
    col.append(head, log);
    if (results) col.append(summaryCard());
    const { form, extras } = chatForm({ hero: false });
    col.append(form);
    if (extras.length) col.append(el('div', { className: 'voice-row' }, ...extras));
    return col;
  }

  function renderStage() {
    const stage = el('section', { className: 'stage' });
    if (!busy && turn?.kind === 'clarify' && !error) {
      const form = renderQuestionForm(turn.questions, (answers) => {
        turn = null;
        results = null;
        sendUser(answers.map((a) => `${a.question}: ${a.answer}`).join('\n'));
      });
      stage.append(el('div', { className: 'bubble bubble--agent' }, 'A few quick questions, then I\'ll search.'), form);
    } else if (busy && busyKind === 'search') {
      stage.append(loadingPanel());
    }
    return stage;
  }

  function offerCard(o, ctx) {
    const li = el('li', { className: 'card card--lift offer result-item', testid: 'result-item' });
    li.dataset.offerId = o.id;
    li.dataset.kind = o.kind;
    const body = el('div', { className: 'offer-body' }, el('h4', { className: 'offer-title' }, o.title));
    const meta = offerMeta(o);
    if (meta) body.append(el('p', { className: 'offer-meta' }, meta));

    if (o.kind === 'flight') {
      const t = flightTimes(o);
      if (t) {
        const line = el('span', { className: 'route-line' });
        line.append(svg(icon('plane', { size: 'sm' })));
        body.append(el('div', { className: 'route num' },
          el('time', {}, t.depart), line, el('time', {}, t.arrive)));
      }
      li.append(el('div', { className: 'offer-art offer-art--flight' }, ...withIcon('plane', 'lg')));
    } else {
      const art = el('div', { className: 'offer-art' });
      art.append(svg(offerArtSvg(o.kind, nextArtId())));
      li.append(art);
    }
    const rating = o.details?.rating;
    if (o.kind === 'hotel' && rating != null) {
      const r = el('span', { className: 'rating' });
      r.append(svg(icon('star', { size: 'sm' })), String(rating));
      body.append(r);
    }
    const attr = o.details?.attribution;
    if (attr) {
      if (o.url) body.append(el('a', { className: 'attribution', href: o.url, target: '_blank', rel: 'noopener noreferrer' }, attr));
      else body.append(el('span', { className: 'attribution' }, attr));
    }
    const add = el('button', { type: 'button', className: 'btn btn--add', testid: 'add-to-trip' });
    add.append(el('span', { className: 'when-off' }, 'Add to trip'), el('span', { className: 'when-on' }, ...withIcon('check', 'sm', 'Added')));
    add.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ctx.basket().add(o);
      ctx.suggest?.(o);
    });
    body.append(el('div', { className: 'offer-foot' }, el('span', { className: 'price' }, formatMoney(o.price)), add));
    li.append(body);

    li.addEventListener('click', () => {
      ctx.select(o.id);
      map?.highlight(o.id);
    });
    const link = (id) => map?.link(id);
    li.addEventListener('pointerenter', () => link(o.id));
    li.addEventListener('focusin', () => link(o.id));
    li.addEventListener('pointerleave', () => link(null));
    li.addEventListener('focusout', () => link(null));
    return li;
  }

  function renderProviderNotices(res) {
    const { failures } = providerNotices(res);
    if (!failures.length) return null;
    const box = el('div', { className: 'provider-notices' });
    if (failures.length) {
      const ul = el('ul', {});
      for (const f of failures) ul.append(el('li', {}, f.text));
      box.append(el('div', { className: 'notice notice--warn', testid: 'provider-notice', attrs: { role: 'status' } },
        el('strong', {}, 'Some providers could not be searched'), ul));
    }
    return box;
  }

  function renderResults(page) {
    const { request, offers } = results;
    const groups = groupByKind(offers);
    const mapEl = el('div', { className: 'map', testid: 'map' });
    const basketEl = el('div', { className: 'basket-host' });
    const msg = el('p', { className: 'save-message fine', attrs: { role: 'status' } });
    let basket = null;
    const ctx = {
      basket: () => basket,
      select(id) {
        for (const li of page.querySelectorAll('.result-item')) li.classList.toggle('is-selected', li.dataset.offerId === id);
      },
    };

    const head = el('header', { className: 'results-head' },
      el('h2', { className: 'h-panel' }, `${offers.length} ${offers.length === 1 ? 'offer' : 'offers'} in ${request.destination}`),
      el('p', { className: 'meta' }, `${request.startDate ?? '?'} – ${request.endDate ?? '?'}`));

    const noticesEl = renderProviderNotices(results);

    const toggle = el('div', { className: 'view-toggle', attrs: { role: 'radiogroup', 'aria-label': 'Results view' } });
    for (const [mode, label, ico] of [['list', 'List', 'list'], ['map', 'Map', 'map']]) {
      const b = el('button', { type: 'button', className: 'chip', attrs: { role: 'radio', 'aria-checked': String(viewMode === mode) } });
      b.append(svg(icon(ico, { size: 'sm' })), label);
      b.addEventListener('click', () => {
        viewMode = mode;
        page.dataset.view = mode;
        for (const x of toggle.children) x.setAttribute('aria-checked', String(x === b));
        map?.invalidate();
      });
      toggle.append(b);
    }

   const stepLabel = (k) => STEPS.find((x) => x.key === k).label;
    let items = [];
    const stepper = createStepper({
      current: currentStep ?? initialStep(groups),
      onActivate: (key, opts) => activate(key, opts),
    });
    currentStep = currentStep ?? initialStep(groups);
    mapEl.dataset.step = currentStep;

    const scroll = el('div', { className: 'results-scroll' });
    const panels = new Map();
    const missingEl = el('div', { className: 'review-missing', testid: 'review-missing' });
    const renderMissing = () => {
      missingEl.replaceChildren();
      for (const k of missingKinds(groups, items)) {
        const noun = stepLabel(k).toLowerCase();
        const choose = el('button', { type: 'button', className: 'btn btn--ghost' }, `Choose a ${noun}`);
        choose.addEventListener('click', () => activate(k, { from: 'nav' }));
        missingEl.append(el('p', { className: 'fine' }, `No ${noun} chosen yet `, choose));
      }
    };

    if (offers.length === 0) {
      scroll.append(el('div', { className: 'panel empty-results' },
        el('p', { className: 'fine' }, 'No results'),
        el('h3', { className: 'h-panel' }, 'Nothing matched this trip'),
        el('p', { className: 'meta' }, 'Try other dates, a different budget or another city.')));
    } else {
      for (const step of STEPS) {
        const key = step.key;
        const panel = el('section', {
          id: `step-panel-${key}`, className: 'step-panel',
          attrs: { 'aria-labelledby': `step-heading-${key}` },
        }, el('h3', { className: 'h-panel', id: `step-heading-${key}`, attrs: { tabindex: '-1' } }, step.heading));
        panel.dataset.step = key;
        panel.hidden = key !== currentStep;
        if (key === 'review') {
          panel.append(missingEl, basketEl);
        } else {
          const list = stepOffers(groups, key);
          if (list.length) {
            const ul = el('ul', { className: 'result-list' });
            for (const o of list) ul.append(offerCard(o, ctx));
            panel.append(ul);
          } else {
            panel.append(el('p', { className: 'fine' }, `No ${step.label.toLowerCase()} found for this trip. Use Next to continue.`));
          }
        }
        panels.set(key, panel);
        scroll.append(panel);
      }
    }

    const save = el('button', { type: 'button', className: 'btn btn--secondary', testid: 'save-draft' }, 'Save as draft');
    save.addEventListener('click', () => {
      try {
        const chosen = basket.items();
        saveTrip({
          status: 'draft',
          title: `${request.destination} ${request.startDate}`,
          request,
          offers: chosen.length ? chosen : offers,
        });
        msg.textContent = 'Saved as draft.';
      } catch (e) {
        msg.textContent = e?.message || 'Could not save the trip.';
      }
    });

    const back = el('button', { type: 'button', className: 'btn btn--secondary', testid: 'step-back' }, 'Back');
    const next = el('button', { type: 'button', className: 'btn btn--primary', testid: 'step-next' }, 'Next');
    const status = el('p', { className: 'visually-hidden', testid: 'step-status', attrs: { role: 'status', 'aria-live': 'polite' } });
    const stepNav = el('div', { className: 'step-nav' }, back, el('div', { className: 'step-nav-extra' }, save, msg), next, status);
    back.addEventListener('click', () => activate(neighbour(currentStep, -1), { from: 'nav' }));
    next.addEventListener('click', () => activate(neighbour(currentStep, 1), { from: 'nav' }));

    function activate(key, { from } = {}) {
      if (!key) return;
      currentStep = key;
      for (const [k, panel] of panels) panel.hidden = k !== key;
      stepper.setCurrent(key, { focus: from === 'keyboard' });
      const prev = neighbour(key, -1);
      const nxt = neighbour(key, 1);
      back.disabled = !prev || offers.length === 0;
      next.hidden = !nxt;
      next.disabled = offers.length === 0;
      if (nxt) next.textContent = `Next: ${stepLabel(nxt)}`;
      next.classList.remove('is-suggested');
      scroll.scrollTop = 0;
      mapEl.dataset.step = key;
      if (from === 'nav') panels.get(key)?.querySelector('h3')?.focus();
      if (from === 'click' && window.matchMedia?.('(max-width: 1024px)').matches) {
        stepper.el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
    }

    ctx.suggest = (o) => {
      const nxt = suggestNext(o);
      if (nxt && currentStep === stepForOffer(o)) {
        next.classList.add('is-suggested');
        status.textContent = `${stepLabel(stepForOffer(o))} added. Next: ${stepLabel(nxt)}`;
      }
    };

    const onBasketChange = (list) => {
      items = list;
      syncAdded(list);
      stepper.update(Object.fromEntries(STEP_KEYS.map((k) => [k, stepStatus(k, groups, list)])));
      renderMissing();
    };
    const syncAdded = (list) => {
      const ids = new Set(list.map((o) => o.id));
      for (const li of page.querySelectorAll('.result-item')) {
        const b = li.querySelector('[data-testid="add-to-trip"]');
        if (b) b.dataset.added = String(ids.has(li.dataset.offerId));
      }
    };
    basket = mountBasket(basketEl, { request, onChange: onBasketChange });
    onBasketChange(basket.items());
    activate(currentStep, {});

    page.append(
      el('section', { className: 'results-col' }, head, ...(noticesEl ? [noticesEl] : []), toggle, stepper.el, scroll, stepNav),
      el('aside', { className: 'map-col' }, mapEl),
    );

    ctx.onSelect = (id) => {
      const offer = offers.find((x) => x.id === id);
      if (offer && stepForOffer(offer) !== currentStep) activate(stepForOffer(offer), { from: 'map' });
      ctx.select(id);
      page.querySelector(`.result-item[data-offer-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    queueMicrotask(async () => {
      map = createMap(mapEl, { onSelect: (id) => ctx.onSelect(id) });
      try {
        const g = await geocode(request.destination);
        await map.showDestination({ name: request.destination, lat: g.lat, lon: g.lon });
      } catch {
        // destination pin is optional; offers can still be placed
      }
      map.showOffers(offers);
    });
  }

  function render() {
    voice.abort();
    map?.destroy();
    map = null;
    root.textContent = '';
    const phase = searchPhase({ conversation, turn, results, busy, error });
    const page = el('div', { className: 'search-page' });
    page.dataset.phase = phase;
    page.dataset.view = viewMode;
    if (phase === 'hero') {
      page.append(renderHero());
    } else {
      page.append(renderChatCol());
      if (phase === 'plan') page.append(renderStage());
      else renderResults(page);
    }
    root.append(page);
  }

  render();
  startSearchIfReady();
}

import { el, svg } from '../dom.js';
import { icon } from './icons.js';
import { STEPS, arrowTarget } from './stepModel.js';

const DEFAULT_STATUS = Object.freeze({ count: 0, countText: '0 options', done: false, choice: '' });

/**
 * Four-step trip stepper. Renders whatever statuses it is given (`statusByKey[key] =
 * { count, countText, done, choice }`); buttons are created once so focus survives updates.
 */
export function createStepper({ current, onActivate }) {
  let currentKey = current;
  let statuses = {};
  const parts = new Map();

  const buttons = STEPS.map((step, index) => {
    const dot = el('span', { className: 'step-dot', attrs: { 'aria-hidden': 'true' } });
    const label = el('span', { className: 'step-label' }, step.label);
    const count = el('span', { className: 'step-count' });
    const choice = el('span', { className: 'step-choice', testid: 'step-choice' });
    const doneText = el('span', { className: 'visually-hidden' });
    const text = el(
      'span',
      { className: 'step-text' },
      el('span', { className: 'visually-hidden' }, `Step ${index + 1} of ${STEPS.length}: `),
      label,
      count,
      choice,
      doneText,
    );
    const button = el('button', {
      type: 'button',
      className: 'step-node',
      id: `step-${step.key}`,
      testid: `step-${step.key}`,
      attrs: { 'aria-controls': `step-panel-${step.key}` },
    }, dot, text);
    const item = el('li', { className: 'stepper-item', dataset: { step: step.key } }, button);

    button.addEventListener('click', () => onActivate(step.key, { from: 'click' }));
    button.addEventListener('keydown', (e) => {
      const to = arrowTarget(index, e.key);
      if (to === undefined) return;
      e.preventDefault();
      onActivate(STEPS[to].key, { from: 'keyboard' });
      buttons[to].focus();
    });

    parts.set(step.key, { item, button, dot, count, choice, doneText });
    return button;
  });

  const root = el(
    'nav',
    { className: 'stepper', testid: 'stepper', attrs: { 'aria-label': 'Trip steps' } },
    el('ol', { className: 'stepper-list' }, ...STEPS.map((s) => parts.get(s.key).item)),
  );

  function render() {
    STEPS.forEach((step, index) => {
      const p = parts.get(step.key);
      const status = { ...DEFAULT_STATUS, ...(statuses[step.key] || {}) };
      const isCurrent = step.key === currentKey;
      p.item.dataset.state = isCurrent ? 'current' : status.done ? 'done' : 'todo';
      p.button.tabIndex = isCurrent ? 0 : -1;
      if (isCurrent) p.button.setAttribute('aria-current', 'step');
      else p.button.removeAttribute('aria-current');

      if (status.done) p.dot.replaceChildren(svg(icon('check', { size: 'sm' })));
      else p.dot.textContent = String(index + 1);
      p.count.dataset.count = String(status.count);
      p.count.textContent = status.countText;
      p.choice.textContent = status.choice || '';
      p.choice.hidden = !status.choice;
      p.doneText.textContent = status.done ? ', done' : '';
    });
  }

  render();

  return {
    el: root,
    setCurrent(key, { focus = false } = {}) {
      currentKey = key;
      render();
      if (focus) parts.get(key)?.button.focus();
    },
    update(statusByKey) {
      statuses = statusByKey || {};
      render();
    },
  };
}

import { el, svg } from '../dom.js';
import { icon } from './icons.js';

/**
 * Render clarification questions as a form.
 * @param {{id:string,text:string,type:'choice'|'text'|'date'|'number',options?:string[]}[]} questions
 * @param {(answers: {question: string, answer: string}[]) => void} onSubmit
 * @returns {HTMLElement}
 */
export function renderQuestionForm(questions, onSubmit) {
  const form = el('form', { className: 'panel question-form', testid: 'question-form' });
  /** @type {(() => string)[]} */
  const getters = [];

  questions.forEach((q, i) => {
    const wrap = el('div', { className: 'question field' });
    const name = `q-${i}`;

    if (q.type === 'choice' && Array.isArray(q.options) && q.options.length) {
      const group = el('div', { className: 'chip-row', attrs: { role: 'radiogroup', 'aria-label': q.text } });
      wrap.append(el('span', { className: 'label' }, q.text));
      q.options.forEach((opt, j) => {
        const r = el('input', { type: 'radio', name, value: opt });
        if (j === 0) r.required = true;
        const check = el('span', { className: 'choice-check' });
        check.append(svg(icon('check', { size: 'sm' })));
        group.append(el('label', { className: 'choice chip' }, r, check, opt));
      });
      wrap.append(group);
      getters.push(() => form.querySelector(`input[name="${name}"]:checked`)?.value ?? '');
    } else {
      const input = el('input', { id: name, className: 'input', required: true });
      if (q.type === 'date') input.type = 'date';
      else if (q.type === 'number') {
        input.type = 'number';
        input.min = '0';
      } else input.type = 'text';
      wrap.append(el('label', { className: 'label', htmlFor: name }, q.text), input);
      getters.push(() => input.value.trim());
    }
    form.append(wrap);
  });

  form.append(el('button', { type: 'submit', className: 'btn btn--primary btn--lg', testid: 'send-answers' }, 'Send answers'));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    onSubmit(questions.map((q, i) => ({ question: q.text, answer: getters[i]() })));
  });
  return form;
}

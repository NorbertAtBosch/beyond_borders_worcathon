/**
 * Render clarification questions as a form.
 * @param {{id:string,text:string,type:'choice'|'text'|'date'|'number',options?:string[]}[]} questions
 * @param {(answers: {question: string, answer: string}[]) => void} onSubmit
 * @returns {HTMLElement}
 */
export function renderQuestionForm(questions, onSubmit) {
  const form = document.createElement('form');
  form.className = 'question-form';
  form.dataset.testid = 'question-form';
  /** @type {(() => string)[]} */
  const getters = [];

  questions.forEach((q, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'question';
    const name = `q-${i}`;
    const label = document.createElement('label');
    label.textContent = q.text;
    label.htmlFor = name;

    if (q.type === 'choice' && Array.isArray(q.options) && q.options.length) {
      const group = document.createElement('div');
      group.setAttribute('role', 'radiogroup');
      group.setAttribute('aria-label', q.text);
      const q0 = document.createElement('span');
      q0.textContent = q.text;
      wrap.append(q0);
      q.options.forEach((opt, j) => {
        const l = document.createElement('label');
        l.className = 'choice';
        const r = document.createElement('input');
        r.type = 'radio';
        r.name = name;
        r.value = opt;
        if (j === 0) r.required = true;
        l.append(r, ' ', opt);
        group.append(l);
      });
      wrap.append(group);
      getters.push(() => form.querySelector(`input[name="${name}"]:checked`)?.value ?? '');
    } else {
      const input = document.createElement('input');
      input.id = name;
      input.required = true;
      if (q.type === 'date') input.type = 'date';
      else if (q.type === 'number') {
        input.type = 'number';
        input.min = '0';
      } else input.type = 'text';
      wrap.append(label, input);
      getters.push(() => input.value.trim());
    }
    form.append(wrap);
  });

  const btn = document.createElement('button');
  btn.type = 'submit';
  btn.textContent = 'Send answers';
  btn.dataset.testid = 'send-answers';
  form.append(btn);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    onSubmit(questions.map((q, i) => ({ question: q.text, answer: getters[i]() })));
  });
  return form;
}

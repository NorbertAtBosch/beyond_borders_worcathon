/** Hand-written validators for agent output and trip requests. */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const QUESTION_TYPES = ['choice', 'text', 'date', 'number'];

/**
 * @typedef {{adults:number, children:number}} Travellers
 * @typedef {{destination:string, origin?:string, startDate:string, endDate:string,
 *   travellers:Travellers, budget?:{amount:number,currency:string}, interests:string[]}} TripRequest
 * @typedef {{id:string,text:string,type:'choice'|'text'|'date'|'number',options?:string[],field:string}} Question
 * @typedef {{kind:'clarify',questions:Question[]}|{kind:'ready',request:TripRequest,summary:string}} AgentTurn
 */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

function isRealDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Validate a TripRequest.
 * @param {unknown} r
 * @returns {{ok:true}|{ok:false,errors:string[]}} errors name the offending field
 */
export function validateTripRequest(r) {
  const errors = [];
  if (!isObj(r)) return { ok: false, errors: ['request: must be an object'] };
  if (!isStr(r.destination)) errors.push('destination: must be a non-empty string');
  if (r.origin !== undefined && !isStr(r.origin)) errors.push('origin: must be a non-empty string when present');
  const startOk = isRealDate(r.startDate);
  const endOk = isRealDate(r.endDate);
  if (!startOk) errors.push('startDate: must be a date in YYYY-MM-DD format');
  if (!endOk) errors.push('endDate: must be a date in YYYY-MM-DD format');
  if (startOk && endOk && r.endDate < r.startDate) errors.push('endDate: must not be before startDate');
  const t = r.travellers;
  if (!isObj(t)) {
    errors.push('travellers: must be an object with adults and children');
  } else {
    if (!Number.isInteger(t.adults) || t.adults < 1) errors.push('travellers.adults: must be an integer of at least 1');
    if (!Number.isInteger(t.children) || t.children < 0) errors.push('travellers.children: must be an integer of at least 0');
  }
  if (r.budget !== undefined) {
    if (!isObj(r.budget) || typeof r.budget.amount !== 'number' || !(r.budget.amount >= 0) || !isStr(r.budget.currency)) {
      errors.push('budget: must be {amount:number>=0, currency:string}');
    }
  }
  if (!Array.isArray(r.interests) || !r.interests.every((i) => typeof i === 'string')) {
    errors.push('interests: must be an array of strings');
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}

/**
 * Validate an AgentTurn.
 * @param {unknown} turn
 * @returns {{ok:true,value:AgentTurn}|{ok:false,errors:string[]}}
 */
export function validateAgentTurn(turn) {
  if (!isObj(turn)) return { ok: false, errors: ['turn: must be an object'] };
  if (turn.kind === 'clarify') {
    const errors = [];
    if (!Array.isArray(turn.questions) || turn.questions.length === 0) {
      return { ok: false, errors: ['questions: must be a non-empty array'] };
    }
    turn.questions.forEach((q, i) => {
      const p = `questions[${i}]`;
      if (!isObj(q)) return errors.push(`${p}: must be an object`);
      if (!isStr(q.id)) errors.push(`${p}.id: must be a non-empty string`);
      if (!isStr(q.text)) errors.push(`${p}.text: must be a non-empty string`);
      if (!isStr(q.field)) errors.push(`${p}.field: must be a non-empty string`);
      if (!QUESTION_TYPES.includes(q.type)) errors.push(`${p}.type: must be one of ${QUESTION_TYPES.join(', ')}`);
      if (q.options !== undefined && (!Array.isArray(q.options) || !q.options.every((o) => typeof o === 'string'))) {
        errors.push(`${p}.options: must be an array of strings`);
      }
    });
    return errors.length ? { ok: false, errors } : { ok: true, value: /** @type {AgentTurn} */ (turn) };
  }
  if (turn.kind === 'ready') {
    const errors = [];
    const r = validateTripRequest(turn.request);
    if (!r.ok) errors.push(...r.errors.map((e) => (e.startsWith('request:') ? e : `request.${e}`)));
    if (!isStr(turn.summary)) errors.push('summary: must be a non-empty string');
    return errors.length ? { ok: false, errors } : { ok: true, value: /** @type {AgentTurn} */ (turn) };
  }
  return { ok: false, errors: ['kind: must be "clarify" or "ready"'] };
}

/**
 * Validate a destination-facts request body. Unknown keys are ignored.
 * @param {unknown} body
 * @returns {{ok:true,value:{destination:string,startDate:string|null}}|{ok:false,errors:string[]}}
 */
export function validateFactsRequest(body) {
  if (!isObj(body)) return { ok: false, errors: ['request: must be an object'] };
  const errors = [];
  const destination = typeof body.destination === 'string' ? body.destination.trim() : '';
  if (destination === '' || destination.length > 100) errors.push('destination: must be 1-100 characters');
  let startDate = null;
  if (body.startDate !== undefined && body.startDate !== null) {
    if (isRealDate(body.startDate)) startDate = body.startDate;
    else errors.push('startDate: must be a real date YYYY-MM-DD');
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: { destination, startDate } };
}

/**
 * Validate the model's destination-facts reply.
 * @param {unknown} v
 * @returns {{ok:true,value:{facts:string[]}}|{ok:false,errors:string[]}}
 */
export function validateDestinationFacts(v) {
  if (!isObj(v)) return { ok: false, errors: ['facts: reply must be an object'] };
  if (!Array.isArray(v.facts) || v.facts.length < 3 || v.facts.length > 5) {
    return { ok: false, errors: ['facts: must be an array of 3-5 items'] };
  }
  const errors = [];
  const facts = [];
  const seen = new Set();
  v.facts.forEach((item, i) => {
    const t = typeof item === 'string' ? item.trim() : '';
    if (t.length < 10 || t.length > 220) return errors.push(`facts[${i}]: must be 10-220 characters`);
    if (/[\r\n]/.test(t)) return errors.push(`facts[${i}]: must be a single line`);
    if (/https?:\/\/|</i.test(t)) return errors.push(`facts[${i}]: must not contain links or markup`);
    const key = t.toLowerCase();
    if (seen.has(key)) return errors.push(`facts[${i}]: duplicates an earlier fact`);
    seen.add(key);
    facts.push(t);
  });
  return errors.length ? { ok: false, errors } : { ok: true, value: { facts } };
}

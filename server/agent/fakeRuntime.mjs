import { AgentError } from './runtime.mjs';

const DEFAULT_TURNS = [
  {
    kind: 'clarify',
    questions: [
      { id: 'dates', text: 'When do you want to travel?', type: 'date', field: 'startDate' },
      { id: 'travellers', text: 'How many adults and children are travelling?', type: 'number', field: 'travellers' },
    ],
  },
  {
    kind: 'ready',
    request: {
      destination: 'Lisbon',
      origin: 'Berlin',
      startDate: '2027-03-10',
      endDate: '2027-03-14',
      travellers: { adults: 2, children: 0 },
      budget: { amount: 1500, currency: 'EUR' },
      interests: ['food', 'history'],
    },
    summary: 'Four days in Lisbon for two adults in March.',
  },
];

/** Deterministic destination facts used by the fake runtime. */
export const FAKE_FACTS = (d) => [
  `${d} has been inhabited for well over two thousand years.`,
  `${d} was an important trading port for many centuries.`,
  `A major event in the 18th century reshaped much of ${d}'s old town.`,
];

/**
 * Deterministic runtime for tests and E2E. The default script is stateless: the turn
 * is derived from the conversation (clarify until an agent message exists, then ready).
 * `__force_error__` always fails; `__force_error_once__` fails the first time a given
 * conversation is seen, so Retry succeeds.
 * @param {import('./schema.mjs').AgentTurn[]|((conv:{role:string,text:string}[])=>import('./schema.mjs').AgentTurn)} [script]
 */
export function createFakeRuntime(script, { facts } = {}) {
  let i = 0;
  const failedOnce = new Set();
  return {
    async facts(input) {
      const d = String(input?.destination ?? '');
      if (d.includes('__slow__')) await new Promise((r) => setTimeout(r, 1500));
      if (d.includes('__force_error__')) throw new AgentError('agent_failed', 'forced error');
      if (typeof facts === 'function') return facts(input);
      return { facts: FAKE_FACTS(d) };
    },
    async turn(conversation) {
      const last = [...conversation].reverse().find((m) => m.role === 'user');
      if (last && last.text.includes('__force_error__')) throw new AgentError('agent_failed', 'forced error');
      if (last && last.text.includes('__force_error_once__')) {
        const key = JSON.stringify(conversation);
        if (!failedOnce.has(key)) {
          failedOnce.add(key);
          throw new AgentError('agent_failed', 'forced error (once)');
        }
      }
      if (typeof script === 'function') return script(conversation);
      if (Array.isArray(script)) return script[Math.min(i++, script.length - 1)];
      return conversation.some((m) => m.role === 'agent') ? DEFAULT_TURNS[1] : DEFAULT_TURNS[0];
    },
  };
}

/** Prompt construction for the travel agent. */

const INSTRUCTIONS = `You are a travel-planning agent. You have NO tools; do not try to search or browse.
Read the conversation and answer with exactly ONE JSON object and nothing else.

Either ask for missing information:
{"kind":"clarify","questions":[{"id":"q1","text":"...","type":"choice|text|date|number","options":["..."],"field":"startDate"}]}
("options" only for type "choice"; "field" names the TripRequest field the answer fills.)

Or, when destination, dates and travellers are known:
{"kind":"ready","request":{"destination":"...","origin":"...","startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","travellers":{"adults":1,"children":0},"budget":{"amount":1000,"currency":"EUR"},"interests":["..."]},"summary":"one sentence"}
("origin" and "budget" are optional; endDate must not be before startDate; adults >= 1; prices are in EUR.)
Reply in English. Output JSON only.`;

/**
 * Build the full stdin prompt.
 * @param {{role:'user'|'agent',text:string}[]} conversation
 * @param {string} [retryError] validation error from the previous attempt
 * @returns {string}
 */
export function buildPrompt(conversation, retryError) {
  const lines = conversation.map((m) => `${m.role === 'agent' ? 'Agent' : 'User'}: ${m.text}`);
  let out = `${INSTRUCTIONS}\n\nConversation:\n${lines.join('\n')}\n\nYour JSON reply:`;
  if (retryError) {
    out += `\n\nYour previous reply was rejected: ${retryError}\nReply again with ONE corrected JSON object only.`;
  }
  return out;
}

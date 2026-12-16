import { readJson, sendError, sendJson } from '../http.mjs';
import { AgentError, createClaudeRuntime } from '../agent/runtime.mjs';
import { createFakeRuntime } from '../agent/fakeRuntime.mjs';

const MESSAGES = {
  claude_missing: 'The Claude CLI was not found. Install Claude Code and run `claude` once to sign in.',
  agent_timeout: 'The agent took too long to answer. Try again.',
};
const DEFAULT_MESSAGE = 'The agent could not process this request. Try again or rephrase.';

function validConversation(c) {
  return Array.isArray(c) && c.length > 0 &&
    c.every((m) => m && (m.role === 'user' || m.role === 'agent') && typeof m.text === 'string');
}

/**
 * @param {{agentRuntime?: {turn:Function}}} [deps]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) => Promise<boolean>}
 */
export function createAgentRoutes(deps) {
  const runtime = deps?.agentRuntime ??
    (process.env.TRAVEL_AGENT_RUNTIME === 'fake' ? createFakeRuntime() : createClaudeRuntime());
  return async (req, res, url) => {
    if (url.pathname !== '/api/agent/turn') return false;
    if (req.method !== 'POST') {
      sendError(res, 405, 'method_not_allowed', 'Use POST for this endpoint.');
      return true;
    }
    let body;
    try {
      body = await readJson(req, res);
    } catch {
      return true;
    }
    if (!validConversation(body?.conversation)) {
      sendError(res, 400, 'bad_request', 'conversation must be a non-empty list of messages');
      return true;
    }
    try {
      sendJson(res, 200, await runtime.turn(body.conversation));
    } catch (e) {
      const code = e instanceof AgentError ? e.code : 'agent_failed';
      if (!(e instanceof AgentError)) console.error('[agent] unexpected error:', e);
      sendError(res, 502, code, MESSAGES[code] || DEFAULT_MESSAGE);
    }
    return true;
  };
}

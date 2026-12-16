import { readJson, sendError, sendJson } from '../http.mjs';
import { AgentError, createClaudeRuntime } from '../agent/runtime.mjs';
import { createFakeRuntime } from '../agent/fakeRuntime.mjs';
import { redactProxyUrl } from '../net/proxy.mjs';

const MESSAGES = {
  claude_missing: 'The Claude CLI was not found. Install Claude Code and run `claude` once to sign in.',
  agent_timeout: 'The agent took too long to answer. Try again.',
  agent_invalid_output: "The agent's reply could not be understood. Try again or rephrase your request.",
};
const REASON_MESSAGES = {
  not_signed_in: 'The Claude CLI is not signed in. Run `claude` once in a terminal and sign in, then try again.',
  network: 'The Claude CLI could not reach the Claude API (network or proxy error). Check your internet connection and proxy settings (APP_PROXY_URL or HTTPS_PROXY), then try again.',
  model_unavailable: 'The configured Claude model is not available. Check CLAUDE_MODEL or unset it to use the CLI default.',
  rate_limited: 'Claude is busy or your usage limit was reached. Wait a moment and try again.',
  cli_incompatible: 'The installed Claude CLI does not support the options this app needs. Update Claude Code and try again.',
  spawn_failed: 'The Claude CLI could not be started. Check the CLAUDE_CMD setting and your Claude Code installation.',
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
      const known = e instanceof AgentError;
      const code = known ? e.code : 'agent_failed';
      const reason = known ? e.reason : undefined;
      if (known) console.error(`[agent] turn failed: code=${code} reason=${reason || '-'} ${redactProxyUrl(e.detail || e.message)}`);
      else console.error('[agent] unexpected error:', redactProxyUrl(String(e?.stack || e)));
      const message = REASON_MESSAGES[reason] || MESSAGES[code] || DEFAULT_MESSAGE;
      sendJson(res, 502, { error: code, message, ...(reason ? { reason } : {}) });
    }
    return true;
  };
}

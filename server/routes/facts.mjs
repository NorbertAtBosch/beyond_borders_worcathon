import { readJson, sendError, sendJson } from '../http.mjs';
import { AgentError, createClaudeRuntime } from '../agent/runtime.mjs';
import { createFakeRuntime } from '../agent/fakeRuntime.mjs';
import { createDefaultGrounding } from '../agent/factsGrounding.mjs';
import { validateFactsRequest } from '../agent/schema.mjs';
import { redactProxyUrl } from '../net/proxy.mjs';

const MAX_CONCURRENT = 2;
const FAIL_MESSAGE = 'Facts could not be written right now.';

/**
 * @param {{factsRuntime?: {facts:Function}, factsGrounding?: {lookup:Function}}} [deps]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) => Promise<boolean>}
 */
export function createFactsRoutes(deps) {
  let runtime = deps?.factsRuntime;
  let grounding = deps?.factsGrounding;
  const inFlight = new Map();

  async function produce({ destination, startDate }) {
    grounding ??= createDefaultGrounding();
    let g = null;
    try {
      g = await grounding.lookup(destination);
    } catch {
      g = null;
    }
    const out = await runtime.facts({ destination, startDate, grounding: g?.text });
    return {
      destination,
      facts: out.facts,
      aiWritten: true,
      source: g ? { title: g.title, url: g.url } : null,
    };
  }

  return async (req, res, url) => {
    if (url.pathname !== '/api/destination-facts') return false;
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
    const v = validateFactsRequest(body);
    if (!v.ok) {
      sendError(res, 400, 'bad_request', 'destination is required (max 100 characters).');
      return true;
    }
    const key = v.value.destination.toLowerCase();
    let promise = inFlight.get(key);
    if (!promise) {
      if (inFlight.size >= MAX_CONCURRENT) {
        sendError(res, 503, 'busy', 'Facts are being prepared for other trips. Try again shortly.');
        return true;
      }
      runtime ??= process.env.TRAVEL_AGENT_RUNTIME === 'fake' ? createFakeRuntime() : createClaudeRuntime();
      promise = produce(v.value);
      inFlight.set(key, promise);
      const clear = () => inFlight.delete(key);
      promise.then(clear, clear);
    }
    try {
      sendJson(res, 200, await promise);
    } catch (e) {
      if (e instanceof AgentError) {
        console.error(`[facts] failed: code=${e.code} reason=${e.reason || '-'} ${redactProxyUrl(e.detail || e.message)}`);
        sendJson(res, 502, { error: e.code, message: FAIL_MESSAGE });
      } else {
        console.error('[facts] failed: code=facts_failed reason=- ' + redactProxyUrl(String(e?.stack || e)));
        sendJson(res, 502, { error: 'facts_failed', message: FAIL_MESSAGE });
      }
    }
    return true;
  };
}

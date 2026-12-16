import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { buildPrompt, buildFactsPrompt } from './prompt.mjs';
import { validateAgentTurn, normalizeAgentTurn, validateDestinationFacts } from './schema.mjs';
import { resolveProxyConfig, buildChildEnv } from '../net/proxy.mjs';

/** Error raised by agent runtimes; `code` is one of the documented codes. */
export class AgentError extends Error {
  /**
   * @param {'claude_missing'|'agent_timeout'|'agent_failed'|'agent_invalid_output'} code
   * @param {string} [message]
   * @param {{reason?: 'not_signed_in'|'network'|'model_unavailable'|'rate_limited'|'cli_incompatible'|'cli_error'|'spawn_failed', detail?: string}} [info]
   *   `detail` is for server-side logs only and must never be sent to the client.
   */
  constructor(code, message, { reason, detail } = {}) {
    super(message || code);
    this.name = 'AgentError';
    this.code = code;
    this.reason = reason;
    this.detail = detail === undefined ? undefined : String(detail).slice(0, 2000);
  }
}

/** End index (exclusive) of the balanced `{…}` block starting at `start`, or -1. */
function balancedEnd(text, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/** Extract the first balanced `{…}` block from text, or null. */
export function extractJsonBlock(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  const end = balancedEnd(text, start);
  return end < 0 ? null : text.slice(start, end);
}

const MAX_CANDIDATES = 20;

/** JSON candidates in a reply: fenced blocks first, then non-overlapping balanced `{…}` blocks. */
export function extractJsonCandidates(text) {
  const out = [];
  const fenced = [];
  for (const m of text.matchAll(/```(?:json)?[ \t]*\r?\n?([\s\S]*?)```/gi)) {
    fenced.push([m.index, m.index + m[0].length]);
    const body = m[1].trim();
    if (body && out.length < MAX_CANDIDATES) out.push(body);
  }
  for (let i = text.indexOf('{'); i >= 0 && out.length < MAX_CANDIDATES; i = text.indexOf('{', i + 1)) {
    const f = fenced.find(([a, b]) => i >= a && i < b);
    if (f) { i = f[1] - 1; continue; }
    const end = balancedEnd(text, i);
    if (end < 0) continue;
    out.push(text.slice(i, end));
    i = end - 1;
  }
  return out;
}

const clip = (v, n) => String(v ?? '').slice(0, n);

/**
 * Classify a failed CLI run from its exit code, stdout envelope and stderr.
 * @returns {{reason: string, detail: string}}
 */
export function classifyCliFailure({ exitCode, stdout = '', stderr = '' }) {
  let env = null;
  try {
    const v = JSON.parse(stdout);
    if (v && typeof v === 'object') env = v;
  } catch { /* no envelope */ }
  const result = env && typeof env.result === 'string' ? env.result : '';
  const status = env?.api_error_status;
  const text = `${result}\n${stderr}`;
  let reason = 'cli_error';
  // Structured signals win over free text: a proxy 407 or a portal /login URL in the
  // result of a connection_failed envelope is a network problem, not a sign-in one.
  if (env?.api_error === 'no_credential' || status === 401 || status === 403) reason = 'not_signed_in';
  else if (env?.api_error === 'connection_failed') reason = 'network';
  else if (status === 404) reason = 'model_unavailable';
  else if (status === 429 || status === 529) reason = 'rate_limited';
  else if (/not logged in|\/login|invalid api key|(?<!proxy )authentication/i.test(text)) reason = 'not_signed_in';
  else if (/proxy|ERR_PROXY|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|connection error|couldn't connect/i.test(text)) reason = 'network';
  else if (/selected model|unrecognized_model|model .*not (exist|found)/i.test(text)) reason = 'model_unavailable';
  else if (/rate limit|overloaded|usage limit/i.test(text)) reason = 'rate_limited';
  else if (!env && /unknown option|unrecognized option|unexpected argument/i.test(stderr)) reason = 'cli_incompatible';
  const parts = [`exit=${exitCode}`];
  if (env?.api_error) parts.push(`api_error=${env.api_error}`);
  if (status !== undefined && status !== null) parts.push(`status=${status}`);
  if (result) parts.push(`result="${clip(result, 500)}"`);
  else if (!env && stdout.trim()) parts.push(`stdout="${clip(stdout, 500)}"`);
  if (stderr.trim()) parts.push(`stderr="${clip(stderr, 1000)}"`);
  return { reason, detail: parts.join(' ') };
}

const BUILTIN_TOOLS = 'Bash Edit Write Read Glob Grep WebFetch WebSearch Task NotebookEdit TodoWrite';

/** Find a real file for a bare command name on PATH (Windows: prefer .exe over shims). */
function findOnPath(name) {
  for (const ext of ['.exe', '.cmd', '.bat']) {
    for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
      const f = path.join(dir, name + ext);
      if (existsSync(f)) return f;
    }
  }
  return null;
}

const winQuote = (a) => `"${String(a).replace(/"/g, '""')}"`;

/**
 * Turn a configured command plus arguments into a spawnable file/args pair.
 * On Windows, `.cmd`/`.bat` shims cannot be spawned directly (EINVAL since the
 * CVE-2024-27980 fix): run the npm package's cli.js with node when it sits next to
 * the shim, else go through `cmd.exe /d /s /c` with every argument quoted.
 */
export function resolveSpawn(exe, args) {
  if (process.platform !== 'win32') return { file: exe, args, options: {} };
  let file = exe;
  if (!/[\\/]/.test(exe) && !path.extname(exe)) file = findOnPath(exe) ?? exe;
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args, options: {} };
  const cli = path.join(path.dirname(file), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
  if (existsSync(cli)) return { file: process.execPath, args: [cli, ...args], options: {} };
  return {
    file: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${[file, ...args].map(winQuote).join(' ')}"`],
    options: { windowsVerbatimArguments: true },
  };
}

function spawnCli(parts, extraArgs, childEnv) {
  const r = resolveSpawn(parts[0], [...parts.slice(1), ...extraArgs]);
  return spawn(r.file, r.args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...r.options, ...(childEnv ? { env: childEnv } : {}) });
}

const spawnError = (e) =>
  e.code === 'ENOENT'
    ? new AgentError('claude_missing', e.message)
    : new AgentError('agent_failed', e.code === 'EINVAL' ? 'The Claude CLI could not be started (EINVAL).' : e.message,
      { reason: 'spawn_failed', detail: `${e.code}: ${e.message}` });

const helpCache = new Map();

/** Read `<command> --help` once per command (cached); '' when it cannot be read. */
function probeHelp(command, childEnv) {
  if (!helpCache.has(command)) {
    helpCache.set(
      command,
      new Promise((resolve) => {
        let out = '';
        let child;
        try {
          child = spawnCli(command.split(/\s+/).filter(Boolean), ['--help'], childEnv);
        } catch {
          return resolve('');
        }
        const timer = setTimeout(() => { child.kill(); resolve(''); }, 10000);
        child.stdout.on('data', (d) => { out += d; });
        child.on('error', () => { clearTimeout(timer); resolve(''); });
        child.on('close', () => { clearTimeout(timer); resolve(out); });
        child.stdin.on('error', () => {});
        child.stdin.end();
      }),
    );
  }
  return helpCache.get(command);
}

/** Flags that leave the agent with no tools: built-ins and MCP servers/plugins. */
function toolFlags(help) {
  const flags = [];
  if (!help || help.includes('--tools')) flags.push('--tools', '');
  else flags.push('--disallowedTools', BUILTIN_TOOLS);
  if (!help || help.includes('--strict-mcp-config')) flags.push('--strict-mcp-config');
  return flags;
}

/**
 * Run the CLI once with `prompt` on stdin; resolves with the envelope's `result` text.
 * @returns {Promise<string>}
 */
async function runCli(command, model, timeoutMs, prompt, childEnv) {
  const flags = toolFlags(await probeHelp(command, childEnv));
  return new Promise((resolve, reject) => {
    const parts = command.split(/\s+/).filter(Boolean);
    const args = ['-p', '--output-format', 'json', ...flags, '--no-session-persistence'];
    if (model) args.push('--model', model);
    let child;
    try {
      child = spawnCli(parts, args, childEnv);
    } catch (e) {
      reject(spawnError(e));
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(v);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(reject, new AgentError('agent_timeout', 'The agent timed out.'));
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { if (stderr.length < 2048) stderr += d; });
    child.on('error', (e) =>
      finish(reject, spawnError(e)));
    child.on('close', (code) => {
      if (code !== 0) {
        return finish(reject, new AgentError('agent_failed', `CLI exited with code ${code}`,
          classifyCliFailure({ exitCode: code, stdout, stderr })));
      }
      let env;
      try {
        env = JSON.parse(stdout);
      } catch { /* handled below */ }
      if (!env || typeof env !== 'object') {
        return finish(reject, new AgentError('agent_failed', 'CLI output was not a JSON envelope', {
          reason: 'cli_error',
          detail: `exit=0 stdout="${clip(stdout, 500)}" stderr="${clip(stderr, 1000)}"`,
        }));
      }
      if (env.is_error) {
        return finish(reject, new AgentError('agent_failed', 'CLI reported an error',
          classifyCliFailure({ exitCode: code, stdout, stderr })));
      }
      finish(resolve, typeof env.result === 'string' ? env.result : '');
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

/**
 * Create a runtime backed by the Claude CLI (no tools).
 * @param {{command?:string, model?:string, timeoutMs?:number, proxy?:ReturnType<typeof resolveProxyConfig>}} [opts]
 * @returns {{turn:(conversation:{role:'user'|'agent',text:string}[])=>Promise<import('./schema.mjs').AgentTurn>}}
 */
export function createClaudeRuntime({
  command = process.env.CLAUDE_CMD || 'claude',
  model = process.env.CLAUDE_MODEL,
  timeoutMs = 120000,
  factsTimeoutMs = 45000,
  proxy = resolveProxyConfig(process.env),
  clock = () => new Date(),
} = {}) {
  const childEnv = buildChildEnv(process.env, proxy);

  async function runValidated({ makePrompt, accept, validate, label, timeoutMs: limit }) {
    let retryError;
    let lastText = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await runCli(command, model, limit, makePrompt(retryError), childEnv);
      lastText = text;
      let parsed;
      for (const candidate of extractJsonCandidates(text)) {
        try {
          const v = JSON.parse(candidate);
          if (v && typeof v === 'object' && accept(v)) { parsed = v; break; }
        } catch { /* try the next candidate */ }
      }
      const verdict = parsed === undefined
        ? { ok: false, errors: ['no JSON object found in reply'] }
        : validate(parsed);
      if (verdict.ok) return verdict.value;
      retryError = verdict.errors.join('; ');
      console.error(`[agent] ${label ? `${label} ` : ''}reply rejected (attempt ${attempt + 1}/2): ${retryError} | reply: ${clip(text, 1000)}`);
    }
    throw new AgentError('agent_invalid_output', retryError,
      { detail: `errors: ${retryError} | last reply: ${clip(lastText, 1000)}` });
  }

  return {
    turn: (conversation) => {
      const now = clock();
      return runValidated({
        makePrompt: (retryError) => buildPrompt(conversation, retryError, now),
        accept: (v) => 'kind' in v,
        validate: (v) => {
          const { turn, filled } = normalizeAgentTurn(v);
          const verdict = validateAgentTurn(turn);
          if (verdict.ok && filled.length) console.error(`[agent] filled defaults: ${filled.join(',')}`);
          return verdict;
        },
        label: '',
        timeoutMs,
      });
    },
    facts: ({ destination, grounding }) => runValidated({
      makePrompt: (retryError) => buildFactsPrompt({ destination, grounding }, retryError),
      accept: (v) => Array.isArray(v?.facts),
      validate: validateDestinationFacts,
      label: 'facts',
      timeoutMs: factsTimeoutMs,
    }),
  };
}

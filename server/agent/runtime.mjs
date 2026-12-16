import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { buildPrompt } from './prompt.mjs';
import { validateAgentTurn } from './schema.mjs';

/** Error raised by agent runtimes; `code` is one of the documented codes. */
export class AgentError extends Error {
  /**
   * @param {'claude_missing'|'agent_timeout'|'agent_failed'|'agent_invalid_output'} code
   * @param {string} [message]
   */
  constructor(code, message) {
    super(message || code);
    this.name = 'AgentError';
    this.code = code;
  }
}

/** Extract the first balanced `{…}` block from text, or null. */
export function extractJsonBlock(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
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
    else if (c === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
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

function spawnCli(parts, extraArgs) {
  const r = resolveSpawn(parts[0], [...parts.slice(1), ...extraArgs]);
  return spawn(r.file, r.args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...r.options });
}

const spawnError = (e) =>
  e.code === 'ENOENT'
    ? new AgentError('claude_missing', e.message)
    : new AgentError('agent_failed', e.code === 'EINVAL' ? 'The Claude CLI could not be started (EINVAL).' : e.message);

const helpCache = new Map();

/** Read `<command> --help` once per command (cached); '' when it cannot be read. */
function probeHelp(command) {
  if (!helpCache.has(command)) {
    helpCache.set(
      command,
      new Promise((resolve) => {
        let out = '';
        let child;
        try {
          child = spawnCli(command.split(/\s+/).filter(Boolean), ['--help']);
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
async function runCli(command, model, timeoutMs, prompt) {
  const flags = toolFlags(await probeHelp(command));
  return new Promise((resolve, reject) => {
    const parts = command.split(/\s+/).filter(Boolean);
    const args = ['-p', '--output-format', 'json', ...flags, '--no-session-persistence'];
    if (model) args.push('--model', model);
    let child;
    try {
      child = spawnCli(parts, args);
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
        console.error(`[agent] CLI exited with ${code}: ${stderr.slice(0, 2048)}`);
        return finish(reject, new AgentError('agent_failed', `CLI exited with code ${code}`));
      }
      try {
        const env = JSON.parse(stdout);
        if (env && env.is_error) throw new Error('CLI reported an error');
        finish(resolve, typeof env.result === 'string' ? env.result : '');
      } catch {
        finish(reject, new AgentError('agent_failed', 'CLI output was not a JSON envelope'));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

/**
 * Create a runtime backed by the Claude CLI (no tools).
 * @param {{command?:string, model?:string, timeoutMs?:number}} [opts]
 * @returns {{turn:(conversation:{role:'user'|'agent',text:string}[])=>Promise<import('./schema.mjs').AgentTurn>}}
 */
export function createClaudeRuntime({
  command = process.env.CLAUDE_CMD || 'claude',
  model = process.env.CLAUDE_MODEL,
  timeoutMs = 120000,
} = {}) {
  return {
    async turn(conversation) {
      let retryError;
      for (let attempt = 0; attempt < 2; attempt++) {
        const text = await runCli(command, model, timeoutMs, buildPrompt(conversation, retryError));
        const block = extractJsonBlock(text);
        let verdict;
        if (!block) verdict = { ok: false, errors: ['no JSON object found in reply'] };
        else {
          try {
            verdict = validateAgentTurn(JSON.parse(block));
          } catch {
            verdict = { ok: false, errors: ['reply was not valid JSON'] };
          }
        }
        if (verdict.ok) return verdict.value;
        retryError = verdict.errors.join('; ');
      }
      throw new AgentError('agent_invalid_output', retryError);
    },
  };
}

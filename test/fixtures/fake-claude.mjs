// Stub Claude CLI. FAKE_CLAUDE_MODE: good | prose | retry | invalid | hang | fail |
// proxy | nologin | badmodel | badflag | busy0 | braces | fenced | partial (failure envelopes mirror the real CLI).
// Counter file FAKE_CLAUDE_COUNT tracks calls; FAKE_CLAUDE_STDIN receives the prompt.
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';

const PROXY_NAMES = ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'NO_PROXY', 'no_proxy'];
function dumpEnv(file) {
  const dump = Object.fromEntries(PROXY_NAMES.map((k) => [k, process.env[k]]));
  dump.keys = Object.keys(process.env).filter((k) => ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY'].includes(k.toUpperCase()));
  writeFileSync(file, JSON.stringify(dump));
}
if (process.argv.includes('--help')) {
  if (process.env.FAKE_CLAUDE_ENV) dumpEnv(process.env.FAKE_CLAUDE_ENV + '.help');
  process.stdout.write(process.env.FAKE_CLAUDE_HELP ?? '--tools <tools...>\n--strict-mcp-config\n--disallowedTools\n');
  process.exit(0);
}
const prompt = readFileSync(0, 'utf8');
if (process.env.FAKE_CLAUDE_STDIN) appendFileSync(process.env.FAKE_CLAUDE_STDIN, prompt + '\n---\n');
if (process.env.FAKE_CLAUDE_ENV) dumpEnv(process.env.FAKE_CLAUDE_ENV);
if (process.env.FAKE_CLAUDE_ARGS) writeFileSync(process.env.FAKE_CLAUDE_ARGS, JSON.stringify(process.argv.slice(2)));
const mode = process.env.FAKE_CLAUDE_MODE || 'good';
let n = 1;
const f = process.env.FAKE_CLAUDE_COUNT;
if (f) {
  n = (existsSync(f) ? Number(readFileSync(f, 'utf8')) : 0) + 1;
  writeFileSync(f, String(n));
}
const turn = {
  kind: 'ready',
  request: { destination: 'Lisbon', startDate: '2027-03-10', endDate: '2027-03-14', travellers: { adults: 2, children: 0 }, interests: [] },
  summary: 'Lisbon trip',
};
const out = (result) => process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result }));
function failEnv(fields, stderr = '') {
  if (stderr) process.stderr.write(stderr);
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', ...fields }));
  process.exit(1);
}
const goodFacts = ['Lisbon has been inhabited for well over two thousand years.', 'Lisbon was an important trading port for many centuries.', 'A major earthquake in 1755 reshaped much of Lisbon.'];
if (mode === 'hang') setInterval(() => {}, 1000);
else if (mode === 'facts') out(JSON.stringify({ facts: goodFacts }));
else if (mode === 'facts_bad') out(JSON.stringify({ facts: ['too short'] }));
else if (mode === 'fail') { process.stderr.write('boom'); process.exit(3); }
else if (mode === 'proxy') failEnv({ api_error: 'connection_failed', api_error_status: null, result: "API Error: Couldn't connect through your proxy (ERR_PROXY_TUNNEL) — the proxy refused the tunnel" });
else if (mode === 'nologin') failEnv({ api_error: 'no_credential', api_error_status: null, result: 'Not logged in · Please run /login' });
else if (mode === 'badmodel') failEnv({ api_error: null, api_error_status: 404, result: "There's an issue with the selected model (x)." }, '[claude-code:unrecognized_model] {}');
else if (mode === 'badflag') { process.stderr.write("error: unknown option '--x'"); process.exit(1); }
else if (mode === 'busy0') process.stdout.write(JSON.stringify({ type: 'result', is_error: true, api_error_status: 529, result: 'Overloaded' }));
else if (mode === 'braces') out(`Note {not json} then:\n${JSON.stringify(turn)}`);
else if (mode === 'fenced') out('```json\n' + JSON.stringify(turn) + '\n```\nSee {details} above.');
else if (mode === 'prose') out(`Sure! Here you go:\n${JSON.stringify(turn)}\nHope that helps {not json}`);
else if (mode === 'partial') out(JSON.stringify({ kind: 'ready', request: { destination: 'Vienna', startDate: '2027-01-15', endDate: '2027-01-19', interests: [] }, summary: 'Vienna trip' }));
else if (mode === 'invalid') out('{"kind":"nope"}');
else if (mode === 'retry') out(n === 1 ? '{"kind":"nope"}' : JSON.stringify(turn));
else out(JSON.stringify(turn));

// Stub Claude CLI. FAKE_CLAUDE_MODE: good | prose | retry | invalid | hang | fail.
// Counter file FAKE_CLAUDE_COUNT tracks calls; FAKE_CLAUDE_STDIN receives the prompt.
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';

if (process.argv.includes('--help')) {
  process.stdout.write(process.env.FAKE_CLAUDE_HELP ?? '--tools <tools...>\n--strict-mcp-config\n--disallowedTools\n');
  process.exit(0);
}
const prompt = readFileSync(0, 'utf8');
if (process.env.FAKE_CLAUDE_STDIN) appendFileSync(process.env.FAKE_CLAUDE_STDIN, prompt + '\n---\n');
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
if (mode === 'hang') setInterval(() => {}, 1000);
else if (mode === 'fail') { process.stderr.write('boom'); process.exit(3); }
else if (mode === 'prose') out(`Sure! Here you go:\n${JSON.stringify(turn)}\nHope that helps {not json}`);
else if (mode === 'invalid') out('{"kind":"nope"}');
else if (mode === 'retry') out(n === 1 ? '{"kind":"nope"}' : JSON.stringify(turn));
else out(JSON.stringify(turn));

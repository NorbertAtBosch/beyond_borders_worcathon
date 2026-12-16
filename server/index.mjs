import { spawn } from 'node:child_process';
import { HOST, startServer } from './app.mjs';
import { loadAdapters } from './search/registry.mjs';

const PORT = Number(process.env.PORT) || 4173;

// Fail fast on an unknown TRAVEL_PROVIDERS id instead of on the first search.
const adapters = loadAdapters(process.env);

await startServer(PORT, { adapters });
const url = `http://${HOST}:${PORT}`;
console.log(`Travel agent prototype running at ${url}`);
if (process.argv.includes('--open') && process.platform === 'win32') {
  spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' }).unref();
}

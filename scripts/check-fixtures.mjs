import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertOffer } from '../server/search/SearchAdapter.mjs';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'search');
let failed = false;
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
  try {
    const fx = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const ids = new Set();
    for (const o of fx.offers) {
      assertOffer(o);
      if (ids.has(o.id)) throw new TypeError(`offer.id: duplicate '${o.id}'`);
      ids.add(o.id);
    }
    console.log(`ok   ${f} (${fx.offers.length} offers)`);
  } catch (e) {
    failed = true;
    console.error(`FAIL ${f}: ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);

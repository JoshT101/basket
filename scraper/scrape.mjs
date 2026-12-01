// Step 1 of the daily run: fetch every store and save the raw results to data/raw/<store>.json.
// Usage: node scraper/scrape.mjs [--quick] [woolies|coles|iga ...]
// Each file is { date, items }, so the build knows how old a store's prices are.
// --quick grabs a few categories only, for testing.
import { mkdir, writeFile } from 'node:fs/promises';
import { scrapeWoolies } from './woolies.mjs';
import { scrapeColes } from './coles.mjs';
import { scrapeIga } from './iga.mjs';
import { BlockedError, today } from './lib.mjs';

const args = process.argv.slice(2);
const quick = args.includes('--quick');
const wanted = args.filter((a) => !a.startsWith('--'));
const STORES = { woolies: scrapeWoolies, coles: scrapeColes, iga: scrapeIga };

await mkdir('data/raw', { recursive: true });
// All stores run at the same time (each store still gets one request at a time).
let failed = 0;
await Promise.all(Object.entries(STORES).map(async ([store, scrape]) => {
  if (wanted.length && !wanted.includes(store)) return;
  const started = Date.now();
  try {
    const items = await scrape({ quick });
    // A store returning almost nothing means its site changed. Keep yesterday's file instead.
    if (!quick && items.length < 1000) throw new Error(`only ${items.length} products, looks broken`);
    await writeFile(`data/raw/${store}.json`, JSON.stringify({ date: today(), items }));
    console.log(`${store}: ${items.length} products in ${Math.round((Date.now() - started) / 1000)}s`);
  } catch (err) {
    failed++;
    const why = err instanceof BlockedError ? 'BLOCKED (stopping, not working around it)' : 'FAILED';
    console.error(`${store}: ${why}: ${err.message}`);
  }
}));
// Exit code 1 makes the GitHub Action show red, which emails you that a store needs a look.
// The build step still runs on whatever data we have.
process.exitCode = failed ? 1 : 0;

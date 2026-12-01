// Step 1 of the daily run: fetch every store and save the results to data/raw/<store>.json.
// Usage: node scraper/scrape.mjs [--quick] [woolies|coles|iga ...]
// --quick grabs a few categories only, for testing.
//
// Each file is { date, items }, and each item carries 'seen': the day its price was read. Each store
// gets a time budget. If it runs out (GitHub's servers are slower than a home connection), whatever
// wasn't reached keeps its last good price and its older 'seen' date, which the app shows.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { scrapeWoolies } from './woolies.mjs';
import { scrapeColes } from './coles.mjs';
import { scrapeIga } from './iga.mjs';
import { BlockedError, today } from './lib.mjs';

const args = process.argv.slice(2);
const quick = args.includes('--quick');
const wanted = args.filter((a) => !a.startsWith('--'));
const MIN = 60_000;
const STORES = {
  woolies: { scrape: scrapeWoolies, budget: 45 * MIN },
  coles: { scrape: scrapeColes, budget: 45 * MIN },
  iga: { scrape: scrapeIga, budget: 20 * MIN },
};

const readPrevious = async (store) => {
  try {
    const d = JSON.parse(await readFile(`data/raw/${store}.json`, 'utf8'));
    return Array.isArray(d) ? { date: null, items: d } : d;
  } catch { return { date: null, items: [] }; }
};

await mkdir('data/raw', { recursive: true });
const date = today();
let failed = 0;
// All stores run at the same time (each store still gets one request at a time).
await Promise.all(Object.entries(STORES).map(async ([store, { scrape, budget }]) => {
  if (wanted.length && !wanted.includes(store)) return;
  const started = Date.now();
  try {
    const fresh = await scrape({ quick, deadline: started + budget, log: (m) => console.log(m) });
    for (const p of fresh) p.seen = date;
    let items = fresh;
    if (fresh.partial && !quick) {
      // Out of time: keep yesterday's prices for products not reached today.
      const prev = await readPrevious(store);
      const got = new Set(fresh.map((p) => p.id));
      const kept = prev.items.filter((p) => !got.has(p.id)).map((p) => ({ ...p, seen: p.seen ?? prev.date }));
      items = [...fresh, ...kept];
      console.log(`${store}: out of time, ${fresh.length} fresh + ${kept.length} kept from before`);
    }
    // A store returning almost nothing means its site changed. Keep yesterday's file instead.
    if (!quick && items.length < 1000) throw new Error(`only ${items.length} products, looks broken`);
    await writeFile(`data/raw/${store}.json`, JSON.stringify({ date, items }));
    console.log(`${store}: ${items.length} products in ${Math.round((Date.now() - started) / 1000)}s`);
  } catch (err) {
    // A store that stops answering (timeouts) is treated like a block: it happens from GitHub's servers.
    const blocked = err instanceof BlockedError || err.name === 'TimeoutError' || /no answer/.test(err.message);
    if (blocked) {
      // Expected sometimes (Coles blocks GitHub's servers): a warning on the run, no email.
      // The app keeps that store's last good prices.
      console.log(`::warning::${store} blocked the fetch (stopping, not working around it). Using its last good prices.`);
    } else {
      failed++;
      console.error(`${store}: FAILED: ${err.message}`);
    }
  }
}));
// Exit code 1 (a store broke, not just blocked) makes the run go red, which emails you.
// The build and publish steps still run on whatever data we have.
process.exitCode = failed ? 1 : 0;

// Step 2 of the daily run: turn the raw store files into what the app loads.
//  - Woolworths, Coles and IGA from our own fetch (data/raw); ALDI, and any Coles products we missed,
//    from restock-prices (see restock.mjs for why, and how accurate it is)
//  - adds today's prices to the price history, seeded with restock-prices' past prices
//  - groups the same product across stores
//  - works out the 'fake special' flag and 'buy now or wait' from history
//  - writes app/data/products.json, app/data/hist/NN.json (64 history files) and app/data/barcodes.json
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { groupStores, fillBrands } from './match.mjs';
import { today } from './lib.mjs';
import { signals } from './signals.mjs';
import { loadRestock } from './restock.mjs';

const readJson = async (path, fallback) => {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; }
};
// Raw files are { date, items } (older ones were a bare array).
const readRaw = async (store) => {
  const d = await readJson(`data/raw/${store}.json`, null);
  if (!d) return { date: null, items: [] };
  return Array.isArray(d) ? { date: null, items: d } : d;
};

const date = process.env.BUILD_DATE || today();
const raw = { woolies: await readRaw('woolies'), coles: await readRaw('coles'), iga: await readRaw('iga') };
for (const s of Object.values(raw)) s.date ??= date;

let restock = null;
try { restock = await loadRestock(); } catch (err) { console.error(`restock-prices unavailable: ${err.message}`); }

// Woolworths and Coles: our own fetch first, restock-prices only fills the gaps (dated, so the app shows it).
const gaps = (store, shop) => {
  const have = new Set(raw[store].items.map((p) => p.id));
  return (restock?.products[shop] ?? []).filter((p) => !have.has(p.id)).map((p) => ({ ...p, asOf: restock.asOf[shop] }));
};
const byStore = {
  // Each product's date is the day its price was read ('seen'), falling back to the file's date.
  woolies: [...raw.woolies.items.map((p) => ({ ...p, asOf: p.seen ?? raw.woolies.date })), ...gaps('woolies', 'woolworths')],
  coles: [
    ...raw.coles.items.map((p) => ({ ...p, asOf: p.seen ?? raw.coles.date })),
    ...gaps('coles', 'coles'),
  ],
  aldi: (restock?.products.aldi ?? []).map((p) => ({ ...p, asOf: restock.asOf.aldi })),
  iga: raw.iga.items.map((p) => ({ ...p, asOf: p.seen ?? raw.iga.date })),
};
const all = Object.values(byStore).flat();
if (!all.length) throw new Error('No data. Run the scraper first.');
fillBrands(all);

// History: { id: [[date, price, was], ...] }, one entry each time the price or was-price changes.
const history = await readJson('data/history.json', {});
// Seed with restock-prices' older prices, only for days before our own record starts.
for (const [id, theirs] of Object.entries(restock?.history ?? {})) {
  const ours = history[id] ?? [];
  const start = ours[0]?.[0] ?? '9999';
  const older = theirs.filter((h) => h[0] < start);
  if (older.length) history[id] = [...older, ...ours];
}
const KEEP_DAYS = 400;
const cutoff = new Date(Date.parse(date) - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
for (const p of all) {
  if (p.asOf !== date) continue; // only prices actually seen today go into history as today
  const h = (history[p.id] ??= []);
  const last = h[h.length - 1];
  if (!last || last[1] !== p.price || (last[2] ?? null) !== (p.was ?? null)) {
    if (last?.[0] === date) h.pop(); // a second run on the same day replaces the first
    h.push([date, p.price, p.was ?? null]);
  }
}
for (const h of Object.values(history)) while (h.length > 1 && h[1][0] < cutoff) h.shift();
await mkdir('data', { recursive: true });
await writeFile('data/history.json', JSON.stringify(history));

const group = groupStores(byStore);

// Products from restock-prices have no aisle; borrow it from another store's version, else 'Other'.
const groupCat = new Map();
for (const p of all) if (p.cat && !groupCat.has(group.get(p.id))) groupCat.set(group.get(p.id), p.cat);
for (const p of all) p.cat ??= groupCat.get(group.get(p.id)) ?? 'Other';

const cats = [...new Set(all.map((p) => p.cat))].sort();
const catIndex = new Map(cats.map((c, i) => [c, i]));

// One compact row per product. The app knows the column order (see the top of app/app.js).
const rows = all.map((p) => {
  const s = signals(history[p.id] ?? [], p, date);
  return [
    p.id, p.name, p.brand, p.size, p.price, p.was, p.deal,
    p.unit?.price ?? null, p.unit?.per ?? null, catIndex.get(p.cat),
    p.hsr, p.inStock ? 1 : 0, group.get(p.id), s.fake ? 1 : 0, s.timing,
    p.asOf === date ? null : p.asOf, smallImg(p),
  ];
});

await mkdir('app/data', { recursive: true });
const counts = Object.fromEntries(Object.entries(byStore).map(([s, l]) => [s, l.length]));
// Shown in the app's 'shelf prices can differ' note. Set IGA_STORE_NAME along with IGA_STORE_ID.
const notes = { iga: process.env.IGA_STORE_NAME || 'IGA Local Grocer Gilbert Street, Adelaide' };
await writeFile('app/data/products.json', JSON.stringify({ updated: date, stores: counts, cats, rows, notes }));

// Barcode -> group, loaded only when someone opens the scanner.
const barcodes = {};
for (const p of all) if (p.barcode) barcodes[barcodeKey(p.barcode)] = group.get(p.id);
await writeFile('app/data/barcodes.json', JSON.stringify(barcodes));

// Price history for the app, split into 64 files. Same hash as the app uses.
await rm('app/data/hist', { recursive: true, force: true });
await mkdir('app/data/hist', { recursive: true });
const shards = Array.from({ length: 64 }, () => ({}));
const live = new Set(all.map((p) => p.id));
for (const [id, h] of Object.entries(history)) if (live.has(id)) shards[shardOf(id)][id] = h;
await Promise.all(shards.map((s, i) => writeFile(`app/data/hist/${i}.json`, JSON.stringify(s))));

const groups = new Set(group.values()).size;
console.log(`built ${rows.length} products in ${groups} items: ${Object.entries(counts).map(([s, n]) => `${s} ${n}`).join(', ')}; ${Object.keys(barcodes).length} barcodes`);

// Same product barcode whether it's printed as EAN-13, UPC-A or a 14-digit GTIN:
// drop the check digit and keep the last 12 digits.
export function barcodeKey(code) {
  const d = String(code).replace(/\D/g, '');
  return d.slice(0, -1).padStart(12, '0').slice(-12);
}

export function shardOf(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 64;
}

// Only ALDI and IGA need a picture address stored (Coles' is worked out from the id; Woolworths blocks theirs).
function smallImg(p) {
  if (!p.img || (p.store !== 'aldi' && p.store !== 'iga')) return null;
  return p.img.replace('scaleWidth/500', 'scaleWidth/160').replace('w_1500,h_1500', 'w_160,h_160');
}

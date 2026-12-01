// Works out which Woolworths product is the same thing as which Coles product.
// Coles gives no barcodes, so we match on brand + pack size + the words in the name.
// House brands ("Woolworths Full Cream Milk 3L" vs "Coles Full Cream Milk 3L") count as a match too,
// since that's the comparison people care about most.
import { parseSize } from './lib.mjs';

// Each chain's own brands. They count as the same 'house' brand, so store milk matches store milk.
const HOUSE = new Set([
  'woolworths', 'macro', 'essentials', 'woolworths essentials', 'woolworths gold', 'gold',
  'coles', 'coles simply', 'simply', 'coles finest', 'coles kitchen',
  'aldi', 'farmdale', 'remano', 'just organic', 'specially selected', 'goldenvale', 'brooklea', 'westacre',
  'colway', 'belmont', 'bakers life', 'sprinters', 'mamia', 'ocean rise', 'the fishmonger', 'choceur',
  'damora', 'hillcrest', 'lacura', 'tandil', 'protane', 'cowbelle', 'casa barelli', 'emporium selection',
  'community co', 'black & gold', 'iga', 'iga signature',
]);
const STOP = new Set(['the', 'and', 'with', 'of', 'a', 'in', 'pack', 'each', 'ea', 'x', '&', 'aus', 'australian']);
const MIN_SCORE = 0.6;
const STRICT_SCORE = 0.8;

export function sizeKey(item) {
  const s = parseSize(item.size) || parseSize(item.name);
  return s ? `${s.unit}${Math.round(s.qty)}` : '';
}

// Some sources leave the brand blank but start the name with it ('Hello Jello Raspberry Jelly').
// Fill those in from the brands we already know, longest first.
export function fillBrands(items) {
  const known = [...new Set(items.map((p) => (p.brand || '').toLowerCase()).filter((b) => b.length > 1))]
    .sort((a, b) => b.length - a.length);
  for (const p of items) {
    if (p.brand) continue;
    const n = p.name.toLowerCase();
    const hit = known.find((b) => n.startsWith(b + ' '));
    if (hit) p.brand = p.name.slice(0, hit.length);
  }
}

export function brandKey(brand) {
  const b = (brand || '').toLowerCase().trim();
  return HOUSE.has(b) ? 'house' : b.replace(/[^a-z0-9]/g, '');
}

// The words that describe the product, without the brand, size or filler.
export function words(item) {
  const brandWords = new Set((item.brand || '').toLowerCase().split(/\s+/));
  return new Set(
    item.name.toLowerCase()
      .replace(/\d+(\.\d+)?\s*(x\s*\d+(\.\d+)?\s*)?(kg|g|ml|l|pk|pack)\b/g, ' ')
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w) && !brandWords.has(w) && !HOUSE.has(w))
      // 'biscuits' and 'biscuit' are the same word for matching
      .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)),
  );
}

export function similarity(a, b) {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / (a.size + b.size - shared || 1);
}

// Returns a Map of productId -> matching productId (both directions).
// Generic: pairs products from list a with list b. (Named for the first use, Woolworths vs Coles.)
export function matchStores(woolies, coles) {
  const bucket = new Map();
  for (const c of coles) {
    const key = `${brandKey(c.brand)}|${sizeKey(c)}`;
    if (!key.endsWith('|')) (bucket.get(key) ?? bucket.set(key, []).get(key)).push({ item: c, w: words(c) });
  }
  // Score every candidate pair, then take the best pairs first so each product matches once.
  const pairs = [];
  for (const w of woolies) {
    const key = `${brandKey(w.brand)}|${sizeKey(w)}`;
    const ww = words(w);
    for (const c of bucket.get(key) ?? []) {
      const score = similarity(ww, c.w);
      // If both names have words the other lacks ('Honey' vs 'Mango'), it's probably a different
      // flavour or variety, so ask for a much closer match. One name simply being longer is fine.
      const bothExtra = [...ww].some((x) => !c.w.has(x)) && [...c.w].some((x) => !ww.has(x));
      if (score >= (bothExtra ? STRICT_SCORE : MIN_SCORE)) pairs.push([score, w.id, c.item.id]);
    }
  }
  pairs.sort((a, b) => b[0] - a[0]);
  const out = new Map();
  for (const [, wid, cid] of pairs) {
    if (out.has(wid) || out.has(cid)) continue;
    out.set(wid, cid);
    out.set(cid, wid);
  }
  return out;
}

// Groups products across all stores. Woolworths anchors, then Coles, ALDI, IGA. Returns Map id -> group id.
export function groupStores(byStore) {
  const order = ['woolies', 'coles', 'aldi', 'iga'];
  const group = new Map();
  for (const s of order) for (const p of byStore[s] ?? []) group.set(p.id, p.id);
  for (let i = 0; i < order.length; i++) {
    const anchors = (byStore[order[i]] ?? []).filter((p) => group.get(p.id) === p.id);
    for (let j = i + 1; j < order.length; j++) {
      // Only products not already grouped can join, and each group takes one per store.
      const free = (byStore[order[j]] ?? []).filter((p) => group.get(p.id) === p.id);
      const taken = new Set([...group].filter(([id, g]) => id[0] === order[j][0] && g !== id).map(([, g]) => g));
      const m = matchStores(anchors.filter((a) => !taken.has(a.id)), free);
      for (const a of anchors) { const b = m.get(a.id); if (b) group.set(b, a.id); }
    }
  }
  return group;
}

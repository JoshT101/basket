// Prices shared by the open-source Restock project (github.com/d-plenty/restock-prices).
// Shared 'as is, for personal use', no licence given, credited in the app.
//
// What we take from it, and why (checked 01-12-2026 against the live sites):
//  - ALDI: our only source, since ALDI blocks our requests. Collected weekly (Thursday).
//  - Woolworths: ONLY for products our own fetch didn't reach (95.7% matched the live site).
//  - Coles: ONLY for products our own Coles fetch didn't get. 97% of their Coles data is second-hand
//    from hotprices.org, which misses specials (74% of prices matched Coles' site on the day we checked).
//  - Past price history for Woolworths, Coles and ALDI, so 'good time to buy' and the inflated-special
//    flag work from day one. Their Woolworths prices matched the live site 95.7%.
import { gunzipSync } from 'node:zlib';
import { round } from './lib.mjs';

const RAW = 'https://raw.githubusercontent.com/d-plenty/restock-prices/main';
const PREFIX = { woolworths: 'w', coles: 'c', aldi: 'a' };

async function getJson(path) {
  const res = await fetch(`${RAW}/${path}`);
  if (!res.ok) throw new Error(`restock-prices ${path}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return JSON.parse(path.endsWith('.gz') ? gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
}

// Returns { asOf: { coles, aldi }, products: { coles: [...], aldi: [...] }, history: { id: [[date, price, was]] } }
export async function loadRestock({ log = console.log } = {}) {
  const index = await getJson('window/index.json');
  const out = { asOf: {}, products: {}, history: {} };
  for (const shop of ['woolworths', 'coles', 'aldi']) {
    const data = await getJson(`latest/${shop}.json.gz`);
    const rows = data.tables?.products ?? [];
    out.asOf[shop] = index.shops?.[shop]?.full ?? null;
    out.products[shop] = [];
    for (const p of rows) {
      const id = PREFIX[shop] + p.store_product_id;
      const prices = (p.prices ?? []).filter((x) => x.price > 0);
      if (!prices.length) continue;
      out.history[id] = prices.map((x) => [x.date, round(x.price), x.is_special && x.was_price > x.price ? round(x.was_price) : null]);
      out.products[shop].push(toProduct(p, shop, prices[prices.length - 1]));
    }
    log(`restock-prices: ${shop} ${rows.length} products, collected ${out.asOf[shop]}`);
  }
  return out;
}

function toProduct(p, shop, last) {
  const special = Boolean(last.is_special && last.was_price > last.price);
  const qty = p.qty, unit = p.qty_unit;
  let unitPrice = null;
  if (qty > 0 && unit === 'g') unitPrice = { price: round((last.price / qty) * 1000), per: 'kg' };
  else if (qty > 0 && unit === 'ml') unitPrice = { price: round((last.price / qty) * 1000), per: 'L' };
  else if (qty > 0 && unit === 'ea') unitPrice = { price: round(last.price / qty), per: 'ea' };
  const size = p.size || (qty ? `${qty}${unit === 'ea' ? ' pack' : unit}` : '');
  return {
    id: PREFIX[shop] + p.store_product_id,
    store: { woolworths: 'woolies', coles: 'coles', aldi: 'aldi' }[shop],
    name: [p.brand && !p.name.toLowerCase().startsWith(p.brand.toLowerCase()) ? titleCase(p.brand) : '', p.name].filter(Boolean).join(' '),
    brand: p.brand ? titleCase(p.brand) : '',
    size,
    price: round(last.price),
    was: special ? round(last.was_price) : null,
    deal: special ? (last.was_price >= last.price * 1.98 ? '1/2 price' : `Save $${(last.was_price - last.price).toFixed(2)}`) : null,
    unit: unitPrice,
    cat: null, // filled in from the matching Woolworths product, else 'Other'
    img: shop === 'aldi' ? p.image_url || null : null,
    barcode: p.barcode || null,
    hsr: null,
    inStock: true,
  };
}

// ALDI sends brands in capitals ('KINDER').
const titleCase = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

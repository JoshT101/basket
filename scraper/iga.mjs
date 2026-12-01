// IGA scraper. igashop.com.au's own product data, 100 products a page, for ONE store: IGA stores are
// independently owned and set their own prices. Set IGA_STORE_ID to your local store's number
// (shown in the address bar on igashop.com.au once you choose your store).
import { fetchJson, sleep, round, toStdUnitPrice } from './lib.mjs';

const API = 'https://www.igashop.com.au/api/storefront/stores';
const PACE_MS = 1000;
export const IGA_STORE_ID = process.env.IGA_STORE_ID || '11195'; // default: IGA Local Grocer Gilbert Street, Adelaide

// Food and household. Liquor_Food is liquor, left out like at Coles.
const SKIP_DEPTS = new Set(['Liquor_Food']);

export async function scrapeIga({ quick = false, log = console.log, deadline = Infinity } = {}) {
  // IGA's search stops at 10,000 results, so read the range twice: brands A to Z, then Z to A,
  // stopping once every product has been seen.
  const products = new Map();
  const seen = new Set();
  let partial = false;
  for (const sort of ['brand', 'brand+desc']) {
    for (let skip = 0; skip < 10000; skip += 100) {
      if (Date.now() > deadline) { partial = true; break; }
      const data = await fetchJson(`${API}/${IGA_STORE_ID}/categories/Grocery/search?take=100&skip=${skip}&sort=${sort}`);
      for (const x of data.items ?? []) {
        seen.add(x.productId);
        if (SKIP_DEPTS.has(x.categories?.[1]?.retailerId)) continue;
        const item = toProduct(x, x.categories?.[1]?.category || 'Other');
        if (item) products.set(item.id, item);
      }
      if (skip % 2000 === 0) log(`iga: ${seen.size} of ${data.total} (${sort})`);
      await sleep(PACE_MS);
      if (!data.items?.length || seen.size >= (data.total ?? 0) || (quick && skip >= 200)) break;
    }
    if (quick || partial) break;
  }
  const items = [...products.values()];
  items.partial = partial;
  return items;
}

// IGA gives the special as a label ('20% Off', 'Save $2.00', '1/2 Price'), so the was-price is worked out from it.
export function wasFromLabel(price, label) {
  const l = (label || '').toLowerCase();
  let m = l.match(/(\d+)\s*% off/);
  if (m) return round(price / (1 - Number(m[1]) / 100));
  m = l.match(/save \$(\d+(?:\.\d+)?)/);
  if (m) return round(price + Number(m[1]));
  if (/1\/2 price|half price/.test(l)) return round(price * 2);
  return null;
}

function toProduct(x, category) {
  const price = x.priceNumeric;
  if (price == null) return null;
  const special = x.priceSource === 'tpr' || (x.tprPrice?.length ?? 0) > 0;
  const label = x.priceLabel || x.tprPrice?.[0]?.label || null;
  const was = special ? wasFromLabel(price, label) : null;
  const size = x.unitOfSize ? `${x.unitOfSize.size}${x.unitOfSize.abbreviation || ''}` : '';
  // pricePerUnit looks like '$3.50/l' or '$2.00/100ml'
  const per = (x.pricePerUnit || '').match(/\$([\d.]+)\/(\d*)\s*([a-z]+)/i);
  return {
    id: `i${x.productId}`,
    store: 'iga',
    name: x.name?.trim() || '',
    brand: (x.brand || '').trim(),
    size,
    price: round(price),
    was: was && was > price ? was : null,
    deal: special ? label : null,
    unit: per ? toStdUnitPrice(Number(per[1]), `${per[2] || 1}${per[3]}`) : null,
    cat: category.replace(/ and /g, ' & '),
    img: typeof x.image === 'object' ? x.image?.default || x.image?.cell || null : x.image || null,
    barcode: null,
    hsr: null,
    inStock: x.available !== false,
  };
}

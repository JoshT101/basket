// Coles scraper. coles.com.au is a Next.js site, so each category page has a plain JSON version
// at /_next/data/<build>/en/browse/<category>.json. We read those, 48 products a page.
// If Coles shows a bot check instead of JSON, fetchJson throws BlockedError and we stop.
import { CookieJar, fetchJson, fetchPage, sleep, toStdUnitPrice, round, rotate } from './lib.mjs';

// Coles shows a bot check after a quick burst of requests, so we go much slower: one page every
// 6 seconds (about 50 minutes for the whole range). Still plain requests. If Coles blocks anyway, we stop.
const COLES_PACE_MS = 6000;

const BASE = 'https://www.coles.com.au';
const IMG = 'https://cdn.productimages.coles.com.au/productimages';

// Grocery aisles. Liquor is sold through Liquorland, and specials pages repeat products, so both are out.
const CATEGORIES = [
  ['fruit-vegetables', 'Fruit & Veg'], ['meat-seafood', 'Meat & Seafood'], ['dairy-eggs-fridge', 'Dairy, Eggs & Fridge'],
  ['bakery', 'Bakery'], ['deli', 'Deli'], ['pantry', 'Pantry'], ['frozen', 'Freezer'], ['drinks', 'Drinks'],
  ['household', 'Household'], ['health-beauty', 'Health & Beauty'], ['baby', 'Baby'], ['pet', 'Pet'],
];

export async function scrapeColes({ quick = false, log = console.log, deadline = Infinity } = {}) {
  const jar = new CookieJar();
  const homeRes = await fetchPage(BASE);
  jar.take(homeRes);
  const html = await homeRes.text();
  // The build id changes whenever Coles deploys their site, so read it fresh every run.
  const build = html.match(/"buildId":"([^"]+)"/)?.[1];
  if (!build) throw new Error('coles: could not find the site build id (site changed or blocked)');

  const products = new Map();
  let partial = false;
  for (const [slug, label] of quick ? CATEGORIES.slice(0, 3) : rotate(CATEGORIES)) {
    if (Date.now() > deadline) { partial = true; break; }
    log(`coles: ${label}`);
    for (let page = 1; ; page++) {
      const data = await fetchJson(`${BASE}/_next/data/${build}/en/browse/${slug}.json?slug=${slug}&page=${page}`, {}, jar);
      const res = data.pageProps?.searchResults;
      if (!res) break;
      for (const r of res.results ?? []) {
        if (r._type !== 'PRODUCT') continue; // skips ads and banners
        const item = toProduct(r, label);
        if (item) products.set(item.id, item);
      }
      const done = page * (res.pageSize || 48) >= (res.noOfResults || 0) || !(res.results?.length);
      await sleep(COLES_PACE_MS);
      if (done || (quick && page >= 2) || Date.now() > deadline) break;
    }
  }
  const items = [...products.values()];
  items.partial = partial;
  return items;
}

function toProduct(r, category) {
  const pr = r.pricing;
  if (!pr || pr.now == null) return null;
  const onSpecial = pr.was > pr.now;
  const u = pr.unit;
  const name = [r.brand, r.name].filter(Boolean).join(' ').trim();
  const slug = `${name} ${r.size || ''}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return {
    id: `c${r.id}`,
    store: 'coles',
    name: r.size ? `${name} ${r.size}` : name,
    brand: (r.brand || '').trim(),
    size: r.size || '',
    price: round(pr.now),
    was: onSpecial ? round(pr.was) : null,
    deal: onSpecial
      ? (pr.was >= pr.now * 1.98 ? '1/2 price' : `Save $${(pr.was - pr.now).toFixed(2)}`)
      : pr.multiBuyPromotion ? pr.offerDescription || null : null,
    unit: u?.price != null ? toStdUnitPrice(u.price, `${u.ofMeasureQuantity || 1}${u.ofMeasureUnits || ''}`) : null,
    cat: category,
    img: r.imageUris?.[0]?.uri ? IMG + r.imageUris[0].uri : null,
    barcode: null, // Coles' listing data has no barcode
    hsr: null,
    inStock: r.availability !== false,
    url: `${BASE}/product/${slug}-${r.id}`,
  };
}

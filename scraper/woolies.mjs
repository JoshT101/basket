// Woolworths scraper. Reads the same product data woolworths.com.au loads in your browser,
// one category page (36 products) at a time, and turns it into our standard product shape.
import { CookieJar, fetchJson, fetchPage, sleep, POLITE_MS, toStdUnitPrice, round, rotate } from './lib.mjs';

const BASE = 'https://www.woolworths.com.au';

// Big non-grocery departments with tens of thousands of marketplace items. Skipped.
const SKIP = new Set(['specialsgroup', '1_A363395', '1_DEA3ED5', '1_B863F57']);
const THEMED = new Set(['Christmas', 'Easter', 'Halloween', 'Back to School', 'Lunch Box', 'Dinner', 'Healthylife', 'Container Bonus Credits']);

export async function scrapeWoolies({ quick = false, log = console.log, deadline = Infinity } = {}) {
  const jar = new CookieJar();
  // Load the homepage first so we hold the same cookies a normal visitor gets.
  const home = await fetchPage(BASE);
  jar.take(home);

  const headers = { Origin: BASE, Referer: `${BASE}/shop/browse/fruit-veg` };
  const cats = (await fetchJson(`${BASE}/apis/ui/PiesCategoriesWithSpecials`, { headers }, jar)).Categories
    // Themed aisles ('Christmas', 'Lunch Box') only repeat products from real aisles, so they're skipped.
    .filter((c) => !SKIP.has(c.NodeId) && c.Description !== 'Front of Store' && !THEMED.has(c.Description));

  const products = new Map();
  let partial = false;
  for (const cat of quick ? cats.slice(0, 3) : rotate(cats)) {
    if (Date.now() > deadline) { partial = true; break; }
    const started = Date.now();
    for (let page = 1; ; page++) {
      const body = {
        categoryId: cat.NodeId, pageNumber: page, pageSize: 36, sortType: 'Name',
        url: `/shop/browse/${cat.UrlFriendlyName}`, location: `/shop/browse/${cat.UrlFriendlyName}`,
        formatObject: JSON.stringify({ name: cat.Description }),
        isSpecial: false, isBundle: false, isMobile: false, isHideEverydayMarketProducts: true,
        filters: [], token: '', gpBoost: 0, isHideUnavailableProducts: false,
        enableAdReRanking: false, groupEdmVariants: true, categoryVersion: 'v2',
      };
      const data = await fetchJson(`${BASE}/apis/ui/browse/category`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }, jar);
      for (const bundle of data.Bundles ?? []) {
        for (const p of bundle.Products ?? []) {
          if (p.IsMarketProduct) continue;
          const item = toProduct(p, cat.Description);
          // Seasonal or themed aisles ('Christmas', 'Lunch Box') repeat products from real aisles.
          // A product keeps its real aisle once it has one.
          const had = item && products.get(item.id);
          if (item && (!had || (THEMED.has(had.cat) && !THEMED.has(item.cat)))) products.set(item.id, item);
        }
      }
      const done = page * 36 >= (data.TotalRecordCount ?? 0) || !(data.Bundles?.length);
      await sleep(POLITE_MS);
      if (done || (quick && page >= 2) || Date.now() > deadline) break;
    }
    log(`woolies: ${cat.Description} in ${Math.round((Date.now() - started) / 1000)}s`);
  }
  const items = [...products.values()];
  items.partial = partial;
  return items;
}

function toProduct(p, category) {
  const price = p.Price ?? (p.IsInStock ? null : p.WasPrice);
  if (price == null) return null;
  const onSpecial = Boolean(p.IsOnSpecial && p.WasPrice > p.Price);
  const attrs = p.AdditionalAttributes || {};
  return {
    id: `w${p.Stockcode}`,
    store: 'woolies',
    name: (p.DisplayName || p.Name || '').trim(),
    brand: (p.Brand || attrs.brand || '').trim(),
    size: p.PackageSize || '',
    price: round(price),
    was: onSpecial ? round(p.WasPrice) : null,
    deal: p.IsHalfPrice ? '1/2 price' : onSpecial ? `Save $${(p.WasPrice - p.Price).toFixed(2)}` : null,
    unit: p.HasCupPrice ? toStdUnitPrice(p.CupPrice, p.CupMeasure) : null,
    cat: category,
    img: p.MediumImageFile || p.SmallImageFile || null,
    barcode: p.Barcode || null,
    hsr: Number(attrs.healthstarrating) || null,
    inStock: p.IsInStock !== false,
    url: `https://www.woolworths.com.au/shop/productdetails/${p.Stockcode}/${p.UrlFriendlyName}`,
  };
}

// Basket: Woolworths, Coles, ALDI and IGA prices for a few friends.
// Loads data/products.json (built daily by scraper/build.mjs), searches it in the browser,
// and keeps your list and watchlist on this phone (localStorage). Nothing is sent anywhere.

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const AUD = new Intl.NumberFormat('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n) => (n == null ? '' : '$' + AUD.format(n));
const shortDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Column order of each product row in products.json (must match scraper/build.mjs).
const ID = 0, NAME = 1, BRAND = 2, SIZE = 3, PRICE = 4, WAS = 5, DEAL = 6, UPRICE = 7, UPER = 8, CAT = 9,
  HSR = 10, STOCK = 11, GROUP = 12, FAKE = 13, TIMING = 14, ASOF = 15, IMGURL = 16;

// Store order is also the order prices are listed in.
const STORES = {
  woolies: { name: 'Woolworths', mark: 'W', prefix: 'w' },
  coles: { name: 'Coles', mark: 'C', prefix: 'c' },
  aldi: { name: 'ALDI', mark: 'A', prefix: 'a' },
  iga: { name: 'IGA', mark: 'I', prefix: 'i' },
};
const STORE_KEYS = Object.keys(STORES);
const BY_PREFIX = Object.fromEntries(STORE_KEYS.map((k) => [STORES[k].prefix, k]));
const storeOf = (row) => BY_PREFIX[row[ID][0]];

// ---------- data ----------
let db = null;
let items = [];           // one per real-world product: { key, rows: { woolies, coles, ... }, main, name, low, text, cat }
const itemOf = new Map(); // product id or group id -> item

async function load() {
  showSkeleton($('#results'));
  const res = await fetch('data/products.json', { cache: 'no-cache' });
  db = await res.json();
  // Rows sharing a group id are the same product at different stores.
  const groups = new Map();
  for (const r of db.rows) (groups.get(r[GROUP]) ?? groups.set(r[GROUP], {}).get(r[GROUP]))[storeOf(r)] = r;
  for (const [key, rows] of groups) {
    const list = STORE_KEYS.map((s) => rows[s]).filter(Boolean);
    const main = list[0];
    const it = {
      key, rows, main, cat: main[CAT],
      name: cleanName(main).toLowerCase(),
      low: Math.min(...list.map((x) => x[PRICE])),
      count: list.length,
      text: list.map((x) => `${x[NAME]} ${x[BRAND]}`).join(' ').toLowerCase(),
    };
    items.push(it);
    itemOf.set(key, it);
    for (const r of list) itemOf.set(r[ID], it);
  }
  $('#updated').textContent = 'Prices from ' + new Date(db.updated + 'T12:00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
  renderStoresButton();
  renderSearch();
  renderSpecials();
  renderList();
  importSharedList();
}

// ---------- helpers for an item's prices ----------
// A price older than two days (second-hand data, or a store we couldn't reach today) is shown faint
// with its date, and never counts as the cheapest or goes into totals while a current price exists.
// Old specials are the risk: a half price that has since ended can linger in second-hand data.
const stale = (r) => r[ASOF] && (Date.parse(db.updated) - Date.parse(r[ASOF])) / 864e5 > 2;
// My stores: the stores this person shops at (saved on the phone). Everything compares only these.
const MY_KEY = 'basket.stores.v1';
let myStores = new Set(JSON.parse(localStorage.getItem(MY_KEY) || 'null') || STORE_KEYS);
const myKeys = () => STORE_KEYS.filter((s) => myStores.has(s));
const allRowsOf = (it) => STORE_KEYS.map((s) => it.rows[s]).filter(Boolean);
const rowsOf = (it) => myKeys().map((s) => it.rows[s]).filter(Boolean);
const countOf = (it) => rowsOf(it).length;
const inStock = (it) => rowsOf(it).filter((r) => r[STOCK]);
// The prices we trust for comparing: current ones, or old ones only when nothing current exists.
const trusted = (it) => { const all = inStock(it), fresh = all.filter((r) => !stale(r)); return fresh.length ? fresh : all; };
const cheapest = (it) => [...trusted(it)].sort((a, b) => a[PRICE] - b[PRICE])[0] || rowsOf(it)[0] || it.main;
const lowOf = (it) => cheapest(it)[PRICE];
// Cheapest price per kg / L / each across my stores, as text ('$1.70 / L'), or ''.
function unitText(it) {
  const r = trusted(it).filter((x) => x[UPRICE] != null).sort((a, b) => a[UPRICE] - b[UPRICE])[0];
  return r ? `${money(r[UPRICE])} / ${r[UPER] === 'ea' ? 'each' : r[UPER]}` : '';
}
// The single cheapest trusted store, or null when it ties with another (no 'winner' to bold).
function winner(it) {
  const s = [...trusted(it)].sort((a, b) => a[PRICE] - b[PRICE]);
  if (s.length < 2 || s[0][PRICE] === s[1][PRICE]) return null;
  return s[0];
}

// Name without the pack size on the end (the size shows underneath).
function cleanName(r) {
  const n = r[NAME];
  return r[SIZE] && n.toLowerCase().endsWith(r[SIZE].toLowerCase()) ? n.slice(0, -r[SIZE].length).trim() : n;
}

// Pictures: Woolworths blocks its images on other sites, so use another store's picture where we have one.
function imgOf(it) {
  const { coles, aldi, iga } = it.rows;
  if (coles) return `https://cdn.productimages.coles.com.au/productimages/${coles[ID][1]}/${coles[ID].slice(1)}.jpg`;
  return (aldi || iga)?.[IMGURL] || '';
}
const thumb = (it, lazy = true) => `<span class="thumbw">${imgOf(it) ? `<img${lazy ? ' loading="lazy"' : ''} alt="" src="${esc(imgOf(it))}" onerror="this.remove()">` : ''}</span>`;
const mark = (s) => `<i class="mk ${s}" aria-label="${STORES[s].name}">${STORES[s].mark}</i>`;

function storeUrl(r) {
  const id = r[ID].slice(1), slug = r[NAME].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  switch (storeOf(r)) {
    case 'woolies': return `https://www.woolworths.com.au/shop/productdetails/${id}`;
    case 'coles': return `https://www.coles.com.au/product/${slug}-${id}`;
    case 'aldi': return `https://www.aldi.com.au/product/${slug}-${id}`;
    default: return `https://www.igashop.com.au/product/${slug}-${id}`;
  }
}


// The shelf row (picked 01-12-2026 from three prototypes): bigger photo, the cheapest price large with
// its store and the next cheapest underneath, and an Add button that becomes a stepper.
// opts.r features a particular store's price (Specials shows the store that's on special);
// opts.note replaces the 'next cheapest' line (the watchlist shows 'Down $0.50').
const dealText = (r) => (r[DEAL] === '1/2 price' ? '½ price' : `Save ${money(r[WAS] - r[PRICE])}`);

function controlHtml(it) {
  const e = inList(it.key);
  if (e) return `<span class="ctl qty"><button data-a="minus" aria-label="One less"><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button><output>${e.n}</output><button data-a="plus" aria-label="One more"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button></span>`;
  return `<button class="ctl addPill" data-a="plus"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add</button>`;
}

function rowHtml(it, opts = {}) {
  const r = opts.r || cheapest(it), s = storeOf(r);
  // A real tie: two or more current prices equal at the bottom (old second-hand prices don't count).
  const tr = [...trusted(it)].sort((a, b) => a[PRICE] - b[PRICE]);
  const tie = !opts.r && tr.length > 1 && tr[0][PRICE] === tr[1][PRICE];
  // Next cheapest elsewhere, so the comparison is still on the row.
  const next = trusted(it).filter((x) => x !== r).sort((a, b) => a[PRICE] - b[PRICE])[0];
  const where = tie ? 'Same price at several' : STORES[s].name;
  const line = opts.note ?? (next ? `next ${money(next[PRICE])} at ${STORES[storeOf(next)].name}` : '');
  const old = stale(r) ? ` · ${shortDate(r[ASOF])}` : '';
  return `<article class="row" data-k="${esc(it.key)}" tabindex="0">
    ${thumb(it)}
    <div class="info">
      <span class="t">${esc(cleanName(it.main))}</span>
      <small>${esc([it.main[SIZE], unitText(it)].filter(Boolean).join(' · '))}</small>
      <div class="bottom">
        <div class="buy">
          ${r[WAS] && !stale(r) ? `<span class="badge">${dealText(r)}</span>` : ''}
          <span class="big${stale(r) ? ' old' : ''}">${money(r[PRICE])}${r[WAS] ? `<s>${money(r[WAS])}</s>` : ''}</span>
          <span class="sub">${tie ? '' : mark(s)}${esc(where + old)}${line ? ` · ${esc(line)}` : ''}</span>
        </div>
        ${controlHtml(it)}
      </div>
    </div>
  </article>`;
}

// Taps inside any list of rows: Add / stepper buttons change the list in place, anything else opens
// the product. Returns true when it handled the tap.
async function rowTap(e) {
  const a = e.target.closest('[data-a]');
  const row = e.target.closest('.row');
  if (!row) return false;
  const it = itemOf.get(row.dataset.k);
  if (a) {
    const entry = inList(it.key);
    if (a.dataset.a === 'plus') {
      addToList(it.key);
      if (!entry) toast(`Added ${cleanName(it.main)}`);
    } else if (entry.n > 1) { entry.n--; saveList(); }
    else {
      if (!(await confirmBox('Remove from list?', cleanName(it.main), 'Remove'))) return true;
      list = list.filter((x) => x !== entry); saveList();
    }
    // Update every row showing this product (it can be on screen twice, e.g. 'Yours' and below).
    document.querySelectorAll(`.row[data-k="${CSS.escape(it.key)}"] .ctl`).forEach((c) => { c.outerHTML = controlHtml(it); });
    return true;
  }
  openSheet(row.dataset.k);
  return true;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches?.('.row')) openSheet(e.target.dataset.k);
});

function showSkeleton(el) { el.innerHTML = '<div class="sk"><i></i><i></i><i></i></div>'.repeat(7); }

// Renders a long list 50 rows at a time, with a 'Show more' button.
function pagedList(el, list, sub) {
  let shown = 0;
  const more = () => {
    const next = list.slice(shown, shown + 50);
    shown += next.length;
    $('.more', el)?.remove();
    el.insertAdjacentHTML('beforeend', next.map((it) => rowHtml(it, sub?.(it) || {})).join('') +
      (shown < list.length ? `<button class="more">Show more (${list.length - shown})</button>` : ''));
  };
  el.innerHTML = '';
  el.onclick = (e) => {
    if (e.target.closest('.more')) return more();
    rowTap(e);
  };
  more();
}

// Aisles: each store names its categories differently ('Fruit & Veg', 'Fruit & Vegetable'), so they're
// folded into one everyday set for browsing and for the Specials chips.
const AISLES = [
  ['Fruit & veg', /fruit|veg/i], ['Meat & seafood', /meat|poultry|seafood/i], ['Dairy & eggs', /dairy|egg/i],
  ['Bakery', /bakery/i], ['Deli', /^deli/i], ['Pantry', /pantry|international/i], ['Freezer', /freez|frozen/i],
  ['Snacks', /snack|confection/i], ['Drinks', /^drinks/i], ['Health & beauty', /health|beauty|personal/i],
  ['Household', /household|cleaning/i], ['Baby', /^baby/i], ['Pet', /^pet/i],
];
let catAisle = null; // db.cats index -> AISLES index (or -1)
const aisleOf = (catIdx) => {
  catAisle ??= db.cats.map((c) => AISLES.findIndex(([, re]) => re.test(c)));
  return catAisle[catIdx];
};

// Fresh aisles: a plain 'milk' or 'bread' usually means the everyday fresh one.
const FRESH = /fruit|veg|dairy|egg|bakery|meat|poultry|seafood|deli/i;

// ---------- search ----------
const q = $('#q');
let searchTimer;
q.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderSearch, 120); });
$('#sortSel').addEventListener('change', renderSearch);

// Ranked matches for a search, best first. Also used by 'Paste a list'.
function findItems(text) {
  const terms = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const last = terms[terms.length - 1];
  const word = new RegExp('\\b' + last.replace(/[^a-z0-9]/g, ''));
  // The whole last word, at the very end ('white bread', not 'crispbreads').
  const endWord = new RegExp('\\b' + last.replace(/[^a-z0-9]/g, '') + 's?$');
  const hits = [];
  for (const it of items) {
    if (!countOf(it) || !terms.every((t) => it.text.includes(t))) continue;
    // Names ending with the search word first (grocery names end with the thing itself: 'Full Cream Milk',
    // not 'Milk Chocolate Bar'), weighed against how many stores sell it (the everyday version of a thing),
    // then shorter names. Checked: 'milk' gives milk, 'tim tam original' gives the 200g pack at 4 stores.
    const n = it.name;
    const tier = endWord.test(n) ? 0 : word.test(n) ? 1 : 2;
    const fresh = FRESH.test(db.cats[it.cat] || '') ? -150 : 0; // a nudge towards the everyday fresh one
    const score = tier * 500 + (4 - countOf(it)) * 300 + fresh + n.length;
    hits.push([score, lowOf(it), it]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return hits.map((h) => h[2]);
}

// Aisle chips: the aisles this search's results come from, most common first. Tapping one filters.
let aisle = null, lastQuery = '', browse = null; // browse: an AISLES index opened from the home screen
$('#chips').addEventListener('click', (e) => {
  const c = e.target.closest('.chip'); if (!c) return;
  if (c.dataset.back != null) { browse = null; renderSearch(); return; }
  aisle = c.dataset.cat === '' ? null : Number(c.dataset.cat);
  renderSearch();
});

// Browse an aisle: everything in it at my stores, the everyday ones (sold at more stores) first.
function renderBrowse(el) {
  $('#sortWrap').hidden = false;
  $('#chips').innerHTML = `<button class="chip" data-back aria-label="Back to all aisles"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>Aisles</button><button class="chip on">${esc(AISLES[browse][0])}</button>`;
  let hits = items.filter((it) => countOf(it) && aisleOf(it.cat) === browse)
    .sort((a, b) => countOf(b) - countOf(a) || a.name.length - b.name.length);
  const sort = $('#sortSel').value;
  if (sort === 'price') hits.sort((a, b) => lowOf(a) - lowOf(b));
  if (sort === 'unit') {
    const up = (it) => Math.min(...trusted(it).filter((r) => r[UPRICE] != null).map((r) => r[UPRICE]), Infinity);
    hits.sort((a, b) => up(a) - up(b));
  }
  pagedList(el, hits);
}

function renderSearch() {
  const el = $('#results');
  $('#sortWrap').hidden = !q.value.trim();
  if (!q.value.trim()) return browse != null ? renderBrowse(el) : renderHome(el);
  browse = null;
  if (q.value.trim() !== lastQuery) { aisle = null; lastQuery = q.value.trim(); }
  let hits = findItems(q.value);
  const counts = new Map();
  for (const it of hits) if (db.cats[it.cat] !== 'Other') counts.set(it.cat, (counts.get(it.cat) || 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c]) => c);
  $('#chips').innerHTML = top.length > 1 ? [`<button class="chip${aisle == null ? ' on' : ''}" data-cat="">All</button>`,
    ...top.map((c) => `<button class="chip${aisle === c ? ' on' : ''}" data-cat="${c}">${esc(db.cats[c])}</button>`)].join('') : '';
  if (aisle != null) hits = hits.filter((it) => it.cat === aisle);
  const sort = $('#sortSel').value;
  if (sort === 'price') hits = [...hits].sort((a, b) => lowOf(a) - lowOf(b));
  if (sort === 'unit') {
    // Per kg / L / each, only comparing like with like: items without a unit price go last.
    const up = (it) => Math.min(...trusted(it).filter((r) => r[UPRICE] != null).map((r) => r[UPRICE]), Infinity);
    hits = [...hits].sort((a, b) => up(a) - up(b));
  }
  if (!hits.length) {
    el.onclick = null;
    el.innerHTML = `<div class="empty"><b>Nothing found for '${esc(q.value.trim())}'</b>Try one word, like a brand or 'yoghurt'.</div>`;
    return;
  }
  pagedList(el, hits);
}

// Search home: your watchlist (with what changed since you last looked), then what's in the data.
// Each aisle tile shows a typical product: the best match with a photo for an everyday word.
const AISLE_PHOTO = ['bananas', 'chicken breast fillets', 'full cream milk', 'white bread', 'shaved ham', 'spaghetti',
  'frozen peas', 'potato chips', 'cola', 'toothpaste', 'toilet paper', 'nappies', 'dry dog food'];
const aislePics = new Map();
function aisleImage(i) {
  if (!aislePics.has(i)) aislePics.set(i, findItems(AISLE_PHOTO[i]).find((it) => imgOf(it)) || null);
  return aislePics.get(i);
}

// Search home: what's changed on your watchlist, this week's half-price specials, and the aisles.
function renderHome(el) {
  const watched = watch.map((w) => [w, itemOf.get(w.k)]).filter(([, it]) => it && countOf(it));
  const credit = '<p class="credit">ALDI prices, some Coles prices and past price history come from <a href="https://github.com/d-plenty/restock-prices" target="_blank" rel="noopener">Restock</a>, an open-source price project.</p>';
  const changeOf = (w, it) => {
    const now = cheapest(it)[PRICE];
    if (w.seen == null || now === w.seen) return '';
    return now < w.seen ? `Down ${money(w.seen - now)}` : `Up ${money(now - w.seen)}`;
  };

  // Half price this week: current (not second-hand) half-price specials at my stores, everyday items first.
  const since = weekStart(), seen = new Set(), half = [];
  for (const r of db.rows) {
    if (!r[WAS] || !r[STOCK] || stale(r) || !myStores.has(storeOf(r)) || r[PRICE] > r[WAS] * 0.51) continue;
    const it = itemOf.get(r[ID]);
    if (seen.has(it.key)) continue;
    seen.add(it.key); half.push([it, r]);
  }
  half.sort((a, b) => countOf(b[0]) - countOf(a[0]) || (imgOf(b[0]) ? 1 : 0) - (imgOf(a[0]) ? 1 : 0));
  const card = ([it, r]) => `<article class="row card" data-k="${esc(it.key)}" tabindex="0">
      ${thumb(it)}
      <span class="badge">½ price</span>
      <span class="big">${money(r[PRICE])}<s>${money(r[WAS])}</s></span>
      <span class="t">${esc(cleanName(it.main))}</span>
      <span class="sub">${mark(storeOf(r))}${esc(STORES[storeOf(r)].name)}</span>
      ${controlHtml(it)}
    </article>`;

  // Aisle tiles, each with a photo from one of its everyday products.
  const tiles = AISLES.map(([label], i) => {
    const pick = aisleImage(i);
    if (!items.some((it) => aisleOf(it.cat) === i && countOf(it))) return '';
    return `<button class="aisle" data-aisle="${i}">${pick ? thumb(pick) : '<span class="thumbw"></span>'}<span>${label}</span></button>`;
  }).join('');

  el.innerHTML =
    (watched.length ? `<h2 class="sect">Watching</h2>${watched.map(([w, it]) => rowHtml(it, { note: changeOf(w, it) || undefined })).join('')}` : '') +
    (half.length ? `<h2 class="sect">Half price this week<button class="seeAll" data-see="half">See all</button></h2><div class="strip">${half.slice(0, 12).map(card).join('')}</div>` : '') +
    `<h2 class="sect">Browse aisles</h2><div class="aisles">${tiles}</div>` + credit;
  el.onclick = (e) => {
    const a = e.target.closest('.aisle');
    if (a) { browse = Number(a.dataset.aisle); aisle = null; scrollTo(0, 0); renderSearch(); return; }
    if (e.target.closest('[data-see]')) { specHalf = true; showTab('specials'); renderSpecials(); return; }
    rowTap(e);
  };
  // Seen now: next visit shows changes from today's prices.
  for (const [w, it] of watched) w.seenNext = cheapest(it)[PRICE];
}
// Remember watched prices when the app is left, so 'Down $0.50' means since your last visit.
addEventListener('pagehide', () => {
  let changed = false;
  for (const w of watch) if (w.seenNext != null) { w.seen = w.seenNext; delete w.seenNext; changed = true; }
  if (changed) localStorage.setItem(WATCH_KEY, JSON.stringify(watch));
});

// ---------- watchlist (saved on this phone) ----------
const WATCH_KEY = 'basket.watch.v1';
let watch = JSON.parse(localStorage.getItem(WATCH_KEY) || '[]'); // [{ k, seen }]
const watching = (k) => watch.some((w) => w.k === k);
function toggleWatch(k) {
  if (watching(k)) watch = watch.filter((w) => w.k !== k);
  else watch.push({ k, seen: cheapest(itemOf.get(k))[PRICE] });
  localStorage.setItem(WATCH_KEY, JSON.stringify(watch));
  if (!q.value.trim()) renderSearch();
}

// ---------- specials ----------
let specStore = '', specAisle = null, specHalf = false;
$('#specStores').addEventListener('click', (e) => {
  const c = e.target.closest('.chip'); if (!c) return;
  if (c.dataset.half != null) specHalf = !specHalf; else specStore = c.dataset.store;
  renderSpecials();
});
$('#specAisles').addEventListener('click', (e) => {
  const c = e.target.closest('.chip'); if (!c) return;
  specAisle = c.dataset.aisle === '' ? null : Number(c.dataset.aisle);
  renderSpecials();
});

// Woolworths and Coles specials change every Wednesday. An old special recorded before the latest
// Wednesday may have ended, so it isn't listed.
function weekStart() {
  const d = new Date(db.updated + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 4) % 7)); // back to Wednesday
  return d.toISOString().slice(0, 10);
}

function renderSpecials() {
  if (specStore && !myStores.has(specStore)) specStore = '';
  const store = specStore, half = specHalf;
  const since = weekStart();
  // Store chips (my stores only) with Half price at the end, then aisle chips for aisles that have specials.
  $('#specStores').innerHTML = [`<button class="chip${store ? '' : ' on'}" data-store="">All stores</button>`,
    ...myKeys().map((s) => `<button class="chip${store === s ? ' on' : ''}" data-store="${s}">${mark(s)}${STORES[s].name}</button>`),
    `<button class="chip${half ? ' on' : ''}" data-half aria-pressed="${half}">½ price</button>`].join('');
  const aisleCounts = new Map();
  // Things this person cares about: on the list, watched, or bought before.
  const mine = new Set([...list.map((x) => x.k), ...watch.map((w) => w.k), ...Object.keys(bought)].filter(Boolean).map((k) => itemOf.get(k)?.key));
  const all = [], yours = [];
  for (const r of db.rows) {
    if (!r[WAS] || !r[STOCK] || !myStores.has(storeOf(r))) continue;
    if (stale(r) && r[ASOF] < since) continue;
    if (store && storeOf(r) !== store) continue;
    const off = (r[WAS] - r[PRICE]) / r[WAS];
    if (half && off < 0.49) continue;
    const ai = aisleOf(r[CAT]);
    aisleCounts.set(ai, (aisleCounts.get(ai) || 0) + 1);
    if (specAisle != null && ai !== specAisle) continue;
    (mine.has(itemOf.get(r[ID])?.key) ? yours : all).push([off, r]);
  }
  all.sort((a, b) => b[0] - a[0]);
  yours.sort((a, b) => b[0] - a[0]);
  $('#specAisles').innerHTML = [`<button class="chip${specAisle == null ? ' on' : ''}" data-aisle="">Every aisle</button>`,
    ...AISLES.map(([label], i) => aisleCounts.get(i) ? `<button class="chip${specAisle === i ? ' on' : ''}" data-aisle="${i}">${label}</button>` : '').filter(Boolean)].join('');
  $('#specialsMeta').textContent = `${(all.length + yours.length).toLocaleString('en-AU')} on special`;
  // The row features the store with the special; the line underneath says how good it is.
  const sub = (it) => {
    const r = it._r;
    const off = Math.round(((r[WAS] - r[PRICE]) / r[WAS]) * 100);
    return { r, note: `${off}% off${r[FAKE] ? ' · was-price looks inflated' : ''}` };
  };
  // Each special shows as its item (so you still see other stores' prices), saving underneath.
  const asItems = (l) => l.map(([, r]) => ({ ...itemOf.get(r[ID]), _r: r }));
  const mineEl = $('#specialsMine');
  mineEl.innerHTML = yours.length ? `<h2 class="sect">Yours</h2>${asItems(yours).map((it) => rowHtml(it, sub(it))).join('')}<h2 class="sect">Everything else</h2>` : '';
  mineEl.onclick = rowTap;
  const el = $('#specials');
  if (!all.length) { el.onclick = null; el.innerHTML = yours.length ? '' : '<div class="empty"><b>No specials here</b>Try another store or aisle.</div>'; return; }
  pagedList(el, asItems(all), sub);
}

// ---------- list (saved on this phone) ----------
const LIST_KEY = 'basket.list.v1';
// Entries: { k, n, done } for a product, or { t, n, done } for a plain typed item with no product yet.
let list = JSON.parse(localStorage.getItem(LIST_KEY) || '[]');
let listView = 'one';
let planKey = null; // which shop plan the person picked ('coles' or 'coles+aldi'); null = the suggested one

// Bought before: every item ticked off, with how often, for 'Buy again' and 'Yours' specials.
const BOUGHT_KEY = 'basket.bought.v1';
let bought = JSON.parse(localStorage.getItem(BOUGHT_KEY) || '{}'); // { itemKey: { n, last } }
function noteBought(k) {
  const e = (bought[k] ??= { n: 0, last: '' });
  e.n++; e.last = db.updated;
  localStorage.setItem(BOUGHT_KEY, JSON.stringify(bought));
}
const saveList = () => {
  localStorage.setItem(LIST_KEY, JSON.stringify(list));
  renderList();
  // Keep Add buttons on other screens in step with the list.
  document.querySelectorAll('.row .ctl').forEach((c) => { const it = itemOf.get(c.closest('.row').dataset.k); if (it) c.outerHTML = controlHtml(it); });
};
// List entries are keyed by item (group) so they survive a product moving between groups less often.
const inList = (k) => { const it = itemOf.get(k); return it && list.find((x) => itemOf.get(x.k) === it); };

function addToList(k, n = 1) {
  const e = inList(k);
  if (e) e.n += n; else list.push({ k: itemOf.get(k)?.key ?? k, n, done: false });
  // Picked a product for a typed item: it replaces the typed one.
  if (replacing) { list = list.filter((x) => x !== replacing); replacing = null; }
  saveList();
}
let replacing = null;

// ---------- quick add: type in the List tab ----------
const addQ = $('#addQ'), sugg = $('#addSugg');
let addTimer, addOptions = [];
addQ.addEventListener('input', () => { clearTimeout(addTimer); addTimer = setTimeout(showSuggestions, 100); });
function showSuggestions() {
  const text = addQ.value.trim();
  if (!text) { sugg.innerHTML = ''; addOptions = []; return; }
  // Same picks as Paste a list: everyday fresh items first, then the best matches.
  const hits = findItems(text);
  const fresh = hits.filter((it) => FRESH.test(db.cats[it.cat] || ''));
  addOptions = [...new Set([...fresh.slice(0, 2), ...hits])].slice(0, 5);
  sugg.innerHTML = addOptions.map((it, i) => {
    const b = cheapest(it);
    return `<button class="sg" data-i="${i}"><span class="nm"><span class="t">${esc(cleanName(it.main))}</span><small>${esc(it.main[SIZE])}</small></span><span class="price">${money(b[PRICE])}${mark(storeOf(b))}</span></button>`;
  }).join('') + `<button class="sg plain" data-i="-1"><span class="nm"><span class="t">Add '${esc(text)}'</span></span></button>`;
}
sugg.addEventListener('click', (e) => {
  const b = e.target.closest('.sg'); if (!b) return;
  addChosen(Number(b.dataset.i));
});
// Enter adds the top match; the field stays open for the next item.
$('#addForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (addQ.value.trim()) { showSuggestions(); addChosen(addOptions.length ? 0 : -1); }
});
function addChosen(i) {
  const text = addQ.value.trim();
  if (i >= 0) { addToList(addOptions[i].key); toast(`Added ${cleanName(addOptions[i].main)}`); }
  else { list.push({ t: text, n: 1, done: false }); saveList(); toast(`Added ${text}`); }
  addQ.value = ''; sugg.innerHTML = ''; addOptions = [];
  addQ.focus();
}

$('#viewSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  listView = b.dataset.v;
  $('#viewSeg').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  placeThumb($('#viewSeg'));
  renderList();
});

// The cheapest way to buy the list from a set of shops: each item from whichever of those shops has it
// cheapest (current prices first). Returns { total, missing, pick: Map(entry -> row) }.
function costAt(stores, entries) {
  let total = 0, missing = 0;
  const pick = new Map();
  for (const x of entries) {
    const it = itemOf.get(x.k);
    const avail = stores.map((s) => it.rows[s]).filter((r) => r?.[STOCK]);
    const fresh = avail.filter((r) => !stale(r));
    const r = (fresh.length ? fresh : avail).sort((a, b) => a[PRICE] - b[PRICE])[0];
    if (r) { total += r[PRICE] * x.n; pick.set(x, r); } else missing++;
  }
  return { total, missing, pick };
}

// Shop plans: the best single shop, the best pair, and (if it's worth it) every shop.
// Nobody visits four shops to save $3, so the extra trips only show when they save at least $1.
function shopPlans(entries) {
  const keys = myKeys();
  const better = (a, b) => a.missing - b.missing || a.total - b.total;
  const singles = keys.map((s) => ({ key: s, stores: [s], ...costAt([s], entries) })).sort(better);
  const pairs = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    pairs.push({ key: `${keys[i]}+${keys[j]}`, stores: [keys[i], keys[j]], ...costAt([keys[i], keys[j]], entries) });
  }
  pairs.sort(better);
  const plans = [];
  if (singles[0]) plans.push({ ...singles[0], label: 'One shop' });
  const pair = pairs[0];
  if (pair && (pair.missing < singles[0].missing || singles[0].total - pair.total >= 1)) plans.push({ ...pair, label: 'Two shops' });
  if (keys.length > 2) {
    const every = { key: keys.join('+'), stores: keys, ...costAt(keys, entries), label: 'Every shop' };
    const used = new Set([...every.pick.values()].map(storeOf)).size;
    const prev = plans[plans.length - 1];
    if (used > 2 && (every.missing < prev.missing || prev.total - every.total >= 1)) plans.push(every);
  }
  return { plans, singles };
}

function renderList() {
  const all = list.filter((x) => x.t || itemOf.has(x.k));
  const live = all.filter((x) => !x.t); // products, with prices
  const typed = all.filter((x) => x.t); // typed items without a product yet
  const count = all.filter((x) => !x.done).length;
  $('#listCount').textContent = count || '';
  $('#listMeta').textContent = all.length ? `${count} to get` : '';
  $('#listActs').hidden = !all.length;
  $('#newShopBtn').hidden = !all.some((x) => x.done);
  $('#viewSeg').hidden = !live.length;
  renderBuyAgain();
  if (!all.length) {
    $('#totals').innerHTML = '';
    $('#listItems').innerHTML = '<div class="empty"><b>Your list is empty</b></div>';
    return;
  }

  // 1. Shop plans. The picked plan decides where each item comes from, here and in 'By store'.
  const { plans, singles } = shopPlans(live);
  const plan = plans.find((p) => p.key === planKey) || singles.find((p) => p.key === planKey) || plans[plans.length > 1 ? 1 : 0];
  const names = (p) => p.stores.map((s) => STORES[s].name).join(' + ');
  const one = plans[0];
  const noPrice = typed.length ? `${plural(typed.length, 'item')} without a price` : '';
  const planRow = (p) => {
    const save = p !== one && one.total - p.total >= 0.5 ? `<span class="save">Saves ${money(one.total - p.total)}</span>` : '';
    const notes = [p.missing ? `${plural(p.missing, 'item')} not stocked` : ''].filter(Boolean).join(' · ');
    return `<button class="tot plan${p === plan ? ' on' : ''}" data-plan="${p.key}" aria-pressed="${p === plan}">
      <span>${p.label}: ${names(p)}${notes ? `<small>${notes}</small>` : ''}</span>${save}<b>${money(p.total)}</b></button>`;
  };
  // Each shop's own total, tucked away (handy when one shop is closest).
  const each = singles.filter((p) => p.missing < live.length).map((p) => `<button class="tot plan small${p === plan ? ' on' : ''}" data-plan="${p.key}" aria-pressed="${p === plan}"><span>${STORES[p.key].name}${p.missing ? `<small>${plural(p.missing, 'item')} not stocked</small>` : ''}</span><b>${money(p.total)}</b></button>`).join('');
  $('#totals').innerHTML = !live.length ? '' : `<div class="totals">${plans.map(planRow).join('')}
    <details class="each"><summary>Each shop</summary>${each}</details></div>${noPrice ? `<p class="chartNote">${noPrice}</p>` : ''}`;

  const stepper = (x) => `<span class="qty"><button data-act="minus" aria-label="One less"><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button><output>${x.n}</output><button data-act="plus" aria-label="One more"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button></span>`;
  const check = (x) => `<button class="check" data-act="tick" aria-label="${x.done ? 'Untick' : 'Tick off'}"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></button>`;
  const li = (x) => {
    // A typed item: tapping it searches for it, and the product picked replaces it.
    if (x.t) return `<div class="li${x.done ? ' done' : ''}" data-i="${list.indexOf(x)}">${check(x)}<span class="thumbw"></span>
      <div class="info"><span class="t" data-act="find">${esc(x.t)}</span><small>No price</small>
        <div class="bottom"><span class="lp"></span>${stepper(x)}</div></div></div>`;
    const it = itemOf.get(x.k), r = plan.pick.get(x);
    const where = !r ? `not at ${names(plan)}` : listView === 'one' && plan.stores.length > 1 ? STORES[storeOf(r)].name : '';
    // Line total, with the price each when there's more than one.
    const lp = r ? `<span class="lp${stale(r) ? ' old' : ''}"><b>${money(r[PRICE] * x.n)}</b>${mark(storeOf(r))}${x.n > 1 ? `<small>${money(r[PRICE])} each</small>` : ''}</span>` : '<span class="lp"></span>';
    return `<div class="li${x.done ? ' done' : ''}" data-i="${list.indexOf(x)}">
      ${check(x)}${thumb(it)}
      <div class="info"><span class="t" data-act="open">${esc(cleanName(it.main))}</span>
        <small>${esc([it.main[SIZE], where].filter(Boolean).join(' · '))}</small>
        <div class="bottom">${lp}${stepper(x)}</div></div>
    </div>`;
  };
  const todo = live.filter((x) => !x.done), done = all.filter((x) => x.done);
  const todoTyped = typed.filter((x) => !x.done);
  let html = '';
  if (listView === 'store') {
    // Split by store: each item under the shop the picked plan buys it from.
    for (const s of plan.stores) {
      const here = todo.filter((x) => plan.pick.get(x) && storeOf(plan.pick.get(x)) === s);
      if (!here.length) continue;
      const sub = here.reduce((n, x) => n + plan.pick.get(x)[PRICE] * x.n, 0);
      html += `<h2 class="sect">${mark(s)}${STORES[s].name}<span>${money(sub)}</span></h2>${here.map(li).join('')}`;
    }
    const nowhere = todo.filter((x) => !plan.pick.get(x));
    if (nowhere.length) html += `<h2 class="sect">Not at these shops</h2>${nowhere.map(li).join('')}`;
    if (todoTyped.length) html += `<h2 class="sect">No price</h2>${todoTyped.map(li).join('')}`;
  } else html = [...todo, ...todoTyped].sort((a, b) => list.indexOf(a) - list.indexOf(b)).map(li).join('');
  // Ticked items recede to the bottom.
  if (done.length) html += `<p class="doneHead">In the trolley</p>${done.map(li).join('')}`;
  $('#listItems').innerHTML = html;
}

// Picking a plan (or one shop under 'Each shop') changes where each item comes from.
$('#totals').addEventListener('click', (e) => {
  const b = e.target.closest('[data-plan]'); if (!b) return;
  planKey = b.dataset.plan;
  renderList();
});

// 7. Buy again: things ticked off before that aren't on the list now, most often bought first.
function renderBuyAgain() {
  const onList = new Set(list.map((x) => x.k && itemOf.get(x.k)?.key));
  const again = Object.entries(bought)
    .map(([k, v]) => [itemOf.get(k), v]).filter(([it]) => it && countOf(it) && !onList.has(it.key))
    .sort((a, b) => b[1].n - a[1].n || (b[1].last > a[1].last ? 1 : -1)).slice(0, 8);
  $('#buyAgain').innerHTML = again.length ? `<h2 class="sect">Buy again</h2>${again.map(([it]) => {
    const b = cheapest(it);
    return `<div class="li again">${thumb(it)}
      <div class="info"><span class="t nm" data-k="${esc(it.key)}">${esc(cleanName(it.main))}</span><small>${esc(it.main[SIZE])}</small>
        <div class="bottom"><span class="lp"><b>${money(b[PRICE])}</b>${mark(storeOf(b))}</span>
        <button class="addPill addOne" data-k="${esc(it.key)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add</button></div></div></div>`;
  }).join('')}` : '';
}
$('#buyAgain').addEventListener('click', (e) => {
  const add = e.target.closest('.addOne');
  if (add) { addToList(add.dataset.k); toast(`Added ${cleanName(itemOf.get(add.dataset.k).main)}`); return; }
  const nm = e.target.closest('.nm[data-k]'); if (nm) openSheet(nm.dataset.k);
});

// 3. New shop: untick everything and keep the list, for the same shop next week.
$('#newShopBtn').addEventListener('click', () => {
  for (const x of list) x.done = false;
  saveList();
  toast('Ready for a new shop');
});

$('#listItems').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
  const x = list[Number(e.target.closest('.li').dataset.i)];
  if (act === 'open') return openSheet(x.k);
  if (act === 'find') {
    // Look the typed item up; adding a product from the results replaces it.
    replacing = x;
    q.value = x.t;
    showTab('search');
    renderSearch();
    return;
  }
  if (act === 'tick') { x.done = !x.done; if (x.done && x.k) noteBought(itemOf.get(x.k)?.key ?? x.k); }
  if (act === 'plus') x.n++;
  if (act === 'minus') {
    if (x.n > 1) x.n--;
    else {
      if (!(await confirmBox('Remove from list?', x.t || cleanName(itemOf.get(x.k).main), 'Remove'))) return;
      list = list.filter((y) => y !== x);
    }
  }
  saveList();
});

$('#clearBtn').addEventListener('click', async () => {
  if (await confirmBox('Clear the whole list?', `${plural(list.length, 'item')} will be removed.`, 'Clear list')) {
    list = []; saveList(); toast('List cleared');
  }
});

// Share: the list rides in the link itself (#l=id*qty,id*qty), so friends need no account.
$('#shareBtn').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#l=${list.map((x) => `${x.t ? 't:' + encodeURIComponent(x.t) : x.k}*${x.n}`).join(',')}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Shopping list', url });
    else { await navigator.clipboard.writeText(url); toast('Link copied'); }
  } catch { /* share sheet closed */ }
});

async function importSharedList() {
  const m = location.hash.match(/^#l=(.+)$/); if (!m) return;
  history.replaceState(null, '', location.pathname);
  const incoming = m[1].split(',').map((p) => p.split('*')).filter(([k]) => itemOf.has(k) || k.startsWith('t:'));
  if (!incoming.length) return;
  if (await confirmBox('Add a shared list?', `${plural(incoming.length, 'item')} will be added to your list.`, 'Add items', false)) {
    for (const [k, n] of incoming) {
      if (k.startsWith('t:')) list.push({ t: decodeURIComponent(k.slice(2)), n: Number(n) || 1, done: false });
      else addToList(k, Number(n) || 1);
    }
    saveList();
    showTab('list');
  }
}

// Paste a list: one thing per line or comma, '2 milk' or 'milk x2' for quantities. Each line shows its
// best match with the next few as alternatives, so nothing lands on the list without being seen.
const pasteDlg = $('#paste');
let pasteRows = [];
$('#pasteBtn').addEventListener('click', () => {
  $('#pasteText').value = '';
  $('#pasteReview').innerHTML = '';
  pasteDlg.classList.remove('review');
  $('#pasteGo').textContent = 'Find';
  pasteDlg.showModal();
});
$('#pasteCancel').addEventListener('click', () => pasteDlg.close());
$('#pasteGo').addEventListener('click', () => {
  if (!pasteDlg.classList.contains('review')) {
    // Step 1: find matches for each line.
    const lines = $('#pasteText').value.split(/[\n,]+/).map((l) => l.trim()).filter(Boolean);
    pasteRows = lines.map((line) => {
      const m = line.match(/^(\d+)\s*x?\s+(.+)$/i) || line.match(/^(.+?)\s+x\s*(\d+)$/i);
      const n = m ? Number(/^\d+$/.test(m[1]) ? m[1] : m[2]) : 1;
      const text = m ? (/^\d+$/.test(m[1]) ? m[2] : m[1]) : line;
      // A pasted 'milk' or 'bread' usually means the everyday fresh one, so fresh aisles come first.
      const hits = findItems(text);
      const fresh = hits.filter((it) => FRESH.test(db.cats[it.cat] || ''));
      const options = [...new Set([...fresh.slice(0, 4), ...hits])].slice(0, 8);
      return { text, n, options };
    });
    if (!pasteRows.length) return;
    $('#pasteReview').innerHTML = pasteRows.map((p, i) => `<label class="pr"><span>${esc(p.text)}${p.n > 1 ? ` <small>×${p.n}</small>` : ''}</span>
      <span class="select"><select data-i="${i}">${p.options.map((it) => `<option value="${esc(it.key)}">${esc(cleanName(it.main))} ${esc(it.main[SIZE])} · ${money(cheapest(it)[PRICE])}</option>`).join('')}<option value="">Skip</option></select>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span></label>`).join('');
    pasteDlg.classList.add('review');
    $('#pasteGo').textContent = 'Add to list';
    return;
  }
  // Step 2: add what was chosen.
  let added = 0;
  pasteDlg.querySelectorAll('#pasteReview select').forEach((sel) => {
    if (!sel.value) return;
    addToList(sel.value, pasteRows[Number(sel.dataset.i)].n);
    added++;
  });
  pasteDlg.close();
  toast(`Added ${plural(added, 'item')}`);
});

// ---------- product sheet ----------
const sheet = $('#sheet');
sheet.addEventListener('click', (e) => {
  if (dragged) { dragged = false; return; } // the click that ends a drag isn't a tap
  if (e.target === sheet || e.target.closest('.close')) return sheet.close();
  const swap = e.target.closest('.swap'); if (swap) return openSheet(swap.dataset.k);
  if (e.target.closest('.watchBtn')) { toggleWatch(sheet.dataset.k); fillSheet(sheet.dataset.k); return; }
  const qb = e.target.closest('[data-s]');
  if (qb) sheetQty(qb.dataset.s);
});

// Add / stepper in the sheet: the same as on the rows, and removing the last one asks first.
async function sheetQty(dir) {
  const k = sheet.dataset.k, it = itemOf.get(k), entry = inList(k);
  if (dir === 'plus') { addToList(k); if (!entry) toast('Added to list'); }
  else if (entry.n > 1) { entry.n--; saveList(); }
  else {
    if (!(await confirmBox('Remove from list?', cleanName(it.main), 'Remove'))) return;
    list = list.filter((x) => x !== entry); saveList();
  }
  const keep = sheet.scrollTop;
  fillSheet(k);
  sheet.scrollTop = keep;
}

// Drag the sheet down by its top (photo, handle or heading) to close it. While the finger is down the
// sheet IS the finger (no transition). Dragging up meets resistance instead of a hard stop. On release it
// closes past 30% of its height or on a quick flick (speed measured over the last ~80 ms, not the whole
// drag), else it springs back. Phones only: on wide screens the sheet is a centred card.
let drag = null, dragged = false;
sheet.addEventListener('pointerdown', (e) => {
  if (innerWidth >= 700 || !e.target.closest('.grab, .hero, .shHead') || sheet.scrollTop > 0) return;
  drag = { y: e.clientY, dy: 0, h: sheet.offsetHeight, samples: [[e.timeStamp, 0]] };
  sheet.setAttribute('data-dragging', '');
  sheet.setPointerCapture(e.pointerId);
});
sheet.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const raw = e.clientY - drag.y;
  drag.dy = raw >= 0 ? raw : raw * 0.2; // rubber band upward
  drag.samples.push([e.timeStamp, drag.dy]);
  while (drag.samples.length > 2 && e.timeStamp - drag.samples[0][0] > 80) drag.samples.shift();
  sheet.style.transform = `translateY(${drag.dy}px)`;
});
const endDrag = () => {
  if (!drag) return;
  const [t0, y0] = drag.samples[0], [t1, y1] = drag.samples[drag.samples.length - 1];
  const speed = (y1 - y0) / Math.max(1, t1 - t0); // px per ms, downward positive
  const close = drag.dy > drag.h * 0.3 || (speed > 0.5 && drag.dy > 20);
  dragged = Math.abs(drag.dy) > 4;
  sheet.removeAttribute('data-dragging');
  if (close) {
    // Carry on from where the finger let go, on the sheet curve, then close once it's off screen.
    sheet.style.transform = 'translateY(100%)';
    setTimeout(() => { sheet.close(); sheet.style.transform = ''; }, 320);
  } else {
    // Not far enough: back up, quicker than a full open.
    sheet.style.transition = 'transform .3s cubic-bezier(.32,.72,0,1)';
    sheet.style.transform = '';
    setTimeout(() => { sheet.style.transition = ''; }, 320);
  }
  drag = null;
};
sheet.addEventListener('pointerup', endDrag);
sheet.addEventListener('pointercancel', endDrag);

async function openSheet(k) {
  const it = itemOf.get(k);
  fillSheet(k);
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  // History loads after the sheet is open, so it never delays it.
  const hist = await Promise.all(rowsOf(it).map(async (r) => [storeOf(r), await historyOf(r[ID])]));
  if (sheet.dataset.k === it.key) $('#chart').innerHTML = chartHtml(hist);
}

function fillSheet(k) {
  const it = itemOf.get(k), r = it.main;
  const shown = countOf(it) ? rowsOf(it) : allRowsOf(it); // a scanned product only sold elsewhere still shows
  sheet.dataset.k = it.key;
  const best = winner(it);
  const storeRow = (x) => {
    const s = storeOf(x);
    const unit = x[UPRICE] != null ? `${money(x[UPRICE])} / ${x[UPER] === 'ea' ? 'each' : x[UPER]}` : '';
    const note = !x[STOCK] ? 'Out of stock' : [x[DEAL] ? esc(x[DEAL]) : 'Regular price', stale(x) ? `as of ${shortDate(x[ASOF])}` : ''].filter(Boolean).join(' · ');
    return `<div class="st${x === best ? ' best' : ''}">
      ${mark(s)}
      <span class="who">${STORES[s].name}<small>${note}</small></span>
      <span class="amt">${x[WAS] ? `<s>${money(x[WAS])}</s>` : ''}<b>${money(x[PRICE])}</b><small>${unit}</small></span>
      <a href="${storeUrl(x)}" target="_blank" rel="noopener" aria-label="Open at ${STORES[s].name}">View</a>
    </div>`;
  };
  const chips = [];
  const lead = best || cheapest(it);
  const timing = { good: ['good', 'Good time to buy'], wait: ['wait', 'Wait if you can'], usual: ['usual', 'About its usual price'] }[lead[TIMING]];
  if (timing) chips.push(`<span class="chip ${timing[0]}">${timing[1]}</span>`);
  for (const x of shown) if (x[FAKE]) chips.push(`<span class="chip fake">${STORES[storeOf(x)].name} was-price looks inflated</span>`);
  const hsr = allRowsOf(it).find((x) => x[HSR])?.[HSR];
  if (hsr) chips.push(`<span class="chip usual">${hsr} health stars</span>`);
  const swaps = swapsFor(it);
  const e = inList(it.key), w = watching(it.key);
  const top = cheapest(it), tie = !best && trusted(it).length > 1;
  const add = e
    ? `<span class="qty big"><button data-s="minus" aria-label="One less"><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button><output>${e.n} on list</output><button data-s="plus" aria-label="One more"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button></span>`
    : `<button class="addPill big" data-s="plus"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add to list</button>`;
  sheet.innerHTML = `<div class="sh">
    <div class="grab"></div>
    <button class="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    <div class="hero">${imgOf(it) ? `<img draggable="false" alt="" src="${esc(imgOf(it))}" onerror="this.remove()">` : ''}</div>
    <div class="shHead"><h2 id="sheetTitle">${esc(cleanName(r))}<small>${esc([r[SIZE], unitText(it)].filter(Boolean).join(' · '))}</small></h2></div>
    <div class="shPrice">
      <div>${top[WAS] && !stale(top) ? `<span class="badge">${dealText(top)}</span>` : ''}
        <span class="big">${money(top[PRICE])}${top[WAS] ? `<s>${money(top[WAS])}</s>` : ''}</span>
        <span class="sub">${tie ? 'Same price at several' : `${mark(storeOf(top))}${STORES[storeOf(top)].name}`}${stale(top) ? ` · ${shortDate(top[ASOF])}` : ''}</span></div>
    </div>
    <div class="shActs">${add}
      <button class="watchBtn${w ? ' on' : ''}" aria-pressed="${w}" aria-label="${w ? 'Stop watching' : 'Watch the price'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>${w ? 'Watching' : 'Watch'}</button>
    </div>
    <h3>Every store</h3>
    <div class="stores">${shown.map(storeRow).join('')}</div>
    <p class="chartNote">${shown.length === 1 ? `Only found at ${STORES[storeOf(shown[0])].name}. ` : ''}Online prices: shelf prices can differ${it.rows.iga && myStores.has('iga') && db.notes?.iga ? `, and IGA prices are for ${esc(db.notes.iga)}` : ''}.</p>
    ${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}
    <h3>Price history</h3><div id="chart"><p class="chartNote">Loading</p></div>
    ${swaps.length ? `<h3>Cheaper per ${swaps[0].per === 'ea' ? 'item' : swaps[0].per}</h3>${swaps.map((s) => `<button class="swap" data-k="${esc(s.it.key)}">${thumb(s.it)}<span class="nm"><span class="t">${esc(cleanName(s.r))}</span><small>${esc(s.r[SIZE])} · ${STORES[storeOf(s.r)].name} · ${money(s.r[PRICE])}</small></span><span class="per">${money(s.r[UPRICE])} / ${s.per === 'ea' ? 'each' : s.per}</span></button>`).join('')}` : ''}
  </div>`;
}

// Smart swap: same aisle, similar name, cheaper per kg / L / each by at least 10%.
function swapsFor(it) {
  const base = cheapest(it);
  if (base[UPRICE] == null) return [];
  const mine = new Set(words(base[NAME]));
  if (!mine.size) return [];
  const out = [];
  for (const r of db.rows) {
    if (r[CAT] !== base[CAT] || r[UPER] !== base[UPER] || r[UPRICE] == null || !r[STOCK]) continue;
    if (r[UPRICE] > base[UPRICE] * 0.9) continue;
    const other = itemOf.get(r[ID]);
    if (other === it) continue;
    const ws = words(r[NAME]);
    const shared = ws.filter((w) => mine.has(w)).length;
    if (shared / Math.max(mine.size, ws.length) < 0.5) continue;
    out.push({ it: other, r, per: r[UPER], shared });
  }
  // Closest name first, then cheapest; one per item.
  out.sort((a, b) => b.shared - a.shared || a.r[UPRICE] - b.r[UPRICE]);
  const seen = new Set();
  return out.filter((s) => !seen.has(s.it) && seen.add(s.it)).slice(0, 3);
}
const STOP = new Set(['woolworths', 'coles', 'aldi', 'iga', 'the', 'and', 'with', 'pack', 'each', 'free', 'range']);
const words = (name) => name.toLowerCase().replace(/\d+(\.\d+)?\s*(kg|g|ml|l|pk|pack|x)\b/g, ' ').split(/[^a-z]+/).filter((w) => w.length > 2 && !STOP.has(w));

// Price history: 64 small files, same hash as scraper/build.mjs.
const histCache = new Map();
function shardOf(id) { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % 64; }
async function historyOf(id) {
  const n = shardOf(id);
  if (!histCache.has(n)) histCache.set(n, fetch(`data/hist/${n}.json`).then((r) => r.json()).catch(() => ({})));
  return (await histCache.get(n))[id] || [];
}

function chartHtml(series) {
  series = series.filter(([, h]) => h.length);
  if (!series.length || series.every(([, h]) => h.length < 2)) {
    const since = series[0]?.[1][0]?.[0];
    return `<p class="chartNote">No price changes since ${since ? shortDate(since) : 'tracking began'}.</p>`;
  }
  // Step lines over the last 12 weeks, one per store.
  const W = 320, H = 110, PAD = 40, now = Date.now(), start = now - 84 * 864e5;
  const pts = series.map(([s, h]) => {
    // The price in force 12 weeks ago, then every change since.
    const before = h.filter(([d]) => Date.parse(d) <= start).pop();
    const after = h.filter(([d]) => Date.parse(d) > start);
    return [s, [...(before ? [[start, before[1]]] : []), ...after.map(([d, p]) => [Date.parse(d), p])]];
  }).filter(([, p]) => p.length);
  const all = pts.flatMap(([, p]) => p.map((x) => x[1]));
  const lo = Math.min(...all) * 0.95, hi = Math.max(...all) * 1.05;
  const x = (t) => PAD + ((t - start) / (now - start)) * (W - PAD - 6);
  const y = (p) => 8 + (1 - (p - lo) / (hi - lo || 1)) * (H - 26);
  const lines = pts.map(([s, p]) => {
    let d = '';
    p.forEach(([t, v], i) => { d += i ? `H${x(t).toFixed(1)}V${y(v).toFixed(1)}` : `M${x(t).toFixed(1)} ${y(v).toFixed(1)}`; });
    d += `H${x(now).toFixed(1)}`;
    return `<path d="${d}" fill="none" stroke="var(--${s})" stroke-width="2" stroke-linejoin="round"/>`;
  }).join('');
  const axis = [hi / 1.05, lo / 0.95].map((v) => `<text x="0" y="${y(v) + 4}">${money(v)}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Price over the last 12 weeks">${axis}${lines}
    <text x="${PAD}" y="${H - 2}">12 weeks ago</text><text x="${W - 6}" y="${H - 2}" text-anchor="end">Today</text></svg>
    <div class="legend">${pts.map(([s]) => `<span><i style="background:var(--${s})"></i>${STORES[s].name}</span>`).join('')}</div>`;
}

// ---------- barcode scanner (small: a button in the search bar) ----------
// Uses the phone's built-in barcode reader where there is one (Android Chrome). iPhones don't have it,
// so a free open-source reader loads the first time the scanner opens.
const scanDlg = $('#scan');
let scanStream = null, barcodeMap = null;
$('#scanBtn').addEventListener('click', openScanner);
$('#scanClose').addEventListener('click', closeScanner);
scanDlg.addEventListener('close', closeScanner);

async function openScanner() {
  scanDlg.showModal();
  $('#scanMsg').textContent = 'Point the camera at a barcode';
  try {
    barcodeMap ??= fetch('data/barcodes.json').then((r) => r.json());
    const Detector = 'BarcodeDetector' in window ? window.BarcodeDetector
      : (await import('https://cdn.jsdelivr.net/npm/barcode-detector@2/dist/es/pure.min.js')).BarcodeDetector;
    const detector = new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const video = $('#scanVideo');
    video.srcObject = scanStream;
    await video.play();
    const map = await barcodeMap;
    const tick = async () => {
      if (!scanStream) return;
      const found = (await detector.detect(video).catch(() => []))[0];
      if (found) {
        const key = barcodeKey(found.rawValue);
        const group = map[key];
        if (group && itemOf.has(group)) { scanDlg.close(); openSheet(group); return; }
        $('#scanMsg').textContent = `No match for ${found.rawValue}. Try searching by name.`;
      }
      setTimeout(tick, 250);
    };
    tick();
  } catch (err) {
    $('#scanMsg').textContent = err?.name === 'NotAllowedError' ? 'Camera access is off. Allow it in your browser settings.' : 'The scanner doesn\'t work in this browser.';
  }
}
function closeScanner() {
  scanStream?.getTracks().forEach((t) => t.stop());
  scanStream = null;
  if (scanDlg.open) scanDlg.close();
}
// Same rule as scraper/build.mjs: drop the check digit, keep the last 12 digits.
function barcodeKey(code) {
  const d = String(code).replace(/\D/g, '');
  return d.slice(0, -1).padStart(12, '0').slice(-12);
}

// ---------- my stores ----------
const storesDlg = $('#storesDlg');
function renderStoresButton() {
  const n = myStores.size;
  $('#storesBtn').firstChild.textContent = n === STORE_KEYS.length ? 'All stores' : myKeys().map((s) => STORES[s].name).join(', ');

}
$('#storesBtn').addEventListener('click', () => {
  $('#storesList').innerHTML = STORE_KEYS.map((s) => `<label class="storeOpt">${mark(s)}<span>${STORES[s].name}</span>
    <input type="checkbox" value="${s}"${myStores.has(s) ? ' checked' : ''}><i class="sw" aria-hidden="true"></i></label>`).join('');
  storesDlg.showModal();
});
$('#storesDone').addEventListener('click', () => {
  const picked = [...storesDlg.querySelectorAll('input:checked')].map((i) => i.value);
  if (!picked.length) { toast('Pick at least one store'); return; }
  myStores = new Set(picked);
  localStorage.setItem(MY_KEY, JSON.stringify(picked));
  planKey = null;
  storesDlg.close();
  renderStoresButton();
  renderSearch(); renderSpecials(); renderList();
});

// ---------- confirm + toast ----------
const conf = $('#confirm');
function confirmBox(title, text, yes, destructive = true) {
  $('#confirmTitle').textContent = title;
  $('#confirmText').textContent = text;
  const y = $('#confirmYes');
  y.textContent = yes;
  y.className = 'go' + (destructive ? ' bad' : '');
  conf.showModal();
  return new Promise((resolve) => {
    const done = (v) => { conf.close(); y.onclick = $('#confirmNo').onclick = null; resolve(v); };
    y.onclick = () => done(true);
    $('#confirmNo').onclick = () => done(false);
    conf.oncancel = () => done(false);
  });
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2200);
}

// ---------- segmented control thumb (from the library's segmented) ----------
function placeThumb(seg) {
  const b = seg.querySelector('[aria-pressed=true]'), t = $('.thumb', seg);
  if (!b || !b.offsetWidth) return;
  t.style.width = b.offsetWidth + 'px';
  t.style.transform = `translateX(${b.offsetLeft}px)`;
}

// ---------- tabs (from the library's member-app: the soft highlight slides to the chosen tab) ----------
const TABS = [
  ['search', 'Search', '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'],
  ['specials', 'Specials', '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>'],
  ['list', 'List', '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>'],
];
const tabs = $('#tabs'), pill = $('#pill');
const btns = TABS.map(([k, label, d], i) => {
  const b = document.createElement('button');
  b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(!i)); b.dataset.k = k;
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>${label}${k === 'list' ? '<span class="count" id="listCount"></span>' : ''}`;
  b.onclick = () => showTab(k);
  tabs.append(b);
  return b;
});
function showTab(k) {
  if (k === 'list') replacing = null; // back on the list without picking: keep the typed item
  const b = btns.find((x) => x.dataset.k === k);
  btns.forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  placePill(b);
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('on', p.dataset.p === k));
  if (k === 'list') placeThumb($('#viewSeg'));
  scrollTo(0, 0);
}
const placePill = (b) => { pill.style.width = b.offsetWidth + 'px'; pill.style.transform = `translateX(${b.offsetLeft - 10}px)`; };
pill.style.transition = 'none'; placePill(btns[0]); pill.offsetWidth; pill.style.transition = '';
addEventListener('resize', () => { placePill(btns.find((b) => b.getAttribute('aria-selected') === 'true')); placeThumb($('#viewSeg')); });

// Works offline after the first visit.
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');

load().catch((err) => {
  console.error(err);
  $('#results').innerHTML = '<div class="empty"><b>Couldn\'t load prices</b>Check your connection and reopen the app.</div>';
});

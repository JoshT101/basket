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
  $('#catSel').insertAdjacentHTML('beforeend', db.cats.map((c, i) => `<option value="${i}">${esc(c)}</option>`).join(''));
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
const rowsOf = (it) => STORE_KEYS.map((s) => it.rows[s]).filter(Boolean);
const inStock = (it) => rowsOf(it).filter((r) => r[STOCK]);
// The prices we trust for comparing: current ones, or old ones only when nothing current exists.
const trusted = (it) => { const all = inStock(it), fresh = all.filter((r) => !stale(r)); return fresh.length ? fresh : all; };
const cheapest = (it) => [...trusted(it)].sort((a, b) => a[PRICE] - b[PRICE])[0] || it.main;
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


function priceLines(it) {
  const best = winner(it);
  return rowsOf(it).map((r) => {
    const s = storeOf(r);
    const tag = r[WAS] ? `<span class="tag">${r[DEAL] === '1/2 price' ? '½' : 'Sale'}</span>` : '';
    const old = stale(r) ? `<small class="when">${shortDate(r[ASOF])}</small>` : '';
    return `<span class="price${r === best ? ' best' : ''}${stale(r) ? ' old' : ''}">${old}${stale(r) ? '' : tag}${money(r[PRICE])}${mark(s)}</span>`;
  }).join('');
}

function rowHtml(it, sub) {
  const r = it.main;
  return `<button class="row" data-k="${esc(it.key)}">
    ${thumb(it)}
    <span class="nm"><span class="t">${esc(cleanName(r))}</span><small>${esc(sub ?? [r[SIZE], db.cats[it.cat]].filter(Boolean).join(' · '))}</small></span>
    <span class="prices">${priceLines(it)}</span>
  </button>`;
}

function showSkeleton(el) { el.innerHTML = '<div class="sk"><i></i><i></i><i></i></div>'.repeat(7); }

// Renders a long list 50 rows at a time, with a 'Show more' button.
function pagedList(el, list, sub) {
  let shown = 0;
  const more = () => {
    const next = list.slice(shown, shown + 50);
    shown += next.length;
    $('.more', el)?.remove();
    el.insertAdjacentHTML('beforeend', next.map((it) => rowHtml(it, sub?.(it))).join('') +
      (shown < list.length ? `<button class="more">Show more (${list.length - shown})</button>` : ''));
  };
  el.innerHTML = '';
  el.onclick = (e) => {
    if (e.target.closest('.more')) return more();
    const row = e.target.closest('.row');
    if (row) openSheet(row.dataset.k);
  };
  more();
}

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
  const hits = [];
  for (const it of items) {
    if (!terms.every((t) => it.text.includes(t))) continue;
    // Items sold at more stores first (the everyday version of a thing), then names ending with the
    // search word (grocery names end with the thing itself: 'Full Cream Milk', not 'Milk Chocolate Bar'),
    // then any whole-word match, then shorter names.
    const n = it.name;
    const score = (4 - it.count) * 600 + (n.endsWith(last) || n.endsWith(last + 's') ? 0 : word.test(n) ? 1 : 2) * 400 + n.length;
    hits.push([score, it.low, it]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return hits.map((h) => h[2]);
}

function renderSearch() {
  const el = $('#results');
  $('#sortWrap').hidden = !q.value.trim();
  if (!q.value.trim()) return renderHome(el);
  let hits = findItems(q.value);
  const sort = $('#sortSel').value;
  if (sort === 'price') hits = [...hits].sort((a, b) => a.low - b.low);
  if (sort === 'unit') {
    // Per kg / L / each, only comparing like with like: items without a unit price go last.
    const up = (it) => Math.min(...rowsOf(it).filter((r) => r[UPRICE] != null).map((r) => r[UPRICE]), Infinity);
    hits = [...hits].sort((a, b) => up(a) - up(b));
  }
  if (!hits.length) {
    el.onclick = null;
    el.innerHTML = `<div class="empty"><b>Nothing found for '${esc(q.value.trim())}'</b>Try one word, like a brand or 'yoghurt'.</div>`;
    return;
  }
  pagedList(el, hits, sort === 'unit' ? (it) => {
    const r = [...rowsOf(it)].filter((x) => x[UPRICE] != null).sort((a, b) => a[UPRICE] - b[UPRICE])[0];
    return [it.main[SIZE], r ? `${money(r[UPRICE])} / ${r[UPER] === 'ea' ? 'each' : r[UPER]}` : ''].filter(Boolean).join(' · ');
  } : undefined);
}

// Search home: your watchlist (with what changed since you last looked), then what's in the data.
function renderHome(el) {
  const watched = watch.map((w) => [w, itemOf.get(w.k)]).filter(([, it]) => it);
  const counts = STORE_KEYS.filter((s) => db.stores[s]).map((s) => `${db.stores[s].toLocaleString('en-AU')} ${STORES[s].name}`).join(', ');
  const credit = '<p class="credit">ALDI prices, some Coles prices and past price history come from <a href="https://github.com/d-plenty/restock-prices" target="_blank" rel="noopener">Restock</a>, an open-source price project.</p>';
  if (!watched.length) {
    el.onclick = null;
    el.innerHTML = `<div class="empty"><b>Search ${counts.split(', ').length} stores</b>${counts}</div>${credit}`;
    return;
  }
  const changeOf = (w, it) => {
    const now = cheapest(it)[PRICE];
    if (w.seen == null || now === w.seen) return '';
    return now < w.seen ? `Down ${money(w.seen - now)}` : `Up ${money(now - w.seen)}`;
  };
  el.innerHTML = `<h2 class="sect">Watching</h2>` + watched.map(([w, it]) => rowHtml(it, [it.main[SIZE], changeOf(w, it)].filter(Boolean).join(' · '))).join('') + credit;
  el.onclick = (e) => { const row = e.target.closest('.row'); if (row) openSheet(row.dataset.k); };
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
['storeSel', 'catSel', 'halfOnly'].forEach((id) => $('#' + id).addEventListener('change', renderSpecials));

// Woolworths and Coles specials change every Wednesday. An old special recorded before the latest
// Wednesday may have ended, so it isn't listed.
function weekStart() {
  const d = new Date(db.updated + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 4) % 7)); // back to Wednesday
  return d.toISOString().slice(0, 10);
}

function renderSpecials() {
  const cat = $('#catSel').value, store = $('#storeSel').value, half = $('#halfOnly').checked;
  const since = weekStart();
  const list = [];
  for (const r of db.rows) {
    if (!r[WAS] || !r[STOCK]) continue;
    if (stale(r) && r[ASOF] < since) continue;
    if (store && storeOf(r) !== store) continue;
    if (cat !== '' && r[CAT] !== Number(cat)) continue;
    const off = (r[WAS] - r[PRICE]) / r[WAS];
    if (half && off < 0.49) continue;
    list.push([off, r]);
  }
  list.sort((a, b) => b[0] - a[0]);
  $('#specialsMeta').textContent = `${list.length.toLocaleString('en-AU')} on special`;
  const el = $('#specials');
  if (!list.length) { el.onclick = null; el.innerHTML = '<div class="empty"><b>No specials here</b>Try another store or aisle.</div>'; return; }
  // Each special shows as its item (so you still see other stores' prices), saving underneath.
  pagedList(el, list.map(([, r]) => ({ ...itemOf.get(r[ID]), _r: r })), (it) => {
    const r = it._r;
    const off = Math.round(((r[WAS] - r[PRICE]) / r[WAS]) * 100);
    return `${STORES[storeOf(r)].name} · ${off}% off, was ${money(r[WAS])}${r[FAKE] ? ' · was-price looks inflated' : ''}${stale(r) ? ` · as of ${shortDate(r[ASOF])}` : ''}`;
  });
}

// ---------- list (saved on this phone) ----------
const LIST_KEY = 'basket.list.v1';
// Entries: { k, n, done } for a product, or { t, n, done } for a plain typed item with no product yet.
let list = JSON.parse(localStorage.getItem(LIST_KEY) || '[]');
let listView = 'one';
const saveList = () => { localStorage.setItem(LIST_KEY, JSON.stringify(list)); renderList(); };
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

function renderList() {
  const all = list.filter((x) => x.t || itemOf.has(x.k));
  const live = all.filter((x) => !x.t); // products, with prices
  const typed = all.filter((x) => x.t); // typed items without a product yet
  const count = all.filter((x) => !x.done).length;
  $('#listCount').textContent = count || '';
  $('#listMeta').textContent = all.length ? `${count} to get` : '';
  $('#listActs').hidden = !all.length;
  $('#viewSeg').hidden = !live.length;
  if (!all.length) {
    $('#totals').innerHTML = '';
    $('#listItems').innerHTML = '<div class="empty"><b>Your list is empty</b></div>';
    return;
  }
  // Totals: the cheapest mix across stores, then everything from one store.
  let mix = 0;
  const per = Object.fromEntries(STORE_KEYS.map((s) => [s, { sum: 0, miss: 0 }]));
  for (const x of live) {
    const it = itemOf.get(x.k);
    mix += cheapest(it)[PRICE] * x.n;
    for (const s of STORE_KEYS) {
      const r = it.rows[s];
      if (r?.[STOCK]) per[s].sum += r[PRICE] * x.n; else per[s].miss++;
    }
  }
  const singles = STORE_KEYS.filter((s) => per[s].miss < live.length); // skip stores with none of it
  const complete = singles.filter((s) => !per[s].miss).sort((a, b) => per[a].sum - per[b].sum)[0];
  const save = complete && per[complete].sum - mix >= 0.5 ? `<span class="save">Saves ${money(per[complete].sum - mix)}</span>` : '';
  const noPrice = typed.length ? ` · ${plural(typed.length, 'item')} without a price` : '';
  $('#totals').innerHTML = !live.length ? '' : `<div class="totals">
    <div class="tot best"><span>Cheapest mix<small>Buy each item where it's cheapest${noPrice}</small></span>${save}<b>${money(mix)}</b></div>
    ${singles.map((s) => `<div class="tot"><span>All at ${STORES[s].name}${per[s].miss ? `<small>${plural(per[s].miss, 'item')} not stocked</small>` : ''}</span><b>${money(per[s].sum)}</b></div>`).join('')}
  </div>`;

  const stepper = (x) => `<span class="stepper"><button data-act="minus" aria-label="One less"><svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg></button><output>${x.n}</output><button data-act="plus" aria-label="One more"><svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg></button></span>`;
  const check = (x) => `<button class="check" data-act="tick" aria-label="${x.done ? 'Untick' : 'Tick off'}"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></button>`;
  const li = (x) => {
    // A typed item: tapping it searches for it, and the product picked replaces it.
    if (x.t) return `<div class="li${x.done ? ' done' : ''}" data-i="${list.indexOf(x)}">${check(x)}
      <span class="nm" data-act="find"><span class="t">${esc(x.t)}</span><small>No price</small></span>${stepper(x)}<span class="prices"></span></div>`;
    const it = itemOf.get(x.k), b = cheapest(it), win = winner(it);
    const where = it.count > 1 ? (win ? `cheapest at ${STORES[storeOf(win)].name}` : 'same price at several') : `${STORES[storeOf(it.main)].name} only`;
    return `<div class="li${x.done ? ' done' : ''}" data-i="${list.indexOf(x)}">
      ${check(x)}
      <span class="nm" data-act="open"><span class="t">${esc(cleanName(it.main))}</span><small>${esc([it.main[SIZE], listView === 'one' ? where : ''].filter(Boolean).join(' · '))}</small></span>
      ${stepper(x)}
      <span class="prices"><span class="price best">${money(b[PRICE] * x.n)}${mark(storeOf(b))}</span></span>
    </div>`;
  };
  const todo = live.filter((x) => !x.done), done = all.filter((x) => x.done);
  const todoTyped = typed.filter((x) => !x.done);
  let html = '';
  if (listView === 'store') {
    // Split by store: each item under the store where it's cheapest, for the cheapest-mix trip.
    for (const s of STORE_KEYS) {
      const here = todo.filter((x) => storeOf(cheapest(itemOf.get(x.k))) === s);
      if (!here.length) continue;
      const sub = here.reduce((n, x) => n + cheapest(itemOf.get(x.k))[PRICE] * x.n, 0);
      html += `<h2 class="sect">${mark(s)}${STORES[s].name}<span>${money(sub)}</span></h2>${here.map(li).join('')}`;
    }
    if (todoTyped.length) html += `<h2 class="sect">No price</h2>${todoTyped.map(li).join('')}`;
  } else html = [...todo, ...todoTyped].sort((a, b) => list.indexOf(a) - list.indexOf(b)).map(li).join('');
  // Ticked items recede to the bottom.
  if (done.length) html += `<p class="doneHead">In the trolley</p>${done.map(li).join('')}`;
  $('#listItems').innerHTML = html;
}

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
  if (act === 'tick') x.done = !x.done;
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
const FRESH = /fruit|veg|dairy|egg|bakery|meat|poultry|seafood|deli/i;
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
  if (e.target.closest('.addBtn')) {
    const k = sheet.dataset.k;
    addToList(k); toast('Added to list'); fillSheet(k);
  }
});

// Drag the sheet down by its top (handle or heading) to close it. It follows the finger, closes past
// 110px or on a quick flick, and springs back otherwise. Only on phones (the sheet is a centred card on wide screens).
let drag = null, dragged = false;
sheet.addEventListener('pointerdown', (e) => {
  if (innerWidth >= 700 || !e.target.closest('.grab, .shHead') || sheet.scrollTop > 0) return;
  drag = { y: e.clientY, t: e.timeStamp, dy: 0 };
  sheet.style.transition = 'none';
  sheet.setPointerCapture(e.pointerId);
});
sheet.addEventListener('pointermove', (e) => {
  if (!drag) return;
  drag.dy = Math.max(0, e.clientY - drag.y);
  sheet.style.transform = `translateY(${drag.dy}px)`;
});
const endDrag = (e) => {
  if (!drag) return;
  const fast = drag.dy / Math.max(1, e.timeStamp - drag.t) > 0.6;
  const close = drag.dy > 110 || (fast && drag.dy > 30);
  dragged = drag.dy > 4;
  sheet.style.transition = '';
  if (close) {
    // Carry on from where the finger let go, then close once it's off screen.
    sheet.style.transform = 'translateY(100%)';
    setTimeout(() => { sheet.close(); sheet.style.transform = ''; }, 260);
  } else sheet.style.transform = '';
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
  for (const x of rowsOf(it)) if (x[FAKE]) chips.push(`<span class="chip fake">${STORES[storeOf(x)].name} was-price looks inflated</span>`);
  const hsr = rowsOf(it).find((x) => x[HSR])?.[HSR];
  if (hsr) chips.push(`<span class="chip usual">${hsr} health stars</span>`);
  const swaps = swapsFor(it);
  const e = inList(it.key), w = watching(it.key);
  sheet.innerHTML = `<div class="sh">
    <div class="grab"></div>
    <button class="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    <div class="shHead">${thumb(it, false)}
      <h2 id="sheetTitle">${esc(cleanName(r))}<small>${esc([r[SIZE], db.cats[it.cat]].filter(Boolean).join(' · '))}</small></h2></div>
    <div class="stores">${rowsOf(it).map(storeRow).join('')}</div>
    ${it.count === 1 ? `<p class="chartNote">Only found at ${STORES[storeOf(r)].name}.</p>` : ''}
    ${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}
    <h3>Price history</h3><div id="chart"><p class="chartNote">Loading</p></div>
    ${swaps.length ? `<h3>Cheaper per ${swaps[0].per === 'ea' ? 'item' : swaps[0].per}</h3>${swaps.map((s) => `<button class="swap" data-k="${esc(s.it.key)}">${thumb(s.it)}<span class="nm"><span class="t">${esc(cleanName(s.r))}</span><small>${esc(s.r[SIZE])} · ${STORES[storeOf(s.r)].name} · ${money(s.r[PRICE])}</small></span><span class="per">${money(s.r[UPRICE])} / ${s.per === 'ea' ? 'each' : s.per}</span></button>`).join('')}` : ''}
    <div class="shActs">
      <button class="watchBtn${w ? ' on' : ''}" aria-pressed="${w}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>${w ? 'Watching' : 'Watch'}</button>
      <button class="addBtn${e ? ' in' : ''}">${e ? `On your list (${e.n}) · add another` : 'Add to list'}</button>
    </div>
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

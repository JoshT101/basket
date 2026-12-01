// Shared helpers for the store scrapers.
// Rule for every scraper: plain, polite requests only. If a store answers with a bot check
// or blocks us, we stop and report it. We never try to get around a block.

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Pause between requests so we never hammer a store (about 2 to 3 requests a second at most).
export const POLITE_MS = 350;

// Keeps cookies between requests, like a browser tab would.
export class CookieJar {
  constructor() { this.jar = new Map(); }
  take(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) this.jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  header() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
}

// Fetch with a few retries for network hiccups and 5xx errors. A 403 or a bot-check page is a
// block, so it throws straight away instead of retrying.
export async function fetchJson(url, opts = {}, jar) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        ...opts,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { 'User-Agent': UA, Accept: 'application/json', ...(jar ? { Cookie: jar.header() } : {}), ...opts.headers },
      });
    } catch (err) {
      // No answer in 30 s (or a dropped connection): retry a few times, then give up on this request.
      if (attempt >= 3) throw new Error(`no answer from ${url}: ${err.message}`);
      await sleep(3000 * attempt);
      continue;
    }
    jar?.take(res);
    const type = res.headers.get('content-type') || '';
    if (res.status === 403 || res.status === 429 || (res.ok && !type.includes('json'))) {
      throw new BlockedError(`${res.status} ${type} from ${url}`);
    }
    if (res.ok) return res.json();
    if (attempt >= 4) throw new Error(`HTTP ${res.status} from ${url}`);
    await sleep(2000 * attempt);
  }
}

export class BlockedError extends Error {}

// Every request gives up after 30 s. On GitHub's servers a store sometimes just never answers.
export const REQUEST_TIMEOUT_MS = 30000;

// A plain fetch (for homepages) with the same 30 s limit.
export const fetchPage = (url, headers = {}) =>
  fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

// Start the list at a different place each day, so if a store runs out of time it isn't always
// the same aisles that miss out. Over a couple of days everything gets fresh prices.
export function rotate(list, date = new Date()) {
  if (!list.length) return list;
  const day = Math.floor(date.getTime() / 864e5);
  const k = day % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
}

// Turns a pack size like "500g", "1.25L", "6 x 375mL" or "12 pack" into { qty, unit }
// where unit is g, ml or ea. Returns null when it can't tell.
export function parseSize(text) {
  if (!text) return null;
  const s = String(text).toLowerCase().replace(/,/g, '').trim();
  let m = s.match(/(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/);
  if (m) return norm(Number(m[1]) * Number(m[2]), m[3]);
  m = s.match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|l|litre|litres)\b/);
  if (m) return norm(Number(m[1]), m[2]);
  m = s.match(/(\d+)\s*(pack|pk|each|ea|piece|pieces|sheets|rolls|capsules|tablets)\b/);
  if (m) return { qty: Number(m[1]), unit: 'ea' };
  if (/^(each|1 each|ea)$/.test(s)) return { qty: 1, unit: 'ea' };
  return null;
}

function norm(n, u) {
  if (u === 'kg') return { qty: n * 1000, unit: 'g' };
  if (u === 'l' || u.startsWith('litre')) return { qty: n * 1000, unit: 'ml' };
  return { qty: n, unit: u };
}

// Unit price label as both stores print it, e.g. "1L", "100G", "1KG", "1EA" -> { per, unit }
// so every unit price can be shown per 1kg, per 1L or each.
export function toStdUnitPrice(price, measureText) {
  if (price == null || !measureText) return null;
  const m = String(measureText).toLowerCase().replace(/\s/g, '').match(/^(\d+(?:\.\d+)?)?(kg|g|ml|l|ea|each)$/);
  if (!m) return null;
  const n = Number(m[1] || 1);
  switch (m[2]) {
    case 'kg': return { price: round(price / n), per: 'kg' };
    case 'g': return { price: round((price / n) * 1000), per: 'kg' };
    case 'l': return { price: round(price / n), per: 'L' };
    case 'ml': return { price: round((price / n) * 1000), per: 'L' };
    default: return { price: round(price / n), per: 'ea' };
  }
}

export const round = (n) => Math.round(n * 100) / 100;

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Adelaide' });

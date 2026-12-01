// The two judgement calls the app shows, both worked out from a product's price history.
//
// fake special: it's on special, but the 'was' price is higher than anything we actually saw it
//   sell for in the 12 weeks before. Classic trick: raise the price, then 'discount' it back.
// timing: 'good' (at or near its lowest in 12 weeks), 'wait' (well above its usual price),
//   'usual', or 'unknown' when we have under 4 weeks of history.

const DAY = 864e5;

export function signals(history, product, date) {
  const now = Date.parse(date);
  const first = history.length ? Date.parse(history[0][0]) : now;
  const enoughHistory = now - first >= 28 * DAY;

  // Daily prices over the last 12 weeks, filled forward from each change.
  const daily = [];
  for (let i = 0; i < history.length; i++) {
    const from = Math.max(Date.parse(history[i][0]), now - 84 * DAY);
    const to = i + 1 < history.length ? Date.parse(history[i + 1][0]) : now + DAY;
    for (let t = from; t < to; t += DAY) daily.push(history[i][1]);
  }

  let fake = false;
  if (product.was != null && enoughHistory) {
    // Highest regular (non-special) price before this special started.
    const before = history.filter((h) => h[2] == null && Date.parse(h[0]) >= now - 84 * DAY);
    const highest = Math.max(0, ...before.map((h) => h[1]));
    fake = highest > 0 && product.was > highest * 1.03;
  }

  let timing = 'unknown';
  if (enoughHistory && daily.length) {
    const sorted = [...daily].sort((a, b) => a - b);
    const low = sorted[0];
    const median = sorted[Math.floor(sorted.length / 2)];
    if (product.price <= low * 1.02) timing = 'good';
    else if (product.price >= median * 1.08) timing = 'wait';
    else timing = 'usual';
  }
  return { fake, timing };
}

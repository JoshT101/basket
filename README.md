# Basket

Woolworths, Coles, ALDI and IGA prices side by side, for a few friends. A web app you add to your
phone's home screen. Costs $0 to run.

## What it does

- **Search** about 60,000 products across four stores, with every store's price on one row. Sort by best
  match, lowest price or price per kg. A small scan button reads a barcode with the camera
- **Specials** this week, biggest saving first, filtered by store, aisle and half price only
- **Watchlist**: star a product and it sits on the Search home screen, showing what changed since your last visit
- **List** saved on your phone, with the total for the cheapest mix and for each store. 'By store' splits
  it into a trip per store. 'Paste a list' turns 'milk, eggs, 2 bread' into products you confirm. Share
  it as a link, no accounts
- **Product sheet**: price and unit price at each store, price history, 'good time to buy' or 'wait',
  a flag when a special's was-price looks inflated, and cheaper-per-kg swaps

## Where the prices come from

| Store | Source | How fresh |
|---|---|---|
| Woolworths | Our own fetch | Daily |
| Coles | Our own fetch from a home PC (`tools/coles-pc.ps1`, daily task), because Coles blocks GitHub's servers. Products it misses come from restock-prices | Daily when the PC was on, or the date shown |
| IGA | Our own fetch, for one store (`IGA_STORE_ID`). IGA stores set their own prices | Daily |
| ALDI | [restock-prices](https://github.com/d-plenty/restock-prices). ALDI blocks our requests | Weekly (Thursday) |

restock-prices also supplies past price history, so 'good time to buy' and the inflated-special flag
work from day one. Its data is shared for personal use with no licence. Checked 01-12-2026: its
Woolworths prices matched the live site 95.7%, but its Coles prices only 74%. Most of its Coles data is
second-hand and misses specials, which is why our own Coles fetch comes first. Any price older than two
days shows its date in the app.

We never get around a block. If a store blocks us, that store's fetch stops and the app keeps its last
good prices. Woolworths product photos don't show because Woolworths blocks its images on other sites.

## How it works

```
GitHub Action, every morning (free)
  scraper/scrape.mjs   fetch Woolworths, Coles and IGA at the same time (plain, polite requests)
  scraper/restock.mjs  ALDI, missing Coles products and past history from restock-prices
  scraper/build.mjs    add to price history, match products, work out signals
  -> history saved to the 'data' branch
  -> app/ published to Cloudflare Pages (free)
```

- `scraper/woolies.mjs`, `scraper/coles.mjs`: one file per store. If a store changes its site, the fix
  goes here.
- `scraper/match.mjs`: works out which Woolworths product is the same as which Coles product (brand +
  size + name words, and house brand against house brand).
- `scraper/signals.mjs`: the fake-special flag and the 'buy now or wait' call. Both need 4 weeks of
  history before they show.
- `app/`: the web app. Plain HTML, CSS and JS with no build step. Styles come from the jjt-canvas kit.

If a store blocks the scraper or its site changes, the Action goes red (GitHub emails you) and the app
keeps showing that store's last good prices.

## Run it locally

```
npm run scrape        # full scrape, about 30 to 40 minutes
npm run build
npm run serve         # http://localhost:8090
npm test
```

## Put it online (one-time, about 10 minutes, $0)

1. Create a GitHub repo and push this folder. Make it **public**: the daily run takes about an hour
   (Coles is slow on purpose), which is free and unlimited on a public repo but would use up a private
   repo's 2,000 free minutes. Only the code and price data are public, nothing personal.
2. In Cloudflare: User settings > API Tokens > Create Token > Custom token. Permission: Account,
   Cloudflare Pages, Edit. Account Resources: Include, your account. Copy the token (shown once) and
   your Account ID (the 32-character string after dash.cloudflare.com/ in the address bar).
3. In the GitHub repo: Settings > Secrets and variables > Actions. Add `CLOUDFLARE_API_TOKEN` and
   `CLOUDFLARE_ACCOUNT_ID`.
4. Settings > Secrets and variables > Actions > Variables: add `IGA_STORE_ID` with your local IGA's
   number. Without it, IGA prices come from one default store.
5. Actions tab > Daily prices > Run workflow. The first run creates the site at
   `basket-prices.pages.dev`.
6. On your phone, open the site, then Share > Add to Home Screen.

The site is `noindex`. Anyone with the link can open it, which is fine for friends.

# ngewqr.com

Personal site of Qirui — founder of ADspace, Johor Bahru.

Single static page, no frameworks, no build step. Deployed with GitHub Pages
at [ngewqr.com](https://ngewqr.com).

## Files

| File | Purpose |
| --- | --- |
| `index.html` | The whole home page, styles included |
| `img/hero-1440.jpg`, `img/hero-2560.jpg` | Home page photograph at two sizes (AI-generated). To use your own, replace both at 16:9 with the left half dark and empty, since the name sits there |
| `style.css`, `script.js` | From the earlier Selection version; the current pages do not load them |
| `404.html` | Not-found page, served automatically by GitHub Pages |
| `favicon.svg` | Favicon: a Q reduced to a disc and its tail |
| `apple-touch-icon.png` | iOS home-screen icon |
| `fonts/hanken-grotesk-var-latin.woff2` | Self-hosted Hanken Grotesk (variable, latin subset, SIL OFL) |
| `fonts/inter-var-latin.woff2` | Used only by the earlier `style.css` |
| `CNAME` | Custom domain for GitHub Pages (`ngewqr.com`) |
| `.nojekyll` | Tells Pages to skip Jekyll processing |
| `robots.txt` | Allows all crawlers and points to the sitemap |
| `sitemap.xml` | Page list for Google Search Console; add a `<url>` for each new page |
| `af79db38e6c6f7ff1a8af69ef66cad12.txt` | IndexNow key (public by design); each deploy notifies Bing and other IndexNow engines |
| `portal/`, `worker/` | Chartroom, the private market-analysis portal (Cloudflare, behind Access). **Not** deployed to GitHub Pages; see `portal/README.md` |
| `.github/workflows/pages.yml` | Deploys only the public site files to Pages |

## Editing the Selection

The Selection is not on the current home page; this applies if it returns.
Items live in `index.html` inside `.selection-list`. To add one, copy an
existing `<li class="item">` block and edit the name, traits, and `data-cat`.
`data-cat` is free-form ("tech", "hygiene", ...) — a filter chip is generated
automatically for every category that appears in the list, so new categories
need no other changes. Use an `<a ... target="_blank" rel="noopener">` wrapper
for linked items (keep the &#8599; span) or a plain `<div>` wrapper for
unlinked ones.

## Deploying

1. Repo Settings → Pages → Source → **GitHub Actions** (the workflow publishes
   only the site files; deploying from the branch root would expose `portal/`).
2. At the domain registrar, point `ngewqr.com` at GitHub Pages:
   - `A` records for the apex: `185.199.108.153`, `185.199.109.153`,
     `185.199.110.153`, `185.199.111.153`
   - `CNAME` record `www` → `ngewqr.github.io`
3. After DNS propagates, enable **Enforce HTTPS** in the Pages settings.

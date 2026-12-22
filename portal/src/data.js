import { TIMEFRAMES } from './timeframes.js';

// Worker base URL. Default: same-origin /api route (one Access app covers both).
// Override with <meta name="ta-api-base" content="https://...">.
const API_BASE = (typeof document !== 'undefined'
  && document.querySelector('meta[name="ta-api-base"]')?.content) || '/api';

const SYMBOL_RE = /^[A-Z0-9.\-^=]{1,15}$/;
const cache = new Map(); // key → { at, promise }
const TTL_MS = { intraday: 60_000, daily: 15 * 60_000 };

// Yahoo has no spot metals feed; these open the COMEX front-month futures instead.
export const ALIASES = { XAUUSD: 'GC=F', GOLD: 'GC=F', XAGUSD: 'SI=F', SILVER: 'SI=F' };
export const SYMBOL_NOTES = {
  'GC=F': 'COMEX gold futures, used for XAUUSD: tracks spot gold closely, usually a few dollars higher.',
  'SI=F': 'COMEX silver futures, used for XAGUSD: tracks spot silver closely, usually slightly higher.',
};

export function cleanSymbol(s) {
  const raw = String(s || '').trim().toUpperCase().replace(/^([A-Z]{3})\/([A-Z]{3})$/, '$1$2');
  const sym = ALIASES[raw] || raw;
  return SYMBOL_RE.test(sym) ? sym : null;
}

/** Fetch normalized bars for `symbol` covering the timeframe plus indicator warm-up. */
export function fetchSeries(symbol, tf) {
  const t = TIMEFRAMES[tf];
  const key = `${symbol}|${t.fetchRange}|${t.interval}`;
  const ttl = t.intraday ? TTL_MS.intraday : TTL_MS.daily;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;

  const url = `${API_BASE}/chart?symbol=${encodeURIComponent(symbol)}&range=${t.fetchRange}&interval=${t.interval}`;
  const promise = fetch(url, { credentials: 'include' }).then(async (res) => {
    let body = null;
    try { body = await res.json(); } catch { /* non-JSON (e.g. Access login page) */ }
    if (!res.ok || !body) {
      const reason = res.status === 403 ? 'Not signed in (Access)' : body?.error || `HTTP ${res.status}`;
      throw new Error(`${symbol}: ${reason}`);
    }
    if (!body.bars?.length) throw new Error(`${symbol}: no data for ${tf}`);
    return body;
  });
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

/** Options chain for one expiry (default: Yahoo's nearest). Cached 60 s. */
export function fetchOptions(symbol, date) {
  const key = `opt|${symbol}|${date || ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.promise;
  const url = `${API_BASE}/options?symbol=${encodeURIComponent(symbol)}${date ? `&date=${date}` : ''}`;
  const promise = fetch(url, { credentials: 'include' }).then(async (res) => {
    let body = null;
    try { body = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok || !body) throw new Error(`${symbol} options: ${res.status === 403 ? 'Not signed in (Access)' : body?.error || `HTTP ${res.status}`}`);
    if (!body.expirations?.length) throw new Error(`${symbol}: no listed options`);
    return body;
  });
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

/** Daily bars over a fixed range (Lab uses 10 years). Cached for the page's life. */
export function fetchDaily(symbol, range = '10y') {
  const key = `daily|${symbol}|${range}`;
  const hit = cache.get(key);
  if (hit) return hit.promise;
  const url = `${API_BASE}/chart?symbol=${encodeURIComponent(symbol)}&range=${range}&interval=1d`;
  const promise = fetch(url, { credentials: 'include' }).then(async (res) => {
    let body = null;
    try { body = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok || !body?.bars?.length) throw new Error(`${symbol}: ${res.status === 403 ? 'Not signed in (Access)' : body?.error || `HTTP ${res.status}`}`);
    return body;
  });
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

/** GET /api/<path> as JSON, cached in the page for `ttl` ms. */
function getJson(path, ttl) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = fetch(`${API_BASE}${path}`, { credentials: 'include' }).then(async (res) => {
    let body = null;
    try { body = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok || !body) throw new Error(res.status === 403 ? 'Not signed in (Access)' : body?.error || `HTTP ${res.status}`);
    return body;
  });
  cache.set(path, { at: Date.now(), promise });
  promise.catch(() => cache.delete(path));
  return promise;
}
const list = (symbols) => [...new Set(symbols)].sort().map(encodeURIComponent).join(',');
export const fetchCompany = (symbol) => getJson(`/company?symbol=${encodeURIComponent(symbol)}`, 30 * 60_000);
export const fetchPeers = (symbols) => (symbols.length ? getJson(`/peers?symbols=${list(symbols)}`, 60 * 60_000).then((d) => d.peers) : Promise.resolve([]));
export const fetchQuotes = (symbols) => (symbols.length ? getJson(`/quotes?symbols=${list(symbols)}`, 60_000).then((d) => d.quotes) : Promise.resolve([]));
export const fetchNews = (symbol) => getJson(`/news?symbol=${encodeURIComponent(symbol)}`, 5 * 60_000).then((d) => d.news);
export const fetchMacro = () => getJson('/macro', 60 * 60_000);

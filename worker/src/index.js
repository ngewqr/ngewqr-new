// Yahoo Finance proxy for the TA portal.
// Routes (with or without an /api prefix):
//   GET /chart?symbol=AAPL&range=1y&interval=1d
//   GET /options?symbol=AAPL[&date=<unix>]
//   GET /company?symbol=  /peers?symbols=  /quotes?symbols=  /news?symbol=  /macro
//   GET/POST /journal, /trials, /portfolio, /auto   (stored in Supabase)
// Every request must carry a valid Cloudflare Access JWT.

import { normalizeChart, normalizeOptions, INTRADAY } from './normalize.js';
import { handleCompany, handlePeers, handleQuotes, handleNews } from './company.js';
import { handleMacro } from './macro.js';
import { verifyToken } from './access.js';
import { UA, SYMBOL_RE, yahooJson } from './yahoo.js';

const RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y']);
const INTERVALS = new Set(['5m', '15m', '60m', '1d', '1wk']);

const ttlFor = (interval) => (INTRADAY.has(interval) ? 60 : interval === '1wk' ? 6 * 3600 : 15 * 60);

function json(body, status, env, request, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(env, request), ...extraHeaders },
  });
}

function corsHeaders(env, request) {
  const origin = request.headers.get('Origin');
  if (!origin || !env.ALLOWED_ORIGIN || origin !== env.ALLOWED_ORIGIN) return {};
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' };
}

// ── Cloudflare Access JWT verification ────────────────────────────────────
async function verifyAccess(request, env) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return { ok: false, status: 403, error: 'Missing Access token' };
  if (env.DEV_BYPASS_ACCESS === 'true') return { ok: true, token }; // local `wrangler dev` only, via .dev.vars
  try {
    await verifyToken(token, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
    return { ok: true, token };
  } catch (e) {
    return e.message === 'not configured'
      ? { ok: false, status: 500, error: 'Access verification not configured' }
      : { ok: false, status: 403, error: 'Invalid Access token' };
  }
}

// Stored data: hand the request and its login to the Supabase function, which
// checks the login again (supabase/functions/auto-paper). No key is kept here.
async function storage(request, env, route, token) {
  if (!env.SUPABASE_URL) return { status: 503, body: '{"error":"Storage is not configured"}' };
  const res = await fetch(`${env.SUPABASE_URL}/functions/v1/auto-paper?route=${route}`, {
    method: request.method,
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
    body: request.method === 'POST' ? await request.text() : undefined,
  });
  return { status: res.status, body: await res.text() };
}

// ── Handlers ──────────────────────────────────────────────────────────────
async function handleChart(url, env, request) {
  const symbol = (url.searchParams.get('symbol') || '').toUpperCase();
  const range = url.searchParams.get('range') || '';
  const interval = url.searchParams.get('interval') || '';
  if (!SYMBOL_RE.test(symbol) || !RANGES.has(range) || !INTERVALS.has(interval)) {
    return json({ error: 'Invalid symbol, range or interval' }, 400, env, request);
  }
  const upstream = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`
    + `?range=${range}&interval=${interval}&includePrePost=false&events=div,splits`;
  const res = await fetch(upstream, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (res.status === 404) return json({ error: `Unknown symbol ${symbol}` }, 404, env, request);
  if (!res.ok) return json({ error: `Upstream error ${res.status}` }, 502, env, request);
  return normalizeChart(await res.json(), interval);
}

async function handleOptions(url, env, request) {
  const symbol = (url.searchParams.get('symbol') || '').toUpperCase();
  const date = url.searchParams.get('date');
  if (!SYMBOL_RE.test(symbol) || (date && !/^\d{9,11}$/.test(date))) {
    return json({ error: 'Invalid symbol or date' }, 400, env, request);
  }
  return normalizeOptions(await yahooJson(`/v7/finance/options/${encodeURIComponent(symbol)}`, date ? { date } : {}));
}

// path → [handler, seconds to cache]
const ROUTES = {
  '/chart': [handleChart, (url) => ttlFor(url.searchParams.get('interval') || '')],
  '/options': [handleOptions, () => 60],
  '/company': [handleCompany, () => 3 * 3600],
  '/peers': [handlePeers, () => 12 * 3600],
  '/quotes': [handleQuotes, () => 60],
  '/news': [handleNews, () => 600],
  '/macro': [handleMacro, () => 6 * 3600],
};

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...corsHeaders(env, request), 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type' } });
    }
    const url = new URL(request.url);
    const writable = /^\/(api\/)?(journal|trials|portfolio|auto)$/.test(url.pathname);
    if (request.method !== 'GET' && !(request.method === 'POST' && writable)) return json({ error: 'Method not allowed' }, 405, env, request);

    const auth = await verifyAccess(request, env);
    if (!auth.ok) return json({ error: auth.error }, auth.status, env, request);

    if (writable) {
      // Writes only from the portal's own pages (or the configured origin).
      const origin = request.headers.get('Origin');
      if (request.method === 'POST' && origin && origin !== url.origin && origin !== env.ALLOWED_ORIGIN) {
        return json({ error: 'Cross-origin write refused' }, 403, env, request);
      }
      const out = await storage(request, env, url.pathname.split('/').pop(), auth.token).catch(() => ({ status: 502, body: '{"error":"Storage unreachable"}' }));
      return new Response(out.body, { status: out.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(env, request) } });
    }

    // Static portal files (assets binding). Matching files are normally served
    // before the Worker runs; this covers anything outside /api that falls through.
    if (env.ASSETS && !url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const path = url.pathname.replace(/^\/api/, '');
    const [handler, ttlOf] = Object.hasOwn(ROUTES, path) ? ROUTES[path] : [];
    if (!handler) return json({ error: 'Not found' }, 404, env, request);

    // Edge cache keyed on the normalized request URL (no auth headers).
    const ttl = ttlOf(url);
    const cacheKey = new Request(`https://ta-cache.internal${path}?${[...url.searchParams].sort().map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`);
    const cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) {
      return new Response(hit.body, {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `private, max-age=${ttl}`, 'X-Cache': 'HIT', ...corsHeaders(env, request) },
      });
    }

    try {
      const out = await handler(url, env, request);
      if (out instanceof Response) return out;
      const body = JSON.stringify(out);
      const keep = out.missing?.length ? 300 : ttl; // partial answers are retried soon
      ctx.waitUntil(cache.put(cacheKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${keep}` } })));
      return new Response(body, {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `private, max-age=${ttl}`, 'X-Cache': 'MISS', ...corsHeaders(env, request) },
      });
    } catch (e) {
      return json({ error: e.message || 'Error' }, e.status || 502, env, request);
    }
  },
};

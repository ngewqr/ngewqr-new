// Yahoo Finance proxy for the TA portal.
// Routes (with or without an /api prefix):
//   GET /chart?symbol=AAPL&range=1y&interval=1d
//   GET /options?symbol=AAPL[&date=<unix>]
//   GET /company?symbol=  /peers?symbols=  /quotes?symbols=  /news?symbol=  /macro
//   GET/POST /journal, /trials, /portfolio, /auto   (stored in Supabase)
// Every request must carry a valid Cloudflare Access JWT.

import { normalizeChart, normalizeOptions, INTRADAY } from './normalize.js';
import { handleJournal, handleTrials } from './journal.js';
import { handlePortfolio } from './portfolio.js';
import { handleAuto } from './auto.js';
import { handleCompany, handlePeers, handleQuotes, handleNews } from './company.js';
import { handleMacro } from './macro.js';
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
let certCache = { keys: null, exp: 0 };

const b64urlToBytes = (s) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function accessKeys(teamDomain) {
  if (certCache.keys && certCache.exp > Date.now()) return certCache.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('Cannot fetch Access certs');
  const { keys } = await res.json();
  certCache = { keys, exp: Date.now() + 3600_000 };
  return keys;
}

async function verifyAccess(request, env) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return { ok: false, status: 403, error: 'Missing Access token' };
  if (env.DEV_BYPASS_ACCESS === 'true') return { ok: true, email: 'dev' }; // local `wrangler dev` only, via .dev.vars
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    return { ok: false, status: 500, error: 'Access verification not configured' };
  }
  try {
    const [h, p, s] = token.split('.');
    const header = b64urlJson(h);
    const payload = b64urlJson(p);
    if (header.alg !== 'RS256') throw new Error('alg');
    const jwk = (await accessKeys(env.ACCESS_TEAM_DOMAIN)).find((k) => k.kid === header.kid);
    if (!jwk) throw new Error('kid');
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
    const now = Math.floor(Date.now() / 1000);
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!valid || payload.exp <= now || !aud.includes(env.ACCESS_AUD) || payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) {
      throw new Error('claims');
    }
    return { ok: true, email: typeof payload.email === 'string' ? payload.email : null };
  } catch {
    return { ok: false, status: 403, error: 'Invalid Access token' };
  }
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
const STORED = { journal: handleJournal, trials: handleTrials, portfolio: handlePortfolio, auto: handleAuto };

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
      try {
        const out = await STORED[url.pathname.split('/').pop()](request, env, auth.email);
        return json(out, 200, env, request, { 'Cache-Control': 'no-store' });
      } catch (e) {
        return json({ error: e.message || 'Error' }, e.status || 502, env, request);
      }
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

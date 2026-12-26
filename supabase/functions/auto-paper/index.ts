// Daily paper-trading run (Supabase Edge Function, called by pg_cron).
// No broker, no real money. It reads finished daily prices, applies the rules
// that passed the Lab, and saves the result. Nothing is public: callers need
// the random key kept in the database vault.
//
// Deployed copy: the relative imports are replaced by this repo's raw URLs
// pinned to one commit, so the run uses exactly the tested code.
import { step, freshState, activeRules, prepareTicker, lastFinishedSession } from '../../../portal/src/analysis/paper.js';
import { moodSeries } from '../../../portal/src/analysis/mood.js';
import { UNIVERSE } from '../../../portal/src/scan/universe.js';
import { normalizeChart } from '../../../worker/src/normalize.js';

const URL_ = Deno.env.get('SUPABASE_URL');
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const SECTOR = new Map(UNIVERSE.map((u) => [u.symbol, u.sector]));

async function rpc(fn, args = {}) {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const body = await res.text();
  if (!res.ok) throw new Error(`${fn}: ${res.status} ${body.slice(0, 200)}`);
  return body ? JSON.parse(body) : null;
}

async function bars(symbol) {
  for (let k = 0; ; k++) {
    try {
      const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d&includePrePost=false&events=div,splits`, { headers: { 'User-Agent': UA } });
      if (!res.ok) throw new Error(`prices ${res.status}`);
      return normalizeChart(await res.json(), '1d').bars;
    } catch (e) {
      if (k === 2) throw e;
      await new Promise((r) => setTimeout(r, 700 * (k + 1)));
    }
  }
}

async function run() {
  const saved = await rpc('chartroom_auto_load');
  let state = saved.state || freshState();
  const prev = state.lastDate;
  const spy = await bars('SPY');
  const upTo = lastFinishedSession(spy.map((b) => b.time), new Date());
  const all = spy.map((b) => b.time).filter((d) => d <= upTo && (!prev || d > prev));
  const dates = prev ? all : all.slice(-1);
  if (!dates.length) return { status: 'nothing new', last: prev };

  const rules = activeRules(saved.trials, saved.mode);
  const held = [...state.positions, ...state.pending].map((x) => x.symbol);
  const wanted = [...new Set([...held, ...(saved.enabled ? rules.flatMap((r) => r.symbols) : [])])];
  const tickers = new Map();
  const queue = [...wanted];
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (queue.length) {
      const s = queue.shift();
      try { tickers.set(s, prepareTicker(s, SECTOR.get(s) || s, (await bars(s)).filter((b) => b.time <= upTo))); } catch { /* counted below */ }
    }
  }));
  // Never guess the price of something held: stop here and let the next retry do it.
  const lost = held.filter((s) => !tickers.has(s));
  if (lost.length) throw new Error(`no prices for held ${lost.join(', ')}`);

  const moods = moodSeries(spy);
  const days = [];
  const trades = [];
  for (const date of dates) {
    const priced = [...tickers.values()].filter((t) => t.at.has(date)).length;
    const r = step(state, date, tickers, { rules, enabled: saved.enabled, marketMood: moods[spy.findIndex((b) => b.time === date)]?.mood ?? null, loaded: wanted.length ? priced / wanted.length : 1 });
    state = r.state;
    days.push(r.report);
    trades.push(...r.closed);
  }
  await rpc('chartroom_auto_save', { p_prev: prev, p_state: state, p_days: days, p_trades: trades });
  return { status: 'saved', dates, tickers: tickers.size, rules: rules.length, signals: days.at(-1).signals, orders: state.pending.length };
}

Deno.serve(async (req) => {
  const send = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  try {
    const key = await rpc('chartroom_auto_key');
    if (!key || req.headers.get('x-run-key') !== key) return send({ error: 'Not allowed' }, 403);
    return send(await run());
  } catch (e) {
    console.error(String(e?.message || e));
    return send({ error: 'Run failed' }, 500);
  }
});

// The only Supabase function: Chartroom's storage and the daily paper run.
//   Portal request: the Worker passes on the Cloudflare Access login, which is
//                   checked here again. No storage key exists outside Supabase.
//   Daily run:      pg_cron calls with a random key kept in the database vault.
// Deployed as one line that imports this file from GitHub at a fixed commit:
//   import 'https://raw.githubusercontent.com/<repo>/<commit>/supabase/functions/auto-paper/index.ts';
import postgres from 'npm:postgres@3.4.7';
import { verifyToken } from '../../../worker/src/access.js';
import { UA } from '../../../worker/src/yahoo.js';
import { handle, loadRun, saveRun } from './store.js';
import { step, freshState, activeRules, prepareTicker, lastFinishedSession } from '../../../portal/src/analysis/paper.js';
import { moodSeries } from '../../../portal/src/analysis/mood.js';
import { UNIVERSE } from '../../../portal/src/scan/universe.js';
import { normalizeChart } from '../../../worker/src/normalize.js';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL'), { max: 3, idle_timeout: 20, prepare: false });
const SECTOR = new Map(UNIVERSE.map((u) => [u.symbol, u.sector]));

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
  const saved = await loadRun(sql);
  let state = saved.state || freshState();
  const prev = state.lastDate ?? null;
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
  await saveRun(sql, prev, { state, days, trades });
  return { status: 'saved', dates, tickers: tickers.size, rules: rules.length, signals: days.at(-1).signals, orders: state.pending.length };
}

let config; // { run_key, team, aud }, read once per instance
const loadConfig = async () => (config ??= Object.fromEntries((await sql`select replace(name, 'chartroom_', '') as k, decrypted_secret as v
  from vault.decrypted_secrets where name in ('chartroom_run_key', 'chartroom_team', 'chartroom_aud')`).map((r) => [r.k, r.v])));

Deno.serve(async (req) => {
  const send = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  try {
    const { run_key, team, aud } = await loadConfig();
    const key = req.headers.get('x-run-key');
    if (key) return run_key && key === run_key ? send(await run()) : send({ error: 'Not allowed' }, 403);

    let user;
    try { user = await verifyToken(req.headers.get('x-access-token'), team, aud); } catch (e) {
      console.error(`login refused: ${e.message}`);
      return send({ error: 'Not allowed' }, 403);
    }
    let body = null;
    if (req.method === 'POST') {
      body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object') return send({ error: 'invalid JSON' }, 400);
    }
    return send(await handle(sql, new URL(req.url).searchParams.get('route'), body, user));
  } catch (e) {
    if (e.status) return send({ error: e.message }, e.status);
    console.error(String(e?.message || e));
    return send({ error: 'Storage error' }, 500);
  }
});

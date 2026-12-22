// Paper-trade journal: talks to the Worker's /api/journal and /api/trials,
// which store everything in Supabase. No keys in the browser.
import { fetchSeries } from '../data.js';

const API_BASE = (typeof document !== 'undefined'
  && document.querySelector('meta[name="ta-api-base"]')?.content) || '/api';

export async function call(path, body, what = 'Journal unavailable') {
  const res = await fetch(`${API_BASE}${path}`, body
    ? { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { credentials: 'include' });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const reason = res.status === 403 ? 'Not signed in (Access)' : data?.error || `HTTP ${res.status}`;
    throw new Error(`${what}: ${reason}`);
  }
  return data;
}

const NUMERIC = ['qty', 'entry', 'stop', 'target', 'exit', 'stance'];
const toNumbers = (t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, NUMERIC.includes(k) && v !== null && v !== undefined ? Number(v) : v]));

export const loadTrades = () => call('/journal').then((d) => (d.trades || []).map(toNumbers));
export const openTrade = (t) => call('/journal', { action: 'open', trade: t }).then((d) => d.trade);
export const closeTrade = (id, exit, exitReason) => call('/journal', { action: 'close', id, exit, exit_reason: exitReason }).then((d) => d.trade);
export const deleteTrade = (id) => call('/journal', { action: 'delete', id });
export const loadTrials = () => call('/trials').then((d) => d.trials || []);
export const logTrial = (trial) => call('/trials', { action: 'log', trial }).then((d) => d.trial);

/** R multiple: profit or loss in units of the planned risk (entry to stop). */
export function rMultiple(t, price) {
  const risk = Math.abs(t.entry - t.stop);
  if (!risk) return null;
  const move = t.side === 'long' ? price - t.entry : t.entry - price;
  return move / risk;
}

/** Latest prices for open trades, then summary numbers. */
export async function summarizeTrades(trades) {
  const open = trades.filter((t) => t.exit === null || t.exit === undefined);
  const closed = trades.filter((t) => t.exit !== null && t.exit !== undefined);
  const prices = await latestPrices([...new Set(open.map((t) => t.symbol))]);
  const openR = open.map((t) => (prices[t.symbol] ? rMultiple(t, prices[t.symbol]) : 0));
  const closedR = closed.map((t) => rMultiple(t, t.exit));
  return {
    open: open.length,
    closed: closed.length,
    unrealized: openR.reduce((a, b) => a + (b || 0), 0),
    winRate: closed.length ? closedR.filter((r) => r > 0).length / closed.length : 0,
    avgR: closed.length ? closedR.reduce((a, b) => a + b, 0) / closed.length : 0,
    totalR: closedR.reduce((a, b) => a + b, 0),
    prices,
  };
}

export async function latestPrices(symbols) {
  const res = await Promise.allSettled(symbols.map((s) => fetchSeries(s, '1D')));
  return Object.fromEntries(symbols.map((s, i) => [s, res[i].status === 'fulfilled' ? res[i].value.bars.at(-1).close : null]));
}

// Paper-trade journal and Lab test log, stored in Supabase.
// The browser never sees a key: the Worker calls the public.chartroom_*
// functions with the service key (secret SUPABASE_SERVICE_KEY), and only the
// service role may run them.

const SYMBOL_RE = /^[A-Z0-9.\-^=]{1,15}$/;

export class BadRequest extends Error {
  constructor(msg) { super(msg); this.status = 400; }
}

export const num = (v, name, { min = 0, optional = false } = {}) => {
  if ((v === undefined || v === null || v === '') && optional) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= min) throw new BadRequest(`${name} must be a number above ${min}`);
  return n;
};
export const text = (v, max) => (v === undefined || v === null ? null : String(v).slice(0, max));

/** Validate a new trade from the browser; returns the clean object. */
export function cleanTrade(t) {
  if (!t || typeof t !== 'object') throw new BadRequest('trade missing');
  const symbol = String(t.symbol || '').toUpperCase();
  if (!SYMBOL_RE.test(symbol)) throw new BadRequest('invalid symbol');
  const side = t.side === 'short' ? 'short' : t.side === 'long' ? 'long' : null;
  if (!side) throw new BadRequest('side must be long or short');
  const entry = num(t.entry, 'entry');
  const stop = num(t.stop, 'stop');
  if (side === 'long' ? stop >= entry : stop <= entry) throw new BadRequest(`stop must be ${side === 'long' ? 'below' : 'above'} the entry`);
  return {
    symbol, side, entry, stop,
    qty: num(t.qty, 'qty'),
    target: num(t.target, 'target', { optional: true }),
    reason: text(t.reason, 500),
    mood: text(t.mood, 20),
    stance: t.stance === undefined || t.stance === null || t.stance === '' ? null : Number(t.stance),
  };
}

export function cleanTrial(t) {
  if (!t || typeof t !== 'object') throw new BadRequest('trial missing');
  const strategy = text(t.strategy, 60);
  const basket = text(t.basket, 200);
  if (!strategy || !basket) throw new BadRequest('strategy and basket required');
  const params = JSON.stringify(t.params ?? {});
  const result = JSON.stringify(t.result ?? {});
  if (params.length > 8000 || result.length > 8000) throw new BadRequest('trial too large');
  return { strategy, basket, params: JSON.parse(params), result: JSON.parse(result), passed: t.passed === true };
}

export async function rpc(env, fn, args) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    const e = new Error('Journal storage is not configured yet (Supabase key missing on the Worker)');
    e.status = 503;
    throw e;
  }
  const key = env.SUPABASE_SERVICE_KEY;
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`; // legacy JWT keys
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) });
  const body = await res.text();
  if (!res.ok) {
    const e = new Error(`Storage error ${res.status}`);
    e.status = res.status === 400 ? 400 : 502;
    throw e;
  }
  return body ? JSON.parse(body) : null;
}

/** GET → list; POST { action, ... } → change. Returns a plain object for JSON. */
export async function handleJournal(request, env, user) {
  if (request.method === 'GET') return { trades: await rpc(env, 'chartroom_list_trades', {}) };
  const b = await request.json().catch(() => { throw new BadRequest('invalid JSON'); });
  if (b.action === 'open') return { trade: await rpc(env, 'chartroom_open_trade', { p: cleanTrade(b.trade), p_user: user }) };
  if (b.action === 'close') {
    const id = num(b.id, 'id');
    const trade = await rpc(env, 'chartroom_close_trade', { p_id: id, p_exit: num(b.exit, 'exit'), p_reason: text(b.exit_reason, 500) });
    return { trade };
  }
  if (b.action === 'delete') { await rpc(env, 'chartroom_delete_trade', { p_id: num(b.id, 'id') }); return { ok: true }; }
  throw new BadRequest('unknown action');
}

export async function handleTrials(request, env, user) {
  if (request.method === 'GET') return { trials: await rpc(env, 'chartroom_list_trials', {}) };
  const b = await request.json().catch(() => { throw new BadRequest('invalid JSON'); });
  if (b.action === 'log') return { trial: await rpc(env, 'chartroom_log_trial', { p: cleanTrial(b.trial), p_user: user }) };
  throw new BadRequest('unknown action');
}

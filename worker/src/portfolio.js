// Real holdings and watchlist. Each signed-in person sees only their own rows:
// the login email from the verified Access token is passed on every call.
import { BadRequest, num, text, rpc } from './journal.js';
import { SYMBOL_RE } from './yahoo.js';

const symbolOf = (v) => {
  const s = String(v || '').toUpperCase();
  if (!SYMBOL_RE.test(s)) throw new BadRequest('invalid symbol');
  return s;
};

export function cleanHolding(h) {
  if (!h || typeof h !== 'object') throw new BadRequest('holding missing');
  return { symbol: symbolOf(h.symbol), shares: num(h.shares, 'shares'), avg_cost: num(h.avg_cost, 'average cost'), note: text(h.note, 300) };
}

export async function handlePortfolio(request, env, user) {
  if (!user) throw new BadRequest('No login email on this session');
  if (request.method === 'GET') {
    const d = await rpc(env, 'chartroom_get_portfolio', { p_user: user });
    return { holdings: d?.holdings ?? [], watchlist: d?.watchlist ?? [] };
  }
  const b = await request.json().catch(() => { throw new BadRequest('invalid JSON'); });
  if (b.action === 'save') await rpc(env, 'chartroom_save_holding', { p: cleanHolding(b.holding), p_user: user });
  else if (b.action === 'remove') await rpc(env, 'chartroom_remove_holding', { p_symbol: symbolOf(b.symbol), p_user: user });
  else if (b.action === 'watch') await rpc(env, 'chartroom_set_watch', { p_symbol: symbolOf(b.symbol), p_on: b.on !== false, p_user: user });
  else throw new BadRequest('unknown action');
  return { ok: true };
}

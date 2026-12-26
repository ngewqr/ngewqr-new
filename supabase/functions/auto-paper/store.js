// Everything Chartroom stores: input checks and SQL, in one place.
// `sql` is a postgres.js client; every value is a bound parameter.
import { SYMBOL_RE } from '../../../worker/src/yahoo.js';

export class BadRequest extends Error {
  constructor(msg) { super(msg); this.status = 400; }
}

const num = (v, name, optional = false) => {
  if (optional && (v === undefined || v === null || v === '')) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new BadRequest(`${name} must be a number above 0`);
  return n;
};
const text = (v, max) => (v === undefined || v === null ? null : String(v).slice(0, max));
const symbolOf = (v) => {
  const s = String(v || '').toUpperCase();
  if (!SYMBOL_RE.test(s)) throw new BadRequest('invalid symbol');
  return s;
};

export function cleanTrade(t) {
  if (!t || typeof t !== 'object') throw new BadRequest('trade missing');
  const { side } = t;
  const symbol = symbolOf(t.symbol);
  if (side !== 'long' && side !== 'short') throw new BadRequest('side must be long or short');
  const entry = num(t.entry, 'entry');
  const stop = num(t.stop, 'stop');
  if (side === 'long' ? stop >= entry : stop <= entry) throw new BadRequest(`stop must be ${side === 'long' ? 'below' : 'above'} the entry`);
  const stance = t.stance === undefined || t.stance === null || t.stance === '' ? null : Number(t.stance);
  if (Number.isNaN(stance)) throw new BadRequest('invalid stance');
  return { symbol, side, entry, stop, qty: num(t.qty, 'qty'), target: num(t.target, 'target', true), reason: text(t.reason, 500), mood: text(t.mood, 20), stance };
}

export function cleanTrial(t) {
  if (!t || typeof t !== 'object') throw new BadRequest('trial missing');
  const strategy = text(t.strategy, 60);
  const basket = text(t.basket, 200);
  if (!strategy || !basket) throw new BadRequest('strategy and basket required');
  const params = t.params ?? {};
  const result = t.result ?? {};
  if ([params, result].some((x) => JSON.stringify(x).length > 8000)) throw new BadRequest('trial too large');
  return { strategy, basket, params, result, passed: t.passed === true };
}

export function cleanHolding(h) {
  if (!h || typeof h !== 'object') throw new BadRequest('holding missing');
  return { symbol: symbolOf(h.symbol), shares: num(h.shares, 'shares'), avg_cost: num(h.avg_cost, 'average cost'), note: text(h.note, 300) };
}

const rows = (r) => r.map((x) => x.row);
const one = (r) => r[0]?.row ?? null;

// route → what to read, and the changes it accepts. Trades, trials and the
// daily run are shared by everyone allowed in; holdings belong to one login.
const ROUTES = {
  journal: {
    read: async (sql) => ({ trades: rows(await sql`select to_jsonb(t) as row from chartroom.paper_trades t order by opened_at desc limit 500`) }),
    async open(sql, b, user) {
      const t = { ...cleanTrade(b.trade), created_by: user };
      return { trade: one(await sql`insert into chartroom.paper_trades ${sql(t)} returning to_jsonb(paper_trades) as row`) };
    },
    close: async (sql, b) => ({ trade: one(await sql`update chartroom.paper_trades t set exit = ${num(b.exit, 'exit')}, exit_reason = ${text(b.exit_reason, 500)}, closed_at = now()
      where id = ${num(b.id, 'id')} and exit is null returning to_jsonb(t) as row`) }),
    async delete(sql, b) { await sql`delete from chartroom.paper_trades where id = ${num(b.id, 'id')}`; },
  },
  trials: {
    read: async (sql) => ({ trials: rows(await sql`select to_jsonb(t) as row from chartroom.trials t order by created_at desc, id desc limit 300`) }),
    async log(sql, b, user) {
      const t = cleanTrial(b.trial);
      return { trial: one(await sql`insert into chartroom.trials ${sql({ ...t, params: sql.json(t.params), result: sql.json(t.result), created_by: user })} returning to_jsonb(trials) as row`) };
    },
  },
  portfolio: {
    read: async (sql, user) => ({
      holdings: rows(await sql`select to_jsonb(h) - 'owner' - 'created_at' as row from chartroom.holdings h where owner = ${user} order by symbol`),
      watchlist: rows(await sql`select symbol as row from chartroom.watchlist where owner = ${user} order by symbol`),
    }),
    async save(sql, b, user) {
      const h = { ...cleanHolding(b.holding), owner: user };
      const [{ n }] = await sql`select count(*)::int as n from chartroom.holdings where owner = ${user} and symbol <> ${h.symbol}`;
      if (n >= 40) throw new BadRequest('at most 40 holdings');
      await sql`insert into chartroom.holdings ${sql(h)} on conflict (owner, symbol)
        do update set shares = excluded.shares, avg_cost = excluded.avg_cost, note = excluded.note, updated_at = now()`;
    },
    async remove(sql, b, user) { await sql`delete from chartroom.holdings where owner = ${user} and symbol = ${symbolOf(b.symbol)}`; },
    async watch(sql, b, user) {
      const symbol = symbolOf(b.symbol);
      if (b.on === false) { await sql`delete from chartroom.watchlist where owner = ${user} and symbol = ${symbol}`; return; }
      const [{ n }] = await sql`select count(*)::int as n from chartroom.watchlist where owner = ${user} and symbol <> ${symbol}`;
      if (n >= 20) throw new BadRequest('at most 20 watchlist tickers');
      await sql`insert into chartroom.watchlist ${sql({ owner: user, symbol })} on conflict do nothing`;
    },
  },
  auto: {
    async read(sql) {
      const [account] = await sql`select enabled, mode, state from chartroom.auto_account`;
      return {
        ...account,
        days: rows(await sql`select report as row from chartroom.auto_days order by date desc limit 60`),
        trades: rows(await sql`select data as row from chartroom.auto_trades order by id desc limit 200`),
      };
    },
    async set(sql, b, user) {
      if (b.mode !== undefined && !['strict', 'practice'].includes(b.mode)) throw new BadRequest('invalid mode');
      if (b.enabled !== undefined && typeof b.enabled !== 'boolean') throw new BadRequest('invalid switch');
      await sql`update chartroom.auto_account set enabled = coalesce(${b.enabled ?? null}::boolean, enabled), mode = coalesce(${b.mode ?? null}::text, mode),
        state = case when ${b.resume === true}::boolean and state is not null then state || jsonb_build_object('halted', false, 'peak', state->'equity') else state end,
        updated_at = now(), updated_by = ${user}`;
    },
  },
};

/** One portal request: no body reads, a body with an action changes something. */
export async function handle(sql, route, body, user) {
  if (!user) throw new BadRequest('No login email on this session');
  const r = Object.hasOwn(ROUTES, route) ? ROUTES[route] : null;
  if (!r) throw new BadRequest('unknown route');
  if (!body) return r.read(sql, user);
  if (body.action === 'read' || !Object.hasOwn(r, body.action)) throw new BadRequest('unknown action');
  return (await r[body.action](sql, body, user)) ?? { ok: true };
}

// ── The daily run ─────────────────────────────────────────────────────────
export async function loadRun(sql) {
  const [account] = await sql`select enabled, mode, state from chartroom.auto_account`;
  return { ...account, ...(await ROUTES.trials.read(sql)) };
}

/** All or nothing, and only if no other run saved since this one loaded. */
export const saveRun = (sql, prev, { state, days, trades }) => sql.begin(async (tx) => {
  const [{ last }] = await tx`select state->>'lastDate' as last from chartroom.auto_account for update`;
  if (last !== prev) throw new Error(`another run already saved ${last}`);
  await tx`update chartroom.auto_account set state = ${tx.json(state)}, updated_at = now()`;
  await tx`insert into chartroom.auto_days (date, report) select (d->>'date')::date, d from jsonb_array_elements(${tx.json(days)}) d`;
  await tx`insert into chartroom.auto_trades (exit_date, data) select (t->>'exitDate')::date, t from jsonb_array_elements(${tx.json(trades)}) t`;
});

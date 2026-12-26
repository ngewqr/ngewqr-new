// Automatic paper trading, one session at a time. Pure: no clock, no network.
// The daily run, the tests and the historical replay all call step().
//
// Same timing as the Lab: a rule reads bars up to a close, the order fills at
// the NEXT open, the stop is live from that day on, a gap through the stop
// fills at the open, and the trade ends at the close `hold` days after the
// signal. Costs are charged on entry and exit. Long only, whole shares, no
// borrowing.

import { STRATEGIES, byStrategyId, context } from './backtest.js';

export const LIMITS = { start: 10000, riskPct: 1, maxOpen: 3, dayStop: -0.03, maxDrawdown: -0.15, costBps: 10, minLoaded: 0.9 };
export const freshState = () => ({ cash: LIMITS.start, positions: [], pending: [], peak: LIMITS.start, equity: LIMITS.start, lastDate: null, halted: false });

/**
 * Which rules may trade, from the Lab log (newest first). Only the latest test
 * of each rule on each ticker list counts, so a later fail switches it off.
 * mode 'strict': passed all four gates. 'practice': also three of four, as
 * long as the t-stat gate is one of the three.
 */
export function activeRules(trials, mode = 'strict') {
  const seen = new Set();
  const out = [];
  for (const t of trials) {
    const key = `${t.strategy}|${t.basket}`;
    if (seen.has(key)) continue;
    const r = t.result || {};
    const p = t.params || {};
    if (!r.setting || !byStrategyId(t.strategy) || !p.symbols?.length || !p.moods?.length) continue; // logged before settings were saved
    seen.add(key);
    const g = r.gates || [];
    const near = g[0] === true && g.filter(Boolean).length >= 3;
    if (t.passed || (mode === 'practice' && near)) out.push({ id: t.strategy, name: byStrategyId(t.strategy).name, basket: t.basket, symbols: p.symbols, moods: p.moods, setting: r.setting, t: r.t ?? 0, passed: !!t.passed });
  }
  return out.sort((a, b) => b.t - a.t);
}

/** Bars → everything step() needs for one ticker. */
export function prepareTicker(symbol, sector, bars) {
  return { symbol, sector, c: context(bars), at: new Map(bars.map((b, i) => [b.time, i])) };
}

/** Last date whose session has finished (New York, 20 minutes after the close). */
export function lastFinishedSession(dates, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  const today = `${p.year}-${p.month}-${p.day}`;
  const done = Number(p.hour) * 60 + Number(p.minute) >= 16 * 60 + 20;
  return dates.filter((d) => d < today || (d === today && done)).at(-1) ?? null;
}

// Yahoo rescales past prices after splits and dividends. Move stored prices
// onto the current scale; the value of the holding does not change.
function rescale(x, tk, date, field) {
  const i = tk?.at.get(date);
  if (i === undefined) return x;
  const f = tk.c[field][i] / x.ref;
  if (!(f > 0) || Math.abs(f - 1) < 1e-9) return x;
  const y = { ...x, ref: x.ref * f };
  if (x.shares) Object.assign(y, { shares: x.shares / f, entry: x.entry * f, stop: x.stop * f, last: x.last * f });
  else y.stopDist = x.stopDist * f;
  return y;
}

/**
 * Process one finished session.
 * @param state   from freshState() or the previous step
 * @param date    YYYY-MM-DD
 * @param tickers Map symbol → prepareTicker()
 * @param opts    { rules, marketMood, enabled, loaded } loaded = share of tickers with prices
 * @returns { state, report, closed }
 */
export function step(state, date, tickers, { rules, marketMood = null, enabled = true, loaded = 1 }) {
  if (state.lastDate && date <= state.lastDate) throw new Error(`${date} was already processed`);
  const cost = LIMITS.costBps / 10000;
  let { cash } = state;
  const notes = [];
  const opened = [];
  const closed = [];
  const blocked = [];
  const before = state.equity;
  let positions = state.positions.map((p) => rescale(p, tickers.get(p.symbol), p.entryDate, 'open'));

  // 1. Yesterday's approved orders fill at today's open.
  for (const raw of state.pending) {
    const tk = tickers.get(raw.symbol);
    const i = tk?.at.get(date);
    if (i === undefined) { notes.push(`${raw.symbol}: no price for ${date}, order cancelled`); continue; }
    const o = rescale(raw, tk, raw.signalDate, 'close');
    const entry = tk.c.open[i];
    const stop = entry - o.stopDist;
    const affordable = Math.floor(cash / (entry * (1 + cost)));
    const shares = Math.min(Math.floor((before * LIMITS.riskPct) / 100 / o.stopDist), affordable);
    if (!(stop > 0) || shares < 1) { notes.push(`${o.symbol}: not enough cash or risk budget for one share, order cancelled`); continue; }
    cash -= shares * entry * (1 + cost);
    const p = { symbol: o.symbol, sector: o.sector, rule: o.rule, reason: o.reason, mood: o.mood, signalDate: o.signalDate, entryDate: date, entry, ref: entry, stop, shares, hold: o.hold, last: entry, risk: shares * o.stopDist, paid: shares * entry * (1 + cost) };
    positions.push(p);
    opened.push({ symbol: p.symbol, shares, entry, stop, rule: p.rule });
  }

  // 2. Stops and time exits.
  positions = positions.filter((p) => {
    const tk = tickers.get(p.symbol);
    const i = tk?.at.get(date);
    if (i === undefined) { notes.push(`${p.symbol}: no price for ${date}, carried at the last price`); return true; }
    const held = i - (tk.at.get(p.signalDate) ?? i);
    let exit = null;
    let why = '';
    if (tk.c.low[i] <= p.stop) {
      exit = Math.min(tk.c.open[i], p.stop);
      why = tk.c.open[i] < p.stop ? 'Opened below the stop' : 'Stop reached';
    } else if (held >= p.hold) { exit = tk.c.close[i]; why = `Time limit of ${p.hold} days`; }
    if (exit === null) { p.last = tk.c.close[i]; return true; }
    const got = p.shares * exit * (1 - cost);
    cash += got;
    const pnl = got - p.paid;
    closed.push({ symbol: p.symbol, rule: p.rule, reason: p.reason, mood: p.mood, entryDate: p.entryDate, exitDate: date, shares: p.shares, entry: p.entry, stop: p.stop, exit, why, pnl, r: pnl / p.risk });
    return false;
  });

  // 3. Mark to market, then the account-level stops.
  const equity = cash + positions.reduce((a, p) => a + p.shares * p.last, 0);
  const peak = Math.max(state.peak, equity);
  const dayPct = before ? equity / before - 1 : 0;
  const drawdown = equity / peak - 1;
  const halted = state.halted || drawdown <= LIMITS.maxDrawdown;
  let stopAll = null;
  if (!enabled) stopAll = 'The off switch is on';
  else if (halted) stopAll = `Halted: the account fell ${Math.abs(LIMITS.maxDrawdown * 100)}% from its peak`;
  else if (dayPct <= LIMITS.dayStop) stopAll = `Stopped for the day: down ${Math.abs(dayPct * 100).toFixed(1)}%`;
  else if (loaded < LIMITS.minLoaded) stopAll = `Only ${(loaded * 100).toFixed(0)}% of prices loaded`;
  else if (marketMood === 'freefall') stopAll = 'The market is in Free fall: no new longs';
  else if (!rules.length) stopAll = 'No rule has passed the Lab';

  // 4. New signals at this close, strongest rule first, then most traded.
  const found = [];
  for (const rule of rules) {
    const s = byStrategyId(rule.id);
    for (const symbol of rule.symbols) {
      const tk = tickers.get(symbol);
      const i = tk?.at.get(date);
      if (i === undefined || tk.c.atr[i] === null || !rule.moods.includes(tk.c.mood[i]) || !s.entry(tk.c, i)) continue;
      const traded = tk.c.bars.slice(Math.max(0, i - 19), i + 1).reduce((a, b) => a + b.close * b.volume, 0);
      found.push({ rule, tk, i, traded });
    }
  }
  found.sort((a, b) => b.rule.t - a.rule.t || b.traded - a.traded || (a.tk.symbol < b.tk.symbol ? -1 : 1));
  const pending = [];
  for (const { rule, tk, i } of found) {
    const { symbol, sector } = tk;
    const book = [...positions, ...pending];
    const stopDist = rule.setting.stopAtr * tk.c.atr[i];
    let no = stopAll;
    if (!no && book.some((x) => x.symbol === symbol)) no = 'Already held';
    if (!no && book.length >= LIMITS.maxOpen) no = `Already ${LIMITS.maxOpen} open trades`;
    if (!no && sector !== 'ETF' && book.some((x) => x.sector === sector)) no = `Already a trade in ${sector}`;
    if (!no && (equity * LIMITS.riskPct) / 100 / stopDist < 1) no = 'One share would risk more than the limit';
    if (no) { blocked.push({ symbol, rule: rule.name, why: no }); continue; }
    pending.push({ symbol, sector, rule: rule.name, reason: s1(rule.id), mood: tk.c.mood[i], signalDate: date, ref: tk.c.close[i], stopDist, hold: rule.setting.hold });
  }

  return {
    state: { cash, positions, pending, peak, equity, lastDate: date, halted },
    closed,
    report: {
      date, mood: marketMood, rules: rules.map((r) => ({ name: r.name, basket: r.basket, passed: r.passed })), equity, dayPct, drawdown,
      opened, closed: closed.map(({ symbol, exit, pnl, r, why }) => ({ symbol, exit, pnl, r, why })), orders: pending.map(({ symbol, rule }) => ({ symbol, rule })),
      signals: found.length, blockedCount: blocked.length, blocked: blocked.slice(0, 12), stopped: stopAll, notes,
    },
  };
}
const s1 = (id) => byStrategyId(id).sentence;

export const RULE_COUNT = STRATEGIES.length;

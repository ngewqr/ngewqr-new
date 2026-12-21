// Backtest exam: walk-forward tests with costs, and four gates. Pure.
//
// Rules that keep it honest:
// - A strategy decides at the close of day i using days 0..i only, and
//   enters at the NEXT day's open. Stops are checked from that day on.
// - Settings are chosen on a tuning stretch, then judged only on the next
//   stretch the choice never saw. Only those unseen stretches count.
// - Every trade pays costs on entry and exit.
// - The bar for "real" rises with the number of versions tried.

import { smaValues } from '../indicators/sma.js';
import { rsiValues } from '../indicators/rsi.js';
import { macdValues } from '../indicators/macd.js';
import { bollingerValues } from '../indicators/bollinger.js';
import { atrValues } from '../indicators/atr.js';
import { adxValues } from '../indicators/adx.js';
import { squeezeValues } from '../indicators/squeeze.js';
import { rollingHighLow } from '../indicators/util.js';
import { moodSeries } from './mood.js';
import { tstat, strongBar } from './stats.js';

export const GRID = [];
for (const hold of [5, 10, 20]) for (const stopAtr of [1.5, 2, 3]) GRID.push({ hold, stopAtr });

const ALL_MOODS = ['calm', 'ranging', 'nervous', 'freefall'];

/** The strategy library. Each entry(c, i) may read series values at index ≤ i only. */
export const STRATEGIES = [
  {
    id: 'breakout',
    name: '20-day breakout',
    sentence: 'Buy when the close breaks above the highest high of the previous 20 days while ADX is 20 or more.',
    why: 'Trends tend to persist once under way.',
    moods: ['calm', 'nervous'],
    entry: (c, i) => i > 0 && c.hh20[i - 1] !== null && c.close[i] > c.hh20[i - 1] && c.adx[i] !== null && c.adx[i] >= 20,
  },
  {
    id: 'macd-trend',
    name: 'Momentum in an uptrend',
    sentence: 'Buy when MACD crosses above its signal line while the close is above the 200-day average.',
    why: 'Momentum resuming inside an established uptrend.',
    moods: ['calm', 'ranging'],
    entry: (c, i) => i > 0 && c.sma200[i] !== null && c.close[i] > c.sma200[i]
      && c.macd[i - 1] !== null && c.sig[i - 1] !== null && c.macd[i - 1] <= c.sig[i - 1] && c.macd[i] > c.sig[i],
  },
  {
    id: 'oversold-bounce',
    name: 'Oversold bounce in an uptrend',
    sentence: 'Buy when RSI(14) falls below 30 while the close is above the 200-day average.',
    why: 'Sharp dips inside uptrends are often overreactions that partly snap back.',
    moods: ALL_MOODS,
    entry: (c, i) => i > 0 && c.sma200[i] !== null && c.close[i] > c.sma200[i]
      && c.rsi[i - 1] !== null && c.rsi[i - 1] >= 30 && c.rsi[i] < 30,
  },
  {
    id: 'band-fade',
    name: 'Lower-band fade in a range',
    sentence: 'Buy when the close falls below the lower Bollinger band (20, 2).',
    why: 'In a range, moves to the edges tend to fade back toward the middle.',
    moods: ['ranging'],
    entry: (c, i) => i > 0 && c.bbLower[i] !== null && c.close[i] < c.bbLower[i] && c.close[i - 1] >= c.bbLower[i - 1],
  },
  {
    id: 'squeeze-release',
    name: 'Squeeze release',
    sentence: 'Buy when a Bollinger-inside-Keltner squeeze ends with positive momentum.',
    why: 'Quiet, compressed periods tend to end in a larger move.',
    moods: ['calm', 'ranging'],
    entry: (c, i) => i > 0 && c.sqOn[i - 1] === true && c.sqOn[i] === false && c.sqMom[i] !== null && c.sqMom[i] > 0,
  },
  {
    id: 'gap-recover',
    name: 'Gap down, recovered',
    sentence: "Buy when the open is below the previous day's low but the close finishes above the open.",
    why: 'The selling at the open was an overreaction that buyers rejected the same day.',
    moods: ALL_MOODS,
    entry: (c, i) => i > 0 && c.open[i] < c.low[i - 1] && c.close[i] > c.open[i],
  },
];

export const byStrategyId = (id) => STRATEGIES.find((s) => s.id === id);

/** Everything a strategy may look at, computed once per ticker. */
export function context(bars) {
  const close = bars.map((b) => b.close);
  const { macd, signal } = macdValues(close);
  const bb = bollingerValues(close, 20, 2);
  const sq = squeezeValues(bars);
  const ms = moodSeries(bars);
  return {
    bars,
    time: bars.map((b) => b.time),
    open: bars.map((b) => b.open),
    high: bars.map((b) => b.high),
    low: bars.map((b) => b.low),
    close,
    sma200: smaValues(close, 200),
    rsi: rsiValues(close, 14),
    macd,
    sig: signal,
    bbLower: bb.lower,
    atr: atrValues(bars, 14),
    adx: adxValues(bars, 14).adx,
    hh20: rollingHighLow(bars, 20).hh,
    sqOn: sq.on,
    sqMom: sq.momentum,
    mood: ms.map((x) => x?.mood ?? null),
  };
}

/**
 * Simulate one strategy with one setting over a ticker's whole history.
 * Returns the trades and a per-day strategy return (0 when not in a trade),
 * net of costs. `costBps` is charged on entry and again on exit.
 */
export function simulate(c, strategy, { hold, stopAtr }, { costBps = 10, moods = null } = {}) {
  const n = c.close.length;
  const daily = new Array(n).fill(0);
  const trades = [];
  const cost = costBps / 10000;
  const allowed = moods ? new Set(moods) : null;
  let i = 0;
  while (i < n - 1) {
    const ok = strategy.entry(c, i) && c.atr[i] !== null && (!allowed || (c.mood[i] && allowed.has(c.mood[i])));
    if (!ok) { i++; continue; }
    const e = i + 1;
    const entry = c.open[e];
    const stop = entry - stopAtr * c.atr[i];
    let exitI = Math.min(i + hold, n - 1);
    let exit = c.close[exitI];
    let reason = 'time';
    for (let j = e; j <= Math.min(i + hold, n - 1); j++) {
      if (c.low[j] <= stop) {
        exitI = j;
        exit = Math.min(c.open[j], stop); // a gap through the stop fills at the open
        reason = 'stop';
        break;
      }
    }
    // Daily returns while in the trade (mark to market at each close).
    let prev = entry;
    for (let j = e; j <= exitI; j++) {
      const px = j === exitI ? exit : c.close[j];
      let r = px / prev - 1;
      if (j === e) r = (1 + r) * (1 - cost) - 1;
      if (j === exitI) r = (1 + r) * (1 - cost) - 1;
      daily[j] = (1 + daily[j]) * (1 + r) - 1;
      prev = px;
    }
    trades.push({ signalI: i, entryI: e, exitI, entry, exit, reason, ret: (exit / entry) * (1 - cost) ** 2 - 1 });
    i = exitI + 1;
  }
  return { trades, daily };
}

const compound = (rs) => rs.reduce((a, r) => a * (1 + r), 1) - 1;

function maxDrawdown(rs) {
  let eq = 1;
  let peak = 1;
  let mdd = 0;
  for (const r of rs) {
    eq *= 1 + r;
    peak = Math.max(peak, eq);
    mdd = Math.min(mdd, eq / peak - 1);
  }
  return mdd;
}

/**
 * Walk-forward exam over a basket of tickers (aligned by date).
 * @param baskets [{ symbol, bars }]
 * @returns windows, out-of-sample trades and daily returns, buy-and-hold.
 */
export function walkForward(baskets, strategy, { tuneDays = 504, testDays = 126, warmup = 260, costBps = 10, moods = null } = {}) {
  // Align on the dates every ticker has.
  const common = baskets.map((b) => new Set(b.bars.map((x) => x.time))).reduce((a, s) => new Set([...a].filter((t) => s.has(t))));
  const dates = [...common].sort();
  const series = baskets.map((b) => {
    const bars = b.bars.filter((x) => common.has(x.time));
    const c = context(bars);
    return { symbol: b.symbol, c, sims: GRID.map((g) => simulate(c, strategy, g, { costBps, moods })) };
  });
  const n = dates.length;
  const windows = [];
  const oosDaily = new Array(n).fill(null);
  const bhDaily = new Array(n).fill(null);
  const oosTrades = [];
  for (let t0 = warmup + tuneDays; t0 < n; t0 += testDays) {
    const tuneA = t0 - tuneDays;
    const t1 = Math.min(n, t0 + testDays);
    // Choose the setting with the best total trade return on the tuning stretch.
    let best = 0;
    let bestScore = -Infinity;
    GRID.forEach((g, k) => {
      let score = 0;
      for (const s of series) for (const tr of s.sims[k].trades) if (tr.signalI >= tuneA && tr.exitI < t0) score += tr.ret;
      if (score > bestScore) { bestScore = score; best = k; }
    });
    const trades = [];
    for (let d = t0; d < t1; d++) {
      let sum = 0;
      let bh = 0;
      for (const s of series) {
        sum += s.sims[best].daily[d];
        bh += s.c.close[d] / s.c.close[d - 1] - 1;
      }
      oosDaily[d] = sum / series.length;
      bhDaily[d] = bh / series.length;
    }
    for (const s of series) for (const tr of s.sims[best].trades) if (tr.signalI >= t0 && tr.signalI < t1) trades.push({ ...tr, symbol: s.symbol });
    oosTrades.push(...trades);
    const strat = oosDaily.slice(t0, t1);
    const hold = bhDaily.slice(t0, t1);
    windows.push({
      tuneFrom: dates[tuneA], testFrom: dates[t0], testTo: dates[t1 - 1],
      setting: GRID[best], trades: trades.length,
      ret: compound(strat), bh: compound(hold), dd: maxDrawdown(strat), bhDd: maxDrawdown(hold),
    });
  }
  const oos = oosDaily.filter((x) => x !== null);
  const bh = bhDaily.filter((x) => x !== null);
  const oosDates = dates.filter((_, i) => oosDaily[i] !== null);
  return { dates: oosDates, windows, trades: oosTrades, daily: oos, bhDaily: bh, symbols: series.map((s) => s.symbol) };
}

/**
 * The four gates. `versions` = how many strategy versions have been tried in
 * total (including this run's settings); it raises the t-stat bar.
 */
export function gates(exam, { versions = GRID.length, costBps = 10 } = {}) {
  const rets = exam.trades.map((t) => t.ret);
  const t = tstat(rets);
  const bar = strongBar(versions);
  const total = compound(exam.daily);
  const bhTotal = compound(exam.bhDaily);
  const dd = maxDrawdown(exam.daily);
  const bhDd = maxDrawdown(exam.bhDaily);
  const withTrades = exam.windows.filter((w) => w.trades > 0);
  const winShare = withTrades.length ? withTrades.filter((w) => w.ret > 0).length / withTrades.length : 0;
  const extra = costBps / 10000;
  const doubled = rets.map((r) => (1 + r) * (1 - extra) ** 2 - 1);
  const sorted = [...rets].sort((a, b) => b - a);
  const withoutBest = sorted.slice(1);
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const checks = [
    { id: 'windows', label: `Profitable in at least 60% of test windows with trades (${(winShare * 100).toFixed(0)}% of ${withTrades.length})`, pass: withTrades.length >= 3 && winShare >= 0.6 },
    { id: 'costs', label: `Still profitable with costs doubled (average trade ${((mean(doubled) ?? 0) * 100).toFixed(2)}%)`, pass: (mean(doubled) ?? -1) > 0 },
    { id: 'best', label: `Still profitable without its single best trade (average ${((mean(withoutBest) ?? 0) * 100).toFixed(2)}%)`, pass: (mean(withoutBest) ?? -1) > 0 },
  ];
  const list = [
    { id: 'tstat', name: `t-stat ≥ ${bar.toFixed(2)}`, detail: `t = ${t === null ? 'n/a' : t.toFixed(2)} on ${rets.length} unseen trades; the bar rises with ${versions} versions tried`, pass: t !== null && t >= bar },
    { id: 'beats', name: 'Beats buy-and-hold after costs', detail: `${(total * 100).toFixed(1)}% vs ${(bhTotal * 100).toFixed(1)}% for holding the same tickers over the same unseen stretches`, pass: total > bhTotal },
    { id: 'drawdown', name: 'Smaller drawdown than holding', detail: `worst drop ${(dd * 100).toFixed(1)}% vs ${(bhDd * 100).toFixed(1)}%`, pass: dd > bhDd },
    { id: 'robust', name: 'Survives the robustness checks', detail: checks.map((c) => `${c.pass ? '✓' : '✗'} ${c.label}`).join(' · '), pass: checks.every((c) => c.pass), checks },
  ];
  return {
    gates: list,
    passed: list.every((g) => g.pass),
    summary: { trades: rets.length, avgTrade: mean(rets), winRate: rets.length ? rets.filter((r) => r > 0).length / rets.length : null, t, bar, total, bhTotal, dd, bhDd, exposure: exam.daily.length ? exam.daily.filter((r) => r !== 0).length / exam.daily.length : 0 },
  };
}

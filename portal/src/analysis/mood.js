// Market mood: Calm, Ranging, Nervous or Free fall, from numbers you can check
// by hand. Pure; runs on daily bars; a label at bar t uses bars 0..t only.
//
// Raw reading for a day (first rule that matches):
//   Free fall  the last 10 days fell at least 5% AND more than 2 "normal"
//              10-day moves (normal = daily volatility measured before the
//              drop × √10), and the close is below its 50-day average
//   Nervous    20-day volatility is in the top 20% of the past year
//   Calm       a clear trend: ADX(14) at least 20
//   Ranging    otherwise: no clear trend
// The label only switches after the same raw reading `confirm` days in a row,
// so one odd day doesn't flip it.

import { adxValues } from '../indicators/adx.js';
import { smaValues } from '../indicators/sma.js';

export const MOODS = {
  calm: { id: 'calm', label: 'Calm', tone: 'bull', play: 'Trends tend to persist: trend-following setups fit best.' },
  ranging: { id: 'ranging', label: 'Ranging', tone: 'info', play: 'No clear trend: moves toward the edges of the range tend to fade.' },
  nervous: { id: 'nervous', label: 'Nervous', tone: 'warn', play: 'Volatility is high: smaller size and wider stops fit this mood.' },
  freefall: { id: 'freefall', label: 'Free fall', tone: 'bear', play: 'Sharp decline under way: new long positions carry the most risk here.' },
};

const DAYS = 252;

/** Annualized 20-day realized volatility, index-aligned (null during warm-up). */
export function realizedVol(closes, n = 20) {
  const out = new Array(closes.length).fill(null);
  for (let i = n; i < closes.length; i++) {
    let s = 0;
    let s2 = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const r = Math.log(closes[j] / closes[j - 1]);
      s += r;
      s2 += r * r;
    }
    const m = s / n;
    out[i] = Math.sqrt(Math.max(0, (s2 - n * m * m) / (n - 1)) * DAYS);
  }
  return out;
}

/** Share of the trailing year's values (current included) at or below the current value. */
function pctRank(values, i, look = DAYS, minCount = 126) {
  const v = values[i];
  if (v === null) return null;
  let n = 0;
  let below = 0;
  for (let j = Math.max(0, i - look + 1); j <= i; j++) {
    if (values[j] === null) continue;
    n++;
    if (values[j] <= v) below++;
  }
  return n >= minCount ? below / n : null;
}

export function moodSeries(bars, { confirm = 2, trendAdx = 20, nervousPct = 0.8, dropSigmas = 2, minDrop = 0.05 } = {}) {
  const closes = bars.map((b) => b.close);
  const { adx } = adxValues(bars, 14);
  const vol = realizedVol(closes, 20);
  const sma50 = smaValues(closes, 50);
  const out = [];
  let label = null;
  let streakRaw = null;
  let streak = 0;
  for (let i = 0; i < bars.length; i++) {
    const volPct = pctRank(vol, i);
    const pre = i >= 10 ? vol[i - 10] : null;
    const ret10 = i >= 10 ? closes[i] / closes[i - 10] - 1 : null;
    const move10 = pre !== null ? (pre / Math.sqrt(DAYS)) * Math.sqrt(10) : null;
    const drop = ret10 !== null && move10 ? ret10 / move10 : null;
    if (volPct === null || adx[i] === null || sma50[i] === null || drop === null) {
      out.push(null);
      continue;
    }
    let raw;
    if (drop <= -dropSigmas && ret10 <= -minDrop && closes[i] < sma50[i]) raw = 'freefall';
    else if (volPct >= nervousPct) raw = 'nervous';
    else if (adx[i] >= trendAdx) raw = 'calm';
    else raw = 'ranging';
    streak = raw === streakRaw ? streak + 1 : 1;
    streakRaw = raw;
    const switched = label === null || (raw !== label && streak >= confirm);
    if (switched) label = raw;
    out.push({
      mood: label,
      raw,
      switched: switched && i > 0 && out.at(-1)?.mood !== label,
      adx: adx[i],
      vol: vol[i],
      volPct,
      ret10,
      drop,
      reason: reasonFor(raw, { drop, volPct, adx: adx[i], ret10 }),
    });
  }
  return out;
}

function reasonFor(raw, { drop, volPct, adx, ret10 }) {
  const pct = (x) => `${(x * 100).toFixed(0)}%`;
  if (raw === 'freefall') return `Fell ${pct(-ret10)} in 10 days, ${(-drop).toFixed(1)}× a normal 10-day move, below its 50-day average`;
  if (raw === 'nervous') return `Volatility higher than ${pct(volPct)} of the past year`;
  if (raw === 'calm') return `Clear trend (ADX ${adx.toFixed(0)}) with volatility in the lower ${pct(volPct)} of the year`;
  return `No clear trend (ADX ${adx.toFixed(0)}), volatility in the lower ${pct(volPct)} of the year`;
}

/** Current mood with its details, or null if there is not enough history. */
export function currentMood(bars, opts) {
  const s = moodSeries(bars, opts);
  const last = s.at(-1);
  if (!last) return null;
  let since = s.length - 1;
  while (since > 0 && s[since - 1]?.mood === last.mood) since--;
  return { ...last, ...MOODS[last.mood], since: bars[since].time, days: s.length - since };
}

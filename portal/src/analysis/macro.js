// Economy and market readings. Pure functions over [[date, value]] series.

export const last = (rows) => rows?.at(-1) ?? null;

/** Last value on or before `date`. */
export function valueAt(rows, date) {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i][0] <= date) return rows[i];
  return null;
}
export function yearsBefore(date, n) {
  return `${Number(date.slice(0, 4)) - n}${date.slice(4)}`;
}

/** Monthly index → year-on-year change (fraction), only where the same month a year earlier exists. */
export function yoy(rows) {
  const by = new Map(rows);
  return rows.flatMap(([d, v]) => { const p = by.get(yearsBefore(d, 1)); return p ? [[d, v / p - 1]] : []; });
}

/** Keep about `n` evenly spaced points, always including the last. */
export function thinRows(rows, n = 120) {
  const step = Math.ceil(rows.length / n);
  return step <= 1 ? rows : rows.filter((_, i) => (rows.length - 1 - i) % step === 0);
}

const pp = (v, dp = 2) => `${v.toFixed(dp)}%`;
const dir = (d, small) => (Math.abs(d) < small ? 'little changed from' : d > 0 ? 'up from' : 'down from');

/** Cards for the economy section. s = series map from /api/macro (percent units). */
export function economyCards(s) {
  const cards = [];
  const add = (id, name, rows, { f = pp, small = 0.1, read }) => {
    if (!rows?.length) return;
    const [date, v] = last(rows);
    const ago = valueAt(rows, yearsBefore(date, 1));
    cards.push({ id, name, date, value: v, text: f(v), change: ago ? `${dir(v - ago[1], small)} ${f(ago[1])} a year ago` : '', read: read(v, ago ? v - ago[1] : 0), rows: thinRows(rows), f });
  };
  add('fed', 'Fed policy rate', s.FEDFUNDS, { read: (v, d) => (d < -0.1 ? 'The Fed has been cutting: borrowing is getting cheaper.' : d > 0.1 ? 'The Fed has been raising: borrowing is getting dearer.' : 'The Fed has been on hold.') });
  add('cpi', 'Inflation (CPI, yearly)', s.CPIAUCSL && yoy(s.CPIAUCSL).map(([d, v]) => [d, v * 100]), { f: (v) => pp(v, 1), small: 0.2, read: (v) => (v > 3 ? 'Well above the Fed\'s 2% goal.' : v > 2.3 ? 'Above the Fed\'s 2% goal.' : v >= 1.5 ? 'Close to the Fed\'s 2% goal.' : 'Below the Fed\'s 2% goal.') });
  add('pce', 'Core PCE inflation (yearly)', s.PCEPILFE && yoy(s.PCEPILFE).map(([d, v]) => [d, v * 100]), { f: (v) => pp(v, 1), small: 0.2, read: () => 'The Fed\'s preferred measure: excludes food and energy.' });
  add('jobs', 'Unemployment', s.UNRATE, { f: (v) => pp(v, 1), small: 0.2, read: (v, d) => (d >= 0.5 ? 'Rising noticeably: often seen when the economy slows.' : d <= -0.3 ? 'Falling: the job market is tightening.' : 'Fairly steady.') });
  add('y10', '10-year Treasury yield', s.DGS10, { read: (v, d) => (d > 0.25 ? 'Higher long-term rates weigh on expensive growth stocks and property.' : d < -0.25 ? 'Lower long-term rates ease pressure on stock valuations.' : 'Long-term rates are roughly where they were.') });
  add('curve', '10-year minus 2-year yield', s.T10Y2Y, { read: (v) => (v < 0 ? 'Inverted: has come before most US recessions, with a long and uneven delay.' : v < 0.5 ? 'Positive but flat.' : 'Normal upward slope.') });
  add('be', 'Expected inflation (10-year)', s.T10YIE, { read: (v) => (v > 2.6 ? 'Bond investors expect inflation to stay above goal.' : v < 1.8 ? 'Bond investors expect low inflation.' : 'Bond investors expect inflation near goal.') });
  add('credit', 'Risky-company borrowing gap', s.BAMLH0A0HYM2, { read: (v) => (v >= 6 ? 'Lenders are demanding a lot extra: credit stress.' : v >= 4.5 ? 'Lenders are getting cautious.' : 'Lenders are relaxed about risk.') });
  return cards;
}

/** Percent change over the last n bars (fraction). */
export const changeOver = (bars, n) => (bars.length > n ? bars.at(-1).close / bars.at(-1 - n).close - 1 : null);

/**
 * Sector rotation versus SPY: 3-month lead shows strength, 1-month lead shows
 * where it is heading. Both relative to SPY.
 */
export function rotation(sectors, spy) {
  const b1 = changeOver(spy, 21);
  const b3 = changeOver(spy, 63);
  return sectors.map((s) => {
    const r1 = changeOver(s.bars, 21);
    const r3 = changeOver(s.bars, 63);
    if (r1 === null || r3 === null || b1 === null || b3 === null) return { ...s, rel1: null, rel3: null, phase: 'No data', tone: 'info' };
    const rel1 = r1 - b1;
    const rel3 = r3 - b3;
    const [phase, tone] = rel3 >= 0 ? (rel1 >= 0 ? ['Leading', 'bull'] : ['Fading', 'warn']) : rel1 >= 0 ? ['Improving', 'info'] : ['Lagging', 'bear'];
    return { ...s, r1, r3, rel1, rel3, phase, tone };
  }).sort((a, b) => (b.rel3 ?? -9) - (a.rel3 ?? -9));
}

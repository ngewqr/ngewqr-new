// Turns company data into plain, descriptive readings. Pure functions.
// Labels describe the numbers; none of them is an instruction to trade.
import { STOCKS } from '../scan/universe.js';
import { share, signed, times, num } from '../ui/format.js';

const SECTOR_MAP = {
  'Financial Services': 'Financials', 'Communication Services': 'Communication', 'Consumer Cyclical': 'Consumer Discretionary', 'Consumer Defensive': 'Consumer Staples', 'Basic Materials': 'Materials',
};

/** Up to `max` large companies from the same sector (our scanner list). */
export function peersFor(symbol, yahooSector, max = 6) {
  const sector = STOCKS.find((s) => s.symbol === symbol)?.sector || SECTOR_MAP[yahooSector] || yahooSector;
  return STOCKS.filter((s) => s.sector === sector && s.symbol !== symbol).slice(0, max).map((s) => s.symbol);
}

export function median(xs) {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const isFinancial = (c) => /financial/i.test(c.profile?.sector || '');
const pos = (v) => (typeof v === 'number' && v > 0 ? v : null);
const has = (v) => typeof v === 'number' && Number.isFinite(v);

export function businessView(c) {
  const m = c.metrics;
  const g = m.revenueGrowth;
  if (!has(g) && !has(m.netMargin)) return { id: 'business', name: 'Business', label: 'No data', tone: 'info', text: 'No company accounts for this ticker.', points: [] };
  const points = [];
  let label = 'Steady';
  let tone = 'info';
  if (has(g)) {
    if (g >= 0.1) { label = 'Growing fast'; tone = 'bull'; } else if (g >= 0.02) { label = 'Growing'; tone = 'bull'; } else if (g < -0.02) { label = 'Shrinking'; tone = 'bear'; }
    if (g >= 0.1) points.push({ tone: 'bull', text: `Sales grew ${share(g)} on a year earlier.` });
    if (g < -0.02) points.push({ tone: 'bear', text: `Sales fell ${share(-g)} on a year earlier.` });
  }
  if (has(m.netMargin)) {
    if (m.netMargin < 0) { label = has(g) && g >= 0.02 ? 'Growing, but losing money' : 'Losing money'; tone = 'bear'; points.push({ tone: 'bear', text: 'The company made a loss over the past year.' }); }
    else if (m.netMargin >= 0.2) points.push({ tone: 'bull', text: `Keeps ${share(m.netMargin, 0)} of sales as profit, a high margin.` });
  }
  if (!isFinancial(c) && has(c.totals.fcf) && c.totals.fcf < 0) points.push({ tone: 'bear', text: 'Spends more cash than it brings in (negative free cash flow).' });
  const text = [has(g) ? `Sales ${signed(g)} year on year` : null, has(m.netMargin) ? `net margin ${share(m.netMargin)}` : null].filter(Boolean).join(', ');
  return { id: 'business', name: 'Business', label, tone, text: `${text}.`, points };
}

/** Compares the first usable price multiple with the peer median. */
export function valuationView(c, peers) {
  const base = { id: 'valuation', name: 'Valuation' };
  const tries = [['forwardPe', 'forward P/E'], ['pe', 'P/E'], ['priceToSales', 'price-to-sales']];
  for (const [key, name] of tries) {
    const own = pos(c.metrics[key]);
    if (own === null) continue;
    const list = peers.map((p) => pos(p[key])).filter((v) => v !== null);
    const mid = list.length >= 3 ? median(list) : null;
    if (mid === null) return { ...base, label: `${times(own)} ${name}`, tone: 'info', text: 'No peer group to compare with.', points: [] };
    const ratio = own / mid;
    const text = `${times(own)} ${name}; peer median ${times(mid)}.`;
    if (ratio >= 1.25) return { ...base, label: 'Pricier than peers', tone: 'warn', ratio, text, points: [{ tone: 'warn', text: `Priced ${share(ratio - 1, 0)} above the peer median on ${name}.` }] };
    if (ratio <= 0.8) return { ...base, label: 'Cheaper than peers', tone: 'info', ratio, text, points: [{ tone: 'info', text: `Priced ${share(1 - ratio, 0)} below the peer median on ${name}. A low multiple can also mean the market expects trouble.` }] };
    return { ...base, label: 'In line with peers', tone: 'info', ratio, text, points: [] };
  }
  return { ...base, label: 'No data', tone: 'info', text: 'No usable price multiple.', points: [] };
}

export function trendView(stance, mood) {
  const base = { id: 'trend', name: 'Price trend' };
  if (!stance) return { ...base, label: 'No data', tone: 'info', text: 'Not enough price history.', points: [] };
  const points = [];
  if (mood?.mood === 'freefall') points.push({ tone: 'bear', text: 'The price is in Free fall: a drop far larger than usual.' });
  else if (stance.score >= 40) points.push({ tone: 'bull', text: `${stance.positive} of ${stance.votes.length} chart indicators are positive.` });
  else if (stance.score <= -40) points.push({ tone: 'bear', text: `Only ${stance.positive} of ${stance.votes.length} chart indicators are positive.` });
  return { ...base, label: stance.label, tone: stance.tone, text: `${stance.positive} of ${stance.votes.length} indicators positive${mood ? `; mood ${mood.label}` : ''}.`, points };
}

/** @param {number} days whole days until earnings, or null */
export function eventsView(c, days) {
  const base = { id: 'events', name: 'Events' };
  const past = c.earnings.past.filter((p) => has(p.estimate));
  const beats = past.filter((p) => p.actual > p.estimate).length;
  const points = [];
  if (past.length >= 3 && beats === past.length) points.push({ tone: 'bull', text: `Beat profit estimates in each of the last ${past.length} quarters.` });
  if (past.length >= 3 && beats <= 1) points.push({ tone: 'bear', text: `Missed or only matched estimates in ${past.length - beats} of the last ${past.length} quarters.` });
  const track = past.length ? ` Beat estimates in ${beats} of ${past.length} quarters.` : '';
  if (days === null) return { ...base, label: 'No date set', tone: 'info', text: `No upcoming earnings date.${track}`, points };
  const when = days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
  if (days <= 14) points.unshift({ tone: 'warn', text: `Earnings ${when}. Prices often jump either way on results.` });
  return { ...base, label: days <= 14 ? `Earnings ${when}` : 'Nothing close', tone: days <= 14 ? 'warn' : 'info', text: `Next earnings ${when}${c.earnings.next?.estimate ? ' (estimated date)' : ''}.${track}`, points };
}

/** Counts plain risk flags. price: last price; vol: annualised volatility (fraction) or null. */
export function riskView(c, { price, vol }) {
  const flags = [];
  const m = c.metrics;
  if (has(m.beta) && m.beta > 1.3) flags.push(`Moves more than the market (beta ${num(m.beta)}).`);
  if (has(vol) && vol > 0.4) flags.push(`Wide swings: ${share(vol, 0)} annualised volatility.`);
  if (has(c.range.high) && has(price) && price / c.range.high - 1 < -0.25) flags.push(`${share(1 - price / c.range.high, 0)} below its 52-week high.`);
  const { debt, cash, ebitda } = c.totals;
  if (!isFinancial(c) && has(debt) && has(cash) && has(ebitda)) {
    const net = debt - cash;
    if (ebitda <= 0 && net > 0) flags.push('Carries debt without operating profit to cover it.');
    else if (ebitda > 0 && net / ebitda > 3) flags.push(`Net debt is ${times(net / ebitda)} yearly operating profit (EBITDA).`);
  }
  if (has(c.shortInterest.pctFloat) && c.shortInterest.pctFloat > 0.1) flags.push(`${share(c.shortInterest.pctFloat, 0)} of shares are sold short.`);
  const n = flags.length;
  return {
    id: 'risk', name: 'Risk', label: n === 0 ? 'No flags' : `${n} flag${n > 1 ? 's' : ''}`, tone: n === 0 ? 'info' : n === 1 ? 'warn' : 'bear',
    text: n ? flags[0] : 'None of the five checks (beta, volatility, drawdown, debt, short interest) stands out.',
    points: flags.map((text) => ({ tone: 'warn', text })),
  };
}

/** Growth from the first to the last value, per year; null when it is not meaningful. */
export function cagr(first, last, years) {
  if (!pos(first) || !pos(last) || years <= 0) return null;
  return (last / first) ** (1 / years) - 1;
}

/** Sales, buys and net value of insider trades that carry a price ("Sale at price…"). */
export function insiderSummary(list, since) {
  const recent = list.filter((t) => t.date >= since);
  const sum = (re) => recent.filter((t) => re.test(t.text || '')).reduce((a, t) => ({ n: a.n + 1, value: a.value + (t.value || 0) }), { n: 0, value: 0 });
  return { buys: sum(/^(purchase|buy)/i), sales: sum(/^sale/i) };
}

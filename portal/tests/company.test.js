import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCompany, normalizeQuotes, normalizeNews } from '../../worker/src/company.js';
import { parseCsv } from '../../worker/src/macro.js';
import { symbolsParam } from '../../worker/src/yahoo.js';
import { peersFor, median, businessView, valuationView, eventsView, riskView, cagr, insiderSummary } from '../src/analysis/company.js';
import { yoy, valueAt, thinRows, economyCards, rotation } from '../src/analysis/macro.js';
import { valuePortfolio, concentration } from '../src/analysis/portfolio.js';
import { big, signed, share } from '../src/ui/format.js';
import { setZone, stamp, clock, validZone, daysUntil, ago, DEFAULT_ZONE, usHours, zoneLabel, placeName, isAutoZone, deviceZone, zoneName, fullDate, newYorkTime } from '../src/ui/time.js';
import { formatTime } from '../src/chart.js';

const R = (raw) => ({ raw, fmt: String(raw) });
const qs = (extra = {}) => ({ quoteSummary: { result: [{
  price: { symbol: 'TST', longName: 'Test Co', quoteType: 'EQUITY', currency: 'USD', regularMarketPrice: R(100), marketCap: R(1000) },
  assetProfile: { sector: 'Technology', website: 'javascript:alert(1)' },
  summaryDetail: { trailingPE: R(20), fiftyTwoWeekHigh: R(120), fiftyTwoWeekLow: R(80), forwardPE: {} },
  defaultKeyStatistics: { forwardPE: R(18) },
  financialData: { totalRevenue: R(500), financialCurrency: 'USD', revenueGrowth: R(0.12), profitMargins: R(0.25), grossMargins: R(0) },
  incomeStatementHistory: { incomeStatementHistory: [{ endDate: R(1790726400), totalRevenue: R(500), netIncome: R(125) }, { endDate: R(1759190400), totalRevenue: R(400), netIncome: R(80) }] },
  calendarEvents: { earnings: { earningsDate: [R(50), R(2000)], isEarningsDateEstimate: true, earningsAverage: R(1.5) } },
  earningsHistory: { history: [{ quarter: R(1767139200), epsActual: R(2), epsEstimate: R(1.8), surprisePercent: R(0.11) }] },
  ...extra,
}] } });
const ts = { timeseries: { result: [{ meta: { type: ['annualFreeCashFlow'] }, annualFreeCashFlow: [{ asOfDate: '2026-09-28', reportedValue: R(110) }, null] }, { meta: { type: ['annualTotalDebt'] } }] } };

test('company: merges statements and cash flow by month, oldest first', () => {
  const c = normalizeCompany(qs(), ts, 1000);
  assert.deepEqual(c.annual.map((r) => [r.date, r.revenue, r.fcf]), [['2025-09-30', 400, null], ['2026-09-30', 500, 110]]);
  assert.equal(c.metrics.forwardPe, 18); // {} in one module falls back to the other
  assert.equal(c.metrics.priceToSales, 2); // 1000 / 500
  assert.equal(c.metrics.grossMargin, null); // zero means "not reported"
  assert.equal(c.earnings.next.time, 2000); // past dates are skipped
  assert.equal(c.profile.website, null); // only http(s) links survive
  assert.equal(c.fund, null);
});
test('company: price-to-sales is not computed across currencies', () => {
  const x = qs({ financialData: { totalRevenue: R(500), financialCurrency: 'CNY' } });
  assert.equal(normalizeCompany(x, null, 0).metrics.priceToSales, null);
});
test('company: empty result is a 404', () => assert.throws(() => normalizeCompany({ quoteSummary: { result: null } }), (e) => e.status === 404));

test('quotes and news are reduced to safe fields', () => {
  const q = normalizeQuotes({ quoteResponse: { result: [{ symbol: 'A', regularMarketPrice: 5, earningsTimestampStart: 10, earningsTimestamp: 200 }] } }, 100).quotes[0];
  assert.equal(q.nextEarnings, 200);
  const n = (t, tick, link = 'https://x.test') => ({ title: t, link, providerPublishTime: Number(t.slice(1)), relatedTickers: tick });
  assert.deepEqual(normalizeNews({ news: [n('n1', ['A']), n('n3', ['A']), n('n2', ['A']), n('n9', ['B']), n('n4', ['A'], 'javascript:x')] }, 'A').news.map((x) => x.title), ['n3', 'n2', 'n1']);
  assert.equal(normalizeNews({ news: [n('n1', ['B'])] }, 'A').news.length, 1); // too few own items: keep all
});
test('symbol lists are limited and checked', () => {
  const u = (s) => new URL(`https://x/?symbols=${s}`);
  assert.deepEqual(symbolsParam(u('a,B,A'), 5), ['A', 'B']);
  for (const bad of ['', 'A;B', 'A,B,C']) assert.throws(() => symbolsParam(u(bad), 2), (e) => e.status === 400);
});
test('FRED csv drops gaps', () => assert.deepEqual(parseCsv('observation_date,X\n2026-01-01,1.5\n2026-02-01,.\n2026-03-01,\n2026-04-01,2\n'), [['2026-01-01', 1.5], ['2026-04-01', 2]]));

test('peers come from the same sector and exclude the ticker', () => {
  const p = peersFor('AAPL', 'Technology');
  assert.equal(p.length, 6); assert.ok(!p.includes('AAPL')); assert.ok(p.includes('MSFT'));
  assert.ok(peersFor('ZZZ', 'Financial Services').includes('JPM'));
  assert.deepEqual(peersFor('SPY', null), []);
  assert.equal(median([3, null, 1, 2, NaN]), 2); assert.equal(median([1, 3]), 2); assert.equal(median([]), null);
});

const co = normalizeCompany(qs(), ts, 1000);
test('business view', () => {
  assert.equal(businessView(co).label, 'Growing fast');
  const loss = structuredClone(co); loss.metrics.netMargin = -0.1;
  assert.equal(businessView(loss).label, 'Growing, but losing money');
  loss.metrics.revenueGrowth = -0.2; assert.equal(businessView(loss).label, 'Losing money');
});
test('valuation view needs three peers and ignores negative multiples', () => {
  const p = (...x) => x.map((forwardPe) => ({ forwardPe }));
  assert.equal(valuationView(co, p(10, 10, 10)).label, 'Pricier than peers');
  assert.equal(valuationView(co, p(30, 30, 30, -5)).label, 'Cheaper than peers');
  assert.equal(valuationView(co, p(17, 18, 19)).label, 'In line with peers');
  assert.match(valuationView(co, p(10, -1, 10)).text, /No peer group/);
});
test('events and risk views', () => {
  assert.equal(eventsView(co, 3).label, 'Earnings in 3 days');
  assert.equal(eventsView(co, 40).label, 'Nothing close');
  assert.equal(eventsView(co, null).label, 'No date set');
  assert.equal(riskView(co, { price: 100, vol: 0.2 }).label, 'No flags');
  assert.equal(riskView(co, { price: 80, vol: 0.5 }).label, '2 flags');
});
test('no view tells the reader what to do', () => {
  const texts = [businessView(co), valuationView(co, []), eventsView(co, 3), riskView(co, { price: 80, vol: 0.5 })].flatMap((v) => [v.label, v.text, ...v.points.map((p) => p.text)]);
  for (const t of texts) assert.doesNotMatch(t, /\b(you should|buy|sell)\b/i);
});
test('cagr and insider summary', () => {
  assert.ok(Math.abs(cagr(100, 121, 2) - 0.1) < 1e-12); assert.equal(cagr(-1, 5, 2), null);
  const s = insiderSummary([{ date: '2026-12-01', text: 'Sale at price 5', value: 10 }, { date: '2026-12-02', text: 'Purchase at price 5', value: 3 }, { date: '2020-01-01', text: 'Sale', value: 99 }, { date: '2026-12-03', text: null, value: 5 }], '2026-06-01');
  assert.deepEqual(s, { buys: { n: 1, value: 3 }, sales: { n: 1, value: 10 } });
});

test('year-on-year skips months whose base month is missing', () => {
  assert.deepEqual(yoy([['2025-10-01', 100], ['2026-10-01', 103], ['2026-11-01', 104]]).map(([d, v]) => [d, Math.round(v * 1000)]), [['2026-10-01', 30]]);
  assert.deepEqual(valueAt([['2026-01-01', 1], ['2026-01-05', 2]], '2026-01-04'), ['2026-01-01', 1]);
  const t = thinRows(Array.from({ length: 1000 }, (_, i) => [String(i), i]), 100); assert.ok(t.length <= 101); assert.equal(t.at(-1)[1], 999);
});
test('economy cards describe direction and tolerate missing series', () => {
  const c = economyCards({ FEDFUNDS: [['2025-11-01', 4.5], ['2026-11-01', 3.9]], T10Y2Y: [['2026-12-01', -0.2]] });
  assert.deepEqual(c.map((x) => x.id), ['fed', 'curve']);
  assert.match(c[0].read, /cutting/); assert.match(c[0].change, /down from 4.50%/); assert.match(c[1].read, /Inverted/);
});
test('rotation phases are relative to SPY', () => {
  const mk = (a, b, c) => Array.from({ length: 64 }, (_, i) => ({ close: i === 0 ? a : i === 42 ? b : i === 63 ? c : 1 }));
  const spy = mk(100, 100, 100);
  const out = rotation([{ id: 'lead', bars: mk(90, 95, 100) }, { id: 'fade', bars: mk(90, 105, 100) }, { id: 'imp', bars: mk(110, 95, 100) }, { id: 'lag', bars: mk(110, 105, 100) }, { id: 'none', bars: [] }], spy);
  assert.deepEqual(Object.fromEntries(out.map((x) => [x.id, x.phase])), { lead: 'Leading', fade: 'Fading', imp: 'Improving', lag: 'Lagging', none: 'No data' });
});

test('portfolio totals, weights and skipped rows', () => {
  const p = valuePortfolio([{ symbol: 'A', shares: '10', avg_cost: '50' }, { symbol: 'B', shares: 10, avg_cost: 40 }, { symbol: 'X', shares: 1, avg_cost: 1 }, { symbol: 'H', shares: 1, avg_cost: 1 }],
    [{ symbol: 'A', price: 60, prevClose: 50, currency: 'USD' }, { symbol: 'B', price: 40, prevClose: 40, currency: 'USD' }, { symbol: 'H', price: 9, prevClose: 9, currency: 'HKD' }], () => 'Technology');
  assert.equal(p.value, 1000); assert.equal(p.gain, 100); assert.equal(p.day, 100); assert.ok(Math.abs(p.dayPct - 100 / 900) < 1e-12);
  assert.deepEqual(p.skipped.sort(), ['H', 'X']); assert.equal(p.rows[0].weight, 0.6);
  assert.equal(concentration(p).length, 2);
});

test('formats', () => {
  assert.equal(big(4.97e12), '4.97T'); assert.equal(big(-1.25e10), '−12.5B'); assert.equal(big(null), '–');
  assert.equal(signed(-0.051), '−5.1%'); assert.equal(signed(-0.0001), '+0.0%'); assert.equal(share(0.5, 0), '50%');
});
test('times follow the chosen zone; session dates never shift', () => {
  const t = Date.UTC(2026, 11, 21, 21, 0) / 1000; // 16:00 New York
  assert.ok(setZone('America/New_York')); assert.equal(clock(t), '16:00'); assert.equal(formatTime(t), 'Dec 21 16:00 EST');
  assert.ok(setZone('Asia/Singapore')); assert.equal(stamp(t), 'Dec 22 05:00 GMT+8'); assert.equal(formatTime('2026-12-21'), 'Dec 21, 2026');
  assert.equal(setZone('Mars/Base'), false); assert.equal(validZone('Mars/Base'), false);
  setZone('UTC'); assert.equal(clock(Date.UTC(2026, 0, 1, 0, 5) / 1000), '00:05');
  // The same US session on each reader's clock, winter then summer.
  const winter = Date.UTC(2026, 11, 28, 15) / 1000;
  const summer = Date.UTC(2026, 6, 1, 15) / 1000;
  for (const [z, w, s, label] of [['Asia/Kuala_Lumpur', '22:30–05:00', '21:30–04:00', 'GMT+8'], ['Asia/Bangkok', '21:30–04:00', '20:30–03:00', 'GMT+7'],
    ['Asia/Tokyo', '23:30–06:00', '22:30–05:00', 'GMT+9'], ['Australia/Melbourne', '01:30–08:00', '23:30–06:00', 'GMT+11'], ['America/New_York', '09:30–16:00', '09:30–16:00', 'EST'], ['America/Los_Angeles', '06:30–13:00', '06:30–13:00', 'PST']]) {
    assert.ok(setZone(z)); assert.equal(usHours(winter), w, z); assert.equal(usHours(summer), s, z); assert.equal(zoneLabel(winter), label);
  }
  assert.equal(newYorkTime(9, 30, Date.UTC(2026, 11, 29, 3) / 1000), Date.UTC(2026, 11, 28, 14, 30) / 1000); // still the 28th in New York
  setZone('Asia/Kuala_Lumpur'); assert.equal(placeName(), 'Kuala Lumpur'); assert.equal(isAutoZone(), false); assert.equal(fullDate(t), 'Tue, Dec 22, 2026 (GMT+8)');
  setZone('auto'); assert.equal(isAutoZone(), true); assert.equal(zoneName(), deviceZone());
  setZone(DEFAULT_ZONE);
  assert.equal(daysUntil(86400 * 3, 0), 3); assert.equal(ago(0, 7200), '2 h ago');
});

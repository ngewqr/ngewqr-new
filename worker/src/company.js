// Company data: fundamentals, events, ownership, peers, quotes and news.
// normalize* functions are pure and covered by portal/tests/company.test.js.
import { UA, yahooJson, symbolParam, symbolsParam, HttpError } from './yahoo.js';

const raw = (v) => (v && typeof v === 'object' ? (typeof v.raw === 'number' ? v.raw : null) : typeof v === 'number' ? v : null);
const str = (v) => (typeof v === 'string' && v ? v : null);
const pickRaw = (o, map) => Object.fromEntries(Object.entries(map).map(([k, from]) => [k, raw(o?.[from])]));
const isoDate = (unix) => (unix === null ? null : new Date(unix * 1000).toISOString().slice(0, 10));
const httpUrl = (u) => (/^https?:\/\//.test(u || '') ? u : null);

const MODULES = 'assetProfile,price,summaryDetail,defaultKeyStatistics,financialData,calendarEvents,earningsHistory,earningsTrend,recommendationTrend,upgradeDowngradeHistory,insiderTransactions,institutionOwnership,majorHoldersBreakdown,incomeStatementHistory,incomeStatementHistoryQuarterly,fundProfile,topHoldings';
const SERIES = ['FreeCashFlow', 'OperatingIncome', 'TotalDebt', 'StockholdersEquity', 'CashAndCashEquivalents'];
const SERIES_KEY = { FreeCashFlow: 'fcf', OperatingIncome: 'operatingIncome', TotalDebt: 'debt', StockholdersEquity: 'equity', CashAndCashEquivalents: 'cash' };

/** Margins, growth and valuation used for a company and for each of its peers. */
export function metrics(r) {
  const fd = r.financialData || {};
  const ks = r.defaultKeyStatistics || {};
  const sd = r.summaryDetail || {};
  const marketCap = raw(sd.marketCap) ?? raw(r.price?.marketCap);
  const revenue = raw(fd.totalRevenue);
  const sameCurrency = !fd.financialCurrency || !r.price?.currency || fd.financialCurrency === r.price.currency;
  return {
    marketCap,
    pe: raw(sd.trailingPE),
    forwardPe: raw(sd.forwardPE) ?? raw(ks.forwardPE),
    peg: raw(ks.pegRatio),
    priceToSales: raw(sd.priceToSalesTrailing12Months) ?? (sameCurrency && marketCap && revenue ? marketCap / revenue : null),
    priceToBook: raw(ks.priceToBook),
    evToEbitda: raw(ks.enterpriseToEbitda),
    dividendYield: raw(sd.dividendYield),
    payoutRatio: raw(sd.payoutRatio),
    ...pickRaw(fd, { grossMargin: 'grossMargins', operatingMargin: 'operatingMargins', netMargin: 'profitMargins', roe: 'returnOnEquity', roa: 'returnOnAssets', revenueGrowth: 'revenueGrowth', earningsGrowth: 'earningsGrowth', debtToEquity: 'debtToEquity', currentRatio: 'currentRatio' }),
    ...(raw(fd.grossMargins) === 0 ? { grossMargin: null } : {}), // banks report no gross margin
    beta: raw(sd.beta) ?? raw(ks.beta),
    change52w: raw(ks['52WeekChange']),
  };
}

function history(statements, ts, prefix) {
  const rows = new Map(); // YYYY-MM → row
  const at = (date) => {
    const k = date.slice(0, 7);
    if (!rows.has(k)) rows.set(k, { date, revenue: null, netIncome: null, fcf: null, operatingIncome: null, debt: null, equity: null, cash: null });
    return rows.get(k);
  };
  for (const s of statements || []) {
    const d = isoDate(raw(s.endDate));
    if (!d) continue;
    const row = at(d);
    row.revenue = raw(s.totalRevenue);
    row.netIncome = raw(s.netIncome);
  }
  for (const s of ts?.timeseries?.result || []) {
    const type = s.meta?.type?.[0] || '';
    const key = type.startsWith(prefix) ? SERIES_KEY[type.slice(prefix.length)] : null;
    if (!key) continue;
    for (const p of s[type] || []) if (p?.asOfDate) at(p.asOfDate)[key] = raw(p.reportedValue);
  }
  return [...rows.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function normalizeCompany(qs, ts, now = Math.floor(Date.now() / 1000)) {
  const r = qs?.quoteSummary?.result?.[0];
  if (!r) throw new HttpError(404, qs?.quoteSummary?.error?.description || 'No company data');
  const p = r.assetProfile || {};
  const fd = r.financialData || {};
  const ks = r.defaultKeyStatistics || {};
  const sd = r.summaryDetail || {};
  const cal = r.calendarEvents || {};
  const e = cal.earnings || {};
  const next = (e.earningsDate || []).map(raw).find((t) => t !== null && t > now) ?? null;
  const trend = r.recommendationTrend?.trend?.[0];
  const th = r.topHoldings;
  return {
    symbol: r.price?.symbol ?? null,
    name: str(r.price?.longName) || str(r.price?.shortName),
    type: r.price?.quoteType ?? null,
    currency: r.price?.currency ?? null,
    financialCurrency: fd.financialCurrency ?? null,
    exchange: str(r.price?.exchangeName),
    price: raw(r.price?.regularMarketPrice),
    priceTime: raw(r.price?.regularMarketTime),
    profile: { sector: str(p.sector), industry: str(p.industry), country: str(p.country), employees: raw(p.fullTimeEmployees), website: httpUrl(p.website), summary: str(p.longBusinessSummary) },
    metrics: metrics(r),
    totals: pickRaw(fd, { revenue: 'totalRevenue', ebitda: 'ebitda', fcf: 'freeCashflow', operatingCashFlow: 'operatingCashflow', cash: 'totalCash', debt: 'totalDebt' }),
    range: { low: raw(sd.fiftyTwoWeekLow), high: raw(sd.fiftyTwoWeekHigh) },
    shortInterest: { pctFloat: raw(ks.shortPercentOfFloat), days: raw(ks.shortRatio) },
    annual: history(r.incomeStatementHistory?.incomeStatementHistory, ts, 'annual'),
    quarterly: history(r.incomeStatementHistoryQuarterly?.incomeStatementHistory, ts, 'quarterly'),
    earnings: {
      next: next === null ? null : { time: next, estimate: e.isEarningsDateEstimate !== false, epsAvg: raw(e.earningsAverage), epsLow: raw(e.earningsLow), epsHigh: raw(e.earningsHigh), revenueAvg: raw(e.revenueAverage) },
      past: (r.earningsHistory?.history || []).map((h) => ({ date: isoDate(raw(h.quarter)), actual: raw(h.epsActual), estimate: raw(h.epsEstimate), surprise: raw(h.surprisePercent) })).filter((h) => h.date && h.actual !== null),
      outlook: (r.earningsTrend?.trend || []).filter((t) => ['0q', '+1q', '0y', '+1y'].includes(t.period)).map((t) => ({
        period: t.period, end: str(t.endDate), eps: raw(t.earningsEstimate?.avg), epsGrowth: raw(t.earningsEstimate?.growth), analysts: raw(t.earningsEstimate?.numberOfAnalysts),
        revenue: raw(t.revenueEstimate?.avg), revenueGrowth: raw(t.revenueEstimate?.growth), eps90dAgo: raw(t.epsTrend?.['90daysAgo']), up30: raw(t.epsRevisions?.upLast30days), down30: raw(t.epsRevisions?.downLast30days),
      })),
    },
    exDividend: raw(cal.exDividendDate),
    analysts: {
      counts: trend ? { strongBuy: raw(trend.strongBuy) || 0, buy: raw(trend.buy) || 0, hold: raw(trend.hold) || 0, sell: raw(trend.sell) || 0, strongSell: raw(trend.strongSell) || 0 } : null,
      target: pickRaw(fd, { low: 'targetLowPrice', mean: 'targetMeanPrice', median: 'targetMedianPrice', high: 'targetHighPrice', n: 'numberOfAnalystOpinions' }),
      changes: (r.upgradeDowngradeHistory?.history || []).slice(0, 12).map((c) => ({ time: raw(c.epochGradeDate), firm: str(c.firm), from: str(c.fromGrade), to: str(c.toGrade), action: str(c.action), target: raw(c.currentPriceTarget) || null, prior: raw(c.priorPriceTarget) || null })),
    },
    insiders: (r.insiderTransactions?.transactions || []).slice(0, 40).map((t) => ({ date: isoDate(raw(t.startDate)), name: str(t.filerName), role: str(t.filerRelation), text: str(t.transactionText), shares: raw(t.shares), value: raw(t.value) })),
    holders: { insiders: raw(r.majorHoldersBreakdown?.insidersPercentHeld), institutions: raw(r.majorHoldersBreakdown?.institutionsPercentHeld), top: (r.institutionOwnership?.ownershipList || []).slice(0, 8).map((h) => ({ name: str(h.organization), pct: raw(h.pctHeld), change: raw(h.pctChange), date: isoDate(raw(h.reportDate)) })) },
    fund: th || r.fundProfile ? {
      family: str(r.fundProfile?.family), category: str(r.fundProfile?.categoryName), expense: raw(r.fundProfile?.feesExpensesInvestment?.annualReportExpenseRatio), assets: raw(ks.totalAssets) ?? raw(sd.totalAssets), yield: raw(ks.yield) ?? raw(sd.yield), return3y: raw(ks.threeYearAverageReturn), return5y: raw(ks.fiveYearAverageReturn),
      holdings: (th?.holdings || []).map((h) => ({ symbol: str(h.symbol), name: str(h.holdingName), pct: raw(h.holdingPercent) })),
      sectors: (th?.sectorWeightings || []).flatMap((o) => Object.entries(o).map(([k, v]) => ({ sector: k.replace(/_/g, ' '), pct: raw(v) }))).filter((x) => x.pct),
    } : null,
  };
}

export async function handleCompany(url) {
  const symbol = symbolParam(url);
  const type = SERIES.flatMap((t) => [`annual${t}`, `quarterly${t}`]).join(',');
  const [qs, ts] = await Promise.all([
    yahooJson(`/v10/finance/quoteSummary/${encodeURIComponent(symbol)}`, { modules: MODULES }),
    yahooJson(`/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}`, { symbol, type, period1: '1262304000', period2: String(Math.floor(Date.now() / 1000)) }).catch(() => null),
  ]);
  return normalizeCompany(qs, ts);
}

export async function handlePeers(url) {
  const res = await Promise.allSettled(symbolsParam(url, 8).map(async (symbol) => {
    const r = (await yahooJson(`/v10/finance/quoteSummary/${encodeURIComponent(symbol)}`, { modules: 'price,summaryDetail,defaultKeyStatistics,financialData' })).quoteSummary?.result?.[0];
    if (!r) throw new Error('empty');
    return { symbol, name: str(r.price?.shortName), ...metrics(r) };
  }));
  const peers = res.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (!peers.length) throw new HttpError(502, 'Peer data unavailable');
  return { peers };
}

export function normalizeQuotes(j, now = Math.floor(Date.now() / 1000)) {
  return { quotes: (j?.quoteResponse?.result || []).map((q) => ({
    symbol: q.symbol, name: str(q.shortName) || str(q.longName), type: q.quoteType ?? null, currency: q.currency ?? null,
    price: raw(q.regularMarketPrice), prevClose: raw(q.regularMarketPreviousClose), changePct: raw(q.regularMarketChangePercent), time: raw(q.regularMarketTime),
    marketCap: raw(q.marketCap), forwardPe: raw(q.forwardPE), high52: raw(q.fiftyTwoWeekHigh), low52: raw(q.fiftyTwoWeekLow),
    nextEarnings: [q.earningsTimestampStart, q.earningsTimestamp].find((t) => typeof t === 'number' && t > now) ?? null, earningsEstimate: !!q.isEarningsDateEstimate,
  })) };
}

export async function handleQuotes(url) {
  return normalizeQuotes(await yahooJson('/v7/finance/quote', { symbols: symbolsParam(url, 60).join(',') }));
}

export function normalizeNews(j, symbol) {
  const items = (j?.news || []).map((n) => ({ title: str(n.title), publisher: str(n.publisher), link: httpUrl(n.link), time: raw(n.providerPublishTime), tickers: (n.relatedTickers || []).slice(0, 6) })).filter((n) => n.title && n.link);
  const own = items.filter((n) => n.tickers.includes(symbol));
  return { news: (own.length >= 3 ? own : items).sort((a, b) => b.time - a.time) };
}

export async function handleNews(url) {
  const symbol = symbolParam(url);
  const res = await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&newsCount=20&quotesCount=0`, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new HttpError(502, `Upstream error ${res.status}`);
  return normalizeNews(await res.json(), symbol);
}

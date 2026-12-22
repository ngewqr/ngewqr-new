// Overview, Financials and Earnings & news tabs. Rendering only: the readings
// come from analysis/company.js.
import { businessView, valuationView, trendView, eventsView, riskView, median, cagr, insiderSummary } from '../analysis/company.js';
import { historicalVol } from '../analysis/options-math.js';
import { columns } from '../ui/bars.js';
import { esc } from '../ui/shell.js';
import { num, share, signed, times, big, toneOf } from '../ui/format.js';
import { fullDate, dayMonth, daysUntil, ago } from '../ui/time.js';

const card = (label, value, note = '') => `<div class="ocard"><small>${esc(label)}</small><b>${value}</b><span>${note}</span></div>`;
const loading = (what) => `<p class="dim">Loading ${what}…</p>`;
const month = (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`));
const day = (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`));
const isStock = (c) => c.type === 'EQUITY';

export const newsList = (news, n) => (news.length
  ? `<ul class="news">${news.slice(0, n).map((x) => `<li><a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a><small>${esc(x.publisher)} · ${ago(x.time)}</small></li>`).join('')}</ul>`
  : '<p class="dim">No recent headlines.</p>');

export function viewsFor(ctx) {
  const { company: c, peers, daily } = ctx;
  const trend = trendView(daily?.stance, daily?.mood);
  if (!c || !isStock(c)) return [trend];
  const days = c.earnings.next ? daysUntil(c.earnings.next.time) : null;
  const vol = daily?.bars ? historicalVol(daily.bars.map((b) => b.close), 20) : null;
  return [businessView(c), valuationView(c, peers || []), trend, eventsView(c, days), riskView(c, { price: daily?.price ?? c.price, vol })];
}
const TAB_OF = { business: 'financials', valuation: 'financials', trend: 'chart', events: 'events', risk: 'size' };

function fundCard(c) {
  const f = c.fund;
  const rows = (xs) => xs.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${b}</td></tr>`).join('');
  return `<section class="card"><h2>What this fund holds</h2><div class="ocards">
    ${card('Type', esc(f.category || 'Fund'), esc(f.family || ''))}${card('Yearly fee', share(f.expense, 2), 'of the amount invested')}${card('Fund size', big(f.assets), esc(c.currency || ''))}${card('Income yield', share(f.yield), '')}${card('Average yearly return', share(f.return5y), `5 years; ${share(f.return3y)} over 3`)}</div>
    <div class="two">${f.holdings.length ? `<div><h3>Largest holdings</h3><table class="mini">${rows(f.holdings.map((h) => [`${h.symbol || ''} ${h.name || ''}`, share(h.pct)]))}</table></div>` : ''}
    ${f.sectors.length ? `<div><h3>By sector</h3><table class="mini">${rows([...f.sectors].sort((a, b) => b.pct - a.pct).map((s) => [s.sector[0].toUpperCase() + s.sector.slice(1), share(s.pct)]))}</table></div>` : ''}</div></section>`;
}

export function overviewHtml(ctx) {
  const { company: c, news, errors } = ctx;
  const views = viewsFor(ctx);
  const cards = `<div class="views5">${views.map((v) => `<button type="button" class="vcard tone-${v.tone}" data-goto="${TAB_OF[v.id]}"><small>${v.name}</small><b>${esc(v.label)}</b><span>${esc(v.text)}</span></button>`).join('')}</div>`;
  const points = views.flatMap((v) => v.points);
  const list = (tones, empty) => { const xs = points.filter((p) => tones.includes(p.tone)); return xs.length ? `<ul class="points">${xs.map((p) => `<li class="tone-${p.tone}">${esc(p.text)}</li>`).join('')}</ul>` : `<p class="dim">${empty}</p>`; };
  const stands = `<section class="card"><h2>What stands out</h2><div class="two"><div><h3>Working in its favour</h3>${list(['bull'], 'Nothing stands out.')}</div><div><h3>Worth checking</h3>${list(['bear', 'warn', 'info'], 'Nothing stands out.')}</div></div>
    <p class="dim small">These describe the figures. They are not a rating or a recommendation.</p></section>`;
  if (!c) return `${cards}${errors.company ? `<p class="status">Company data unavailable: ${esc(errors.company)}</p>` : loading('company data')}`;
  const t = c.analysts.target;
  const price = ctx.daily?.price ?? c.price;
  const facts = isStock(c) ? `<section class="card"><h2>Key figures</h2><div class="ocards">
    ${card('Market value', big(c.metrics.marketCap), esc(c.currency || ''))}
    ${card('Yearly sales', big(c.totals.revenue), esc(c.financialCurrency || ''))}
    ${card('52-week range', `${num(c.range.low)} – ${num(c.range.high)}`, price && c.range.high ? `now ${signed(price / c.range.high - 1)} from the high` : '')}
    ${card('Dividend yield', c.metrics.dividendYield ? share(c.metrics.dividendYield, 2) : 'None', c.metrics.payoutRatio ? `${share(c.metrics.payoutRatio, 0)} of profit paid out` : '')}
    ${card('Analysts\' average target', num(t.mean), t.mean && price ? `${signed(t.mean / price - 1)} from here; ${t.n ?? '–'} analysts, range ${num(t.low, 0)}–${num(t.high, 0)}` : '')}
    ${card('Next earnings', c.earnings.next ? fullDate(c.earnings.next.time) : 'Not set', c.earnings.next?.estimate ? 'estimated date' : '')}
  </div></section>` : c.fund ? fundCard(c) : '';
  const about = c.profile.summary ? `<section class="card"><h2>About</h2><p class="dim">${[c.profile.sector, c.profile.industry, c.profile.country, c.profile.employees ? `${c.profile.employees.toLocaleString('en-US')} employees` : null].filter(Boolean).map(esc).join(' · ')}</p><details><summary>What the ${isStock(c) ? 'company does' : 'fund does'}</summary><p>${esc(c.profile.summary)}</p></details></section>` : '';
  return `${cards}${points.length ? stands : ''}${facts}<section class="card"><h2>Latest headlines</h2>${news ? newsList(news, 5) : errors.news ? `<p class="dim">Headlines unavailable: ${esc(errors.news)}</p>` : loading('headlines')}</section>${about}`;
}

const RATIOS = [
  ['Valuation', [['forwardPe', 'Forward P/E', times], ['pe', 'P/E', times], ['peg', 'PEG', num], ['priceToSales', 'Price / sales', times], ['priceToBook', 'Price / book', times], ['evToEbitda', 'EV / EBITDA', times]]],
  ['Growth and profit', [['revenueGrowth', 'Sales growth', signed], ['earningsGrowth', 'Profit growth', signed], ['grossMargin', 'Gross margin', share], ['operatingMargin', 'Operating margin', share], ['netMargin', 'Net margin', share], ['roe', 'Return on equity', share]]],
  ['Strength and income', [['debtToEquity', 'Debt / equity', (v) => (typeof v === 'number' ? share(v / 100, 0) : '–')], ['currentRatio', 'Current ratio', num], ['dividendYield', 'Dividend yield', (v) => share(v, 2)], ['beta', 'Beta', num], ['change52w', '52-week change', signed]]],
];

export function financialsHtml(ctx, period) {
  const { company: c, peers, errors } = ctx;
  if (!c) return errors.company ? `<p class="status">Financials unavailable: ${esc(errors.company)}</p>` : loading('financials');
  if (!isStock(c)) return `<p class="dim">${esc(c.symbol)} is not a company, so it has no accounts.${c.fund ? ' See the Overview tab for what it holds.' : ''}</p>`;
  // Some sources reach one period further back than sales do; keep complete periods.
  const full = c[period].filter((r) => r.revenue !== null);
  const rows = (full.length ? full : c[period]).slice(-5);
  const lab = (d) => (period === 'annual' ? d.slice(0, 4) : month(d));
  const fin = /financial/i.test(c.profile.sector || '');
  const col = (key, name) => columns(name, rows.map((r) => ({ label: lab(r.date), value: r[key], text: big(r[key]) })));
  const cur = c.financialCurrency || '';
  const line = (key, name) => (rows.some((r) => r[key] !== null) ? `<tr><td>${name}</td>${rows.map((r) => `<td>${big(r[key])}</td>`).join('')}</tr>` : '');
  const margin = rows.some((r) => r.revenue && r.netIncome !== null) ? `<tr><td>Net margin</td>${rows.map((r) => `<td>${r.revenue && r.netIncome !== null ? share(r.netIncome / r.revenue) : '–'}</td>`).join('')}</tr>` : '';
  const a = c.annual.filter((r) => r.revenue !== null);
  const yrs = a.length > 1 ? a.length - 1 : 0;
  const g = yrs ? cagr(a[0].revenue, a.at(-1).revenue, yrs) : null;
  const gi = yrs ? cagr(a[0].netIncome, a.at(-1).netIncome, yrs) : null;
  const history = rows.length ? `<section class="card"><div class="card-head"><h2>Results over time <small>${esc(cur)}</small></h2>
      <nav class="seg" aria-label="Period">${[['annual', 'Yearly'], ['quarterly', 'Quarterly']].map(([id, n]) => `<button type="button" data-period="${id}" aria-pressed="${id === period}">${n}</button>`).join('')}</nav></div>
    ${g !== null ? `<p>Over ${yrs} year${yrs > 1 ? 's' : ''}, sales changed ${signed(g)} a year${gi !== null ? ` and net profit ${signed(gi)} a year` : ''}.</p>` : ''}
    <div class="cols-grid">${col('revenue', 'Sales')}${col('netIncome', 'Net profit')}${fin ? '' : col('fcf', 'Free cash flow')}</div>
    <div class="scroll"><table class="mini wide-table"><thead><tr><th></th>${rows.map((r) => `<th>${month(r.date)}</th>`).join('')}</tr></thead><tbody>
      ${line('revenue', 'Sales')}${line('operatingIncome', 'Operating profit')}${line('netIncome', 'Net profit')}${margin}${fin ? '' : line('fcf', 'Free cash flow')}${line('cash', 'Cash')}${line('debt', 'Debt')}${line('equity', 'Shareholders\' equity')}</tbody></table></div>
    <p class="dim small">The free source goes back about 4 years or 4 quarters.${fin ? ' Free cash flow is left out because it is not meaningful for banks and insurers.' : ''}</p></section>` : '';
  const ps = peers || [];
  const compare = `<section class="card"><h2>Compared with its sector</h2>${ps.length ? `
    <p class="dim">Against large US companies in the same sector, which are not always direct rivals. Median = the middle value of the group.</p>
    <div class="scroll"><table class="mini wide-table"><thead><tr><th></th><th>${esc(c.symbol)}</th><th>Median</th>${ps.map((p) => `<th><a href="stock.html?t=${encodeURIComponent(p.symbol)}&tab=financials" title="${esc(p.name)}">${esc(p.symbol)}</a></th>`).join('')}</tr></thead>
    ${RATIOS.map(([title, list]) => `<tbody><tr class="group"><th colspan="${ps.length + 3}">${title}</th></tr>${list.map(([k, n, f]) => `<tr><td>${n}</td><td><b>${f(c.metrics[k])}</b></td><td>${f(median(ps.map((p) => p[k])))}</td>${ps.map((p) => `<td>${f(p[k])}</td>`).join('')}</tr>`).join('')}</tbody>`).join('')}</table></div>`
    : errors.peers ? `<p class="dim">Peer comparison unavailable: ${esc(errors.peers)}</p>` : ctx.peers ? '<p class="dim">No peer group for this ticker.</p>' : loading('peers')}</section>`;
  return history + compare;
}

const PERIOD = { '0q': 'This quarter', '+1q': 'Next quarter', '0y': 'This year', '+1y': 'Next year' };

export function eventsHtml(ctx) {
  const { company: c, news, errors } = ctx;
  const headlines = `<section class="card"><h2>Headlines</h2>${news ? newsList(news, 15) : errors.news ? `<p class="dim">Unavailable: ${esc(errors.news)}</p>` : loading('headlines')}</section>`;
  if (!c) return `${errors.company ? `<p class="status">Earnings data unavailable: ${esc(errors.company)}</p>` : loading('earnings')}${headlines}`;
  if (!isStock(c)) return headlines;
  const n = c.earnings.next;
  const cur = c.earnings.outlook;
  const earnings = `<section class="card"><h2>Earnings</h2>
    ${n ? `<p><b>${fullDate(n.time)}</b>${n.estimate ? ' (estimated date)' : ''}: analysts expect ${num(n.epsAvg)} a share (range ${num(n.epsLow)} to ${num(n.epsHigh)}) on sales of ${big(n.revenueAvg)}.</p>` : '<p class="dim">No upcoming date announced.</p>'}
    <div class="two"><div><h3>Past results against estimates</h3>${c.earnings.past.length ? `<table class="mini"><thead><tr><th>Quarter ended</th><th>Actual</th><th>Expected</th><th>Difference</th></tr></thead><tbody>${[...c.earnings.past].reverse().map((p) => `<tr><td>${month(p.date)}</td><td>${num(p.actual)}</td><td>${num(p.estimate)}</td><td class="${toneOf(p.surprise)}">${signed(p.surprise)}</td></tr>`).join('')}</tbody></table>` : '<p class="dim">Not available.</p>'}</div>
    <div><h3>What analysts expect</h3>${cur.length ? `<table class="mini"><thead><tr><th></th><th>Profit / share</th><th>Growth</th><th>Sales</th><th>Changes, 30 days</th></tr></thead><tbody>${cur.map((o) => `<tr><td>${PERIOD[o.period]}</td><td>${num(o.eps)}</td><td class="${toneOf(o.epsGrowth)}">${signed(o.epsGrowth)}</td><td>${big(o.revenue)}</td><td>${o.up30 ?? 0} up, ${o.down30 ?? 0} down</td></tr>`).join('')}</tbody></table>` : '<p class="dim">Not available.</p>'}</div></div></section>`;
  const k = c.analysts.counts;
  const total = k ? k.strongBuy + k.buy + k.hold + k.sell + k.strongSell : 0;
  const analysts = `<section class="card"><h2>Analyst opinions</h2>
    ${total ? `<p>Of ${total} analysts, <b>${k.strongBuy + k.buy}</b> rate it positively, <b>${k.hold}</b> neutral and <b>${k.sell + k.strongSell}</b> negatively. Analysts lean positive on most stocks, so changes tell more than the level.</p>` : ''}
    ${c.analysts.changes.length ? `<table class="mini words"><thead><tr><th>Date</th><th>Firm</th><th>Rating</th><th>Price target</th></tr></thead><tbody>${c.analysts.changes.slice(0, 8).map((x) => `<tr><td>${x.time ? dayMonth(x.time) : '–'}</td><td>${esc(x.firm)}</td><td>${x.from && x.from !== x.to ? `${esc(x.from)} → <b>${esc(x.to)}</b>` : esc(x.to || '–')}</td><td>${x.target ? `${x.prior && x.prior !== x.target ? `${num(x.prior, 0)} → ` : ''}${num(x.target, 0)}` : '–'}</td></tr>`).join('')}</tbody></table>` : ''}</section>`;
  const since = new Date(Date.now() - 182 * 86400_000).toISOString().slice(0, 10);
  const s = insiderSummary(c.insiders, since);
  const priced = c.insiders.filter((t) => t.text);
  const own = `<section class="card"><h2>Who owns it</h2><div class="two"><div>
      <p>Institutions hold ${share(c.holders.institutions, 0)} and insiders ${share(c.holders.insiders)}.</p>
      ${c.holders.top.length ? `<table class="mini"><thead><tr><th>Largest holders</th><th>Stake</th><th>Position change</th></tr></thead><tbody>${c.holders.top.map((h) => `<tr><td>${esc(h.name)}</td><td>${share(h.pct)}</td><td class="${toneOf(h.change)}">${signed(h.change)}</td></tr>`).join('')}</tbody></table>` : ''}</div>
    <div><h3>Company insiders, last 6 months</h3><p>${s.buys.n} purchase${s.buys.n === 1 ? '' : 's'} (${big(s.buys.value)}) and ${s.sales.n} sale${s.sales.n === 1 ? '' : 's'} (${big(s.sales.value)}) among the 40 latest filings. Sales are often routine; purchases are rarer.</p>
      ${priced.length ? `<table class="mini"><tbody>${priced.slice(0, 6).map((t) => `<tr><td>${day(t.date)}<small>${esc(t.name)}${t.role ? `, ${esc(t.role)}` : ''}</small></td><td>${esc((t.text || '').replace(/ per share\.?$/, ''))}</td><td>${big(t.value)}</td></tr>`).join('')}</tbody></table>` : ''}</div></div></section>`;
  return earnings + headlines + analysts + own;
}

// Markets: asset prices, sector rotation and the US economy.
import { fetchSeries, fetchMacro } from './data.js';
import { changeOver, rotation, economyCards } from './analysis/macro.js';
import { mountShell, mountFooter, esc } from './ui/shell.js';
import { mountTips, trendLine } from './ui/bars.js';
import { num, signed, toneOf } from './ui/format.js';
import { formatTime } from './chart.js';

const $ = (s) => document.querySelector(s);
const GROUPS = [
  ['Stocks', [['^GSPC', 'S&P 500'], ['^NDX', 'Nasdaq 100'], ['^RUT', 'US small companies'], ['EFA', 'Developed markets outside the US'], ['EEM', 'Emerging markets']]],
  ['Rates and credit', [['^TNX', '10-year Treasury yield', 'yield'], ['TLT', 'Long-term Treasury bonds'], ['HYG', 'High-yield company bonds']]],
  ['Dollar and commodities', [['DX-Y.NYB', 'US dollar index'], ['GC=F', 'Gold'], ['CL=F', 'Oil (US crude)'], ['HG=F', 'Copper'], ['BTC-USD', 'Bitcoin']]],
];
const SECTORS = [['XLK', 'Technology'], ['XLC', 'Communication'], ['XLY', 'Consumer discretionary'], ['XLP', 'Consumer staples'], ['XLV', 'Healthcare'], ['XLF', 'Financials'], ['XLI', 'Industrials'], ['XLE', 'Energy'], ['XLU', 'Utilities'], ['XLB', 'Materials'], ['XLRE', 'Real estate']];
const link = (sym, text) => `<a href="stock.html?t=${encodeURIComponent(sym)}&tab=chart&tf=1Y">${esc(text)}</a>`;

async function loadBars(symbols) {
  const res = await Promise.allSettled(symbols.map((s) => fetchSeries(s, '1Y')));
  return new Map(symbols.map((s, i) => [s, res[i].status === 'fulfilled' ? res[i].value.bars : []]));
}

async function drawAssets() {
  const bars = await loadBars(GROUPS.flatMap(([, xs]) => xs.map(([s]) => s)));
  const cell = (v) => `<td class="${toneOf(v)}">${signed(v)}</td>`;
  // A yield's move is shown in percentage points, not as a percent of itself.
  const points = (b, n) => { const d = b.length > n ? b.at(-1).close - b.at(-1 - n).close : null; return `<td>${d === null ? '–' : `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} pts`}</td>`; };
  const row = ([sym, name, kind]) => {
    const b = bars.get(sym);
    if (!b.length) return `<tr><td>${link(sym, name)}</td><td colspan="5" class="dim">unavailable</td></tr>`;
    // Bitcoin trades every day, so its month has more bars.
    const [m, q, y] = sym === 'BTC-USD' ? [30, 91, 365] : [21, 63, 252];
    return `<tr><td>${link(sym, name)}</td><td>${num(b.at(-1).close)}${kind ? '%' : ''}</td>${[1, m, q, y].map((n) => (kind ? points(b, n) : cell(changeOver(b, n)))).join('')}</tr>`;
  };
  const spx = bars.get('^GSPC');
  $('#assets').innerHTML = `<h2>Across markets</h2><div class="scroll"><table class="mini wide-table"><thead><tr><th></th><th>Last</th><th>1 day</th><th>1 month</th><th>3 months</th><th>1 year</th></tr></thead>
    ${GROUPS.map(([g, xs]) => `<tbody><tr class="group"><th colspan="6">${g}</th></tr>${xs.map(row).join('')}</tbody>`).join('')}</table></div>
    ${spx.length ? `<p class="dim small">Stock index prices as of ${formatTime(spx.at(-1).time)}. Select a name to open its chart.</p>` : ''}`;
}

const PHASES = { Leading: 'ahead of the S&P 500 over 3 months and still pulling ahead this month', Fading: 'ahead over 3 months but behind this month', Improving: 'behind over 3 months but ahead this month', Lagging: 'behind on both' };

async function drawSectors() {
  const bars = await loadBars(['SPY', ...SECTORS.map(([s]) => s)]);
  const rows = rotation(SECTORS.map(([symbol, name]) => ({ symbol, name, bars: bars.get(symbol) })), bars.get('SPY'));
  if (rows.every((r) => r.rel3 === null)) { $('#sectors').innerHTML = '<h2>Sector rotation</h2><p class="dim">Sector prices unavailable.</p>'; return; }
  const max = Math.max(...rows.map((r) => Math.abs(r.rel3 ?? 0)), 0.01);
  const bar = (r) => { const w = (Math.abs(r.rel3 ?? 0) / max) * 50; return `<span class="dbar" data-tip="${esc(`${r.name}: ${signed(r.rel3)} against the S&P 500 over 3 months`)}"><i class="${r.rel3 >= 0 ? 'up' : 'down'}" style="width:${w.toFixed(1)}%;${r.rel3 >= 0 ? 'left:50%' : `left:${(50 - w).toFixed(1)}%`}"></i></span>`; };
  const names = (p) => rows.filter((r) => r.phase === p).map((r) => r.name).join(', ');
  $('#sectors').innerHTML = `<h2>Sector rotation</h2>
    <p>${['Leading', 'Improving', 'Fading', 'Lagging'].filter(names).map((p) => `<b>${p}:</b> ${names(p)}`).join('. ')}.</p>
    <div class="scroll"><table class="mini wide-table rot"><thead><tr><th>Sector</th><th>State</th><th class="mid">3 months against the S&amp;P 500</th><th></th><th>1 month against it</th><th>Own 3-month return</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${link(r.symbol, r.name)}</td><td><span class="pill tone-${r.tone}">${r.phase}</span></td><td>${bar(r)}</td><td class="${toneOf(r.rel3)}">${signed(r.rel3)}</td><td class="${toneOf(r.rel1)}">${signed(r.rel1)}</td><td>${signed(r.r3)}</td></tr>`).join('')}</tbody></table></div>
    <details class="howto"><summary>How to read this</summary><ul>${Object.entries(PHASES).map(([k, v]) => `<li><b>${k}</b>: ${v}.</li>`).join('')}<li>Describes what money has favoured recently. Leadership can change quickly.</li></ul></details>`;
}

async function drawEconomy() {
  try {
    const { series, missing } = await fetchMacro();
    const cards = economyCards(series);
    const when = (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric', ...(d.endsWith('-01') ? {} : { day: 'numeric' }) }).format(new Date(`${d}T00:00:00Z`));
    $('#economy').innerHTML = `<h2>The economy</h2><div class="econ">${cards.map((c) => `<article class="ecard"><small>${esc(c.name)}</small><b>${c.text}</b><span class="dim">${when(c.date)}${c.change ? ` · ${esc(c.change)}` : ''}</span>${trendLine(c.rows, c.f, c.name)}<p>${esc(c.read)}</p></article>`).join('')}</div>
      <p class="dim small">US figures from FRED, the St. Louis Fed's public database. Lines cover up to 5 years. Monthly figures are published with a delay of several weeks.${missing.length ? ` ${missing.length} series did not load this time.` : ''}</p>`;
  } catch (e) {
    $('#economy').innerHTML = `<h2>The economy</h2><p class="status">Economic data unavailable: ${esc(e.message)}. The Treasury yield above still works.</p>`;
  }
}

mountShell('markets');
mountFooter();
mountTips();
window.addEventListener('ta-theme', drawAssets);
Promise.allSettled([drawAssets(), drawSectors(), drawEconomy()]).then(() => { document.body.dataset.ready = '1'; });

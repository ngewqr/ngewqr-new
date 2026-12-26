// Today: the one screen that answers "what is the market doing?"
import { fetchSeries } from './data.js';
import { moodSeries, MOODS } from './analysis/mood.js';
import { breadth } from './analysis/scan.js';
import { initMarket, drawChart as drawMarket } from './market.js';
import { loadUniverse } from './scan/load.js';
import { rowsFor, inProgress, pct, breadthLabel } from './scan/common.js';
import { formatTime } from './chart.js';
import { mountShell, mountFooter, esc } from './ui/shell.js';
import { loadTrades, summarizeTrades } from './journal/api.js';
import { fetchQuotes, fetchNews } from './data.js';
import { loadPortfolio, sectorOf } from './portfolio-data.js';
import { valuePortfolio } from './analysis/portfolio.js';
import { loadAuto, autoSummary } from './auto/panel.js';
import { newsList } from './stock/panels.js';
import { STOCKS } from './scan/universe.js';
import { longDate, fullDate, daysUntil, zoneLabel } from './ui/time.js';
import { num, signed, toneOf } from './ui/format.js';

const $ = (s) => document.querySelector(s);
const MARKETS = [['SPY', 'S&P 500'], ['QQQ', 'Nasdaq 100'], ['IWM', 'Small caps']];

const brief = { mood: null, breadth: null, setups: null, vix: null };

function moodStrip(ms, n = 250) {
  const tail = ms.slice(-n).filter(Boolean);
  if (!tail.length) return '';
  const w = 100 / tail.length;
  const color = { calm: 'var(--bull)', ranging: 'var(--info)', nervous: 'var(--warn)', freefall: 'var(--bear)' };
  const share = Object.keys(MOODS).map((id) => [id, tail.filter((x) => x.mood === id).length / tail.length]);
  return `<svg class="mood-strip" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">${
    tail.map((x, i) => `<rect x="${(i * w).toFixed(3)}" y="0" width="${(w + 0.05).toFixed(3)}" height="10" fill="${color[x.mood]}"/>`).join('')}</svg>
    <p class="dim legend">${share.map(([id, s]) => `<span class="pill tone-${MOODS[id].tone}">${MOODS[id].label}</span> ${(s * 100).toFixed(0)}%`).join(' · ')} of the last ${tail.length} sessions</p>`;
}

async function loadMoods() {
  const res = await Promise.allSettled(MARKETS.map(([s]) => fetchSeries(s, '1Y')));
  const items = MARKETS.map(([sym, name], i) => {
    if (res[i].status !== 'fulfilled') return { sym, name, err: true };
    const bars = res[i].value.bars;
    const ms = moodSeries(bars);
    const last = ms.at(-1);
    let since = ms.length - 1;
    while (since > 0 && ms[since - 1]?.mood === last?.mood) since--;
    return { sym, name, bars, ms, last, since: bars[since].time };
  });
  const spy = items[0];
  brief.mood = spy.err || !spy.last ? null : { ...spy.last, ...MOODS[spy.last.mood], since: spy.since };
  $('#moods').innerHTML = `<h2>Market mood</h2>
    <div class="mood-cards">${items.map((x) => (x.err || !x.last
    ? `<div class="mood-card"><small>${x.name}</small><span class="dim">unavailable</span></div>`
    : `<a class="mood-card tone-${MOODS[x.last.mood].tone}" href="stock.html?t=${x.sym}&tf=1Y&tab=chart"><small>${x.name} · ${x.sym}</small><b>${MOODS[x.last.mood].label}</b><span>since ${formatTime(x.since)}</span></a>`)).join('')}</div>
    ${spy.ms ? `<h3>S&amp;P 500 mood, last year</h3>${moodStrip(spy.ms)}` : ''}
    <details class="howto"><summary>How the mood is decided</summary><ul>
      <li><b>Free fall</b>: down at least 5% in 10 days, more than twice a normal 10-day move, and below the 50-day average.</li>
      <li><b>Nervous</b>: 20-day volatility in the top 20% of the past year.</li>
      <li><b>Calm</b>: a clear trend (ADX 20 or more) without high volatility.</li>
      <li><b>Ranging</b>: no clear trend.</li>
      <li>The label only changes after two days agree, so one odd day doesn't flip it.</li></ul></details>`;
  renderBrief();
}

async function loadSetups() {
  const status = $('#setups-status');
  const { preps, dates } = await loadUniverse((done, total) => {
    status.innerHTML = `<div class="progress"><i style="width:${(done / total) * 100}%"></i></div><span class="dim">Scanning ${done} / ${total} tickers…</span>`;
  });
  if (!dates.length) { status.innerHTML = '<p class="status">Scanner data unavailable.</p>'; return; }
  const date = dates[0];
  const rows = rowsFor(preps, date);
  brief.breadth = breadth(rows);
  const top = (tier) => rows.filter((r) => r.tier === tier).sort((a, b) => (b.tested.avg ?? -9) - (a.tested.avg ?? -9));
  const bull = top('bullish');
  const bear = top('bearish');
  brief.setups = { bull: bull.length, bear: bear.length, mixed: rows.filter((r) => r.tier === 'mixed').length, date, live: inProgress(date) };
  const list = (xs, tone) => (xs.length
    ? `<ul class="setup-list">${xs.slice(0, 6).map((r) => `<li><a href="stock.html?t=${encodeURIComponent(r.symbol)}&tf=6M&tab=chart"><b>${esc(r.symbol)}</b> <span class="${r.change >= 0 ? 'pos' : 'neg'}">${pct(r.change)}</span> <span class="dim">${esc(r.signals.map((s) => s.label.replace(/\s*\(.*\)$/, '')).join(', '))}</span></a></li>`).join('')}</ul>${xs.length > 6 ? `<p class="dim">+${xs.length - 6} more</p>` : ''}`
    : `<p class="dim">None ${tone === 'bull' ? 'bullish' : 'bearish'} today.</p>`);
  status.innerHTML = `${brief.setups.live ? '<p><span class="pill tone-warn">Session in progress: can change by the close</span></p>' : ''}
    <div class="setup-cols"><div><h3 class="tone-text-bull">Bullish setups · ${bull.length}</h3>${list(bull, 'bull')}</div>
    <div><h3 class="tone-text-bear">Bearish setups · ${bear.length}</h3>${list(bear, 'bear')}</div></div>
    <p><a href="scan.html">Open the full scan →</a></p>`;
  renderBrief();
}

async function loadJournal() {
  const el = $('#journal-card');
  try {
    const [trades, auto] = await Promise.all([loadTrades(), loadAuto().catch(() => null)]);
    const s = await summarizeTrades(trades);
    el.innerHTML = `<h2>Paper trades</h2>${s.open
      ? `<p><b>${s.open}</b> open · unrealized <span class="${s.unrealized >= 0 ? 'pos' : 'neg'}">${s.unrealized >= 0 ? '+' : ''}${s.unrealized.toFixed(2)}R</span> · closed ${s.closed} (${s.closed ? `${(s.winRate * 100).toFixed(0)}% winners, average ${s.avgR >= 0 ? '+' : ''}${s.avgR.toFixed(2)}R` : 'none yet'})</p>`
      : `<p class="dim">No open paper trades. ${s.closed ? `${s.closed} closed so far.` : ''}</p>`}
      ${auto ? autoSummary(auto) : ''}
      <p><a href="journal.html">Open the journal →</a></p>`;
  } catch (e) {
    el.innerHTML = `<h2>Paper trades</h2><p class="dim">${esc(e.message)}</p><p><a href="journal.html">Open the journal →</a></p>`;
  }
}

// Earnings ahead for what you hold or watch; the largest companies if nothing is saved.
async function loadComing() {
  const el = $('#coming');
  let pf = null;
  try { pf = await loadPortfolio(); } catch { /* storage not set up: fall back to large companies */ }
  const own = pf ? [...new Set([...pf.holdings.map((h) => h.symbol), ...pf.watchlist])] : [];
  try {
    const quotes = await fetchQuotes(own.length ? own : STOCKS.slice(0, 60).map((s) => s.symbol));
    const soon = quotes.filter((q) => q.nextEarnings && daysUntil(q.nextEarnings) <= 21).sort((a, b) => a.nextEarnings - b.nextEarnings);
    const v = pf?.holdings.length ? valuePortfolio(pf.holdings, quotes, sectorOf) : null;
    el.innerHTML = `<h2>Coming up</h2>
      ${v ? `<p>Your holdings are worth <b>$${num(v.value, 0)}</b>, <span class="${toneOf(v.day)}">${signed(v.dayPct, 2)}</span> on the day. <a href="portfolio.html">Open the portfolio →</a></p>` : ''}
      <h3>Earnings in the next 3 weeks${own.length ? '' : ', large companies'}</h3>
      ${soon.length ? `<ul class="setup-list">${soon.slice(0, 7).map((q) => `<li><a href="stock.html?t=${encodeURIComponent(q.symbol)}&tab=events"><b>${esc(q.symbol)}</b> ${esc(q.name || '')} <span class="dim">${fullDate(q.nextEarnings)}${q.earningsEstimate ? ', estimated' : ''}</span></a></li>`).join('')}</ul>` : '<p class="dim">None.</p>'}
      ${own.length ? '' : '<p class="dim">Add holdings or a watchlist in <a href="portfolio.html">Portfolio</a> to see your own names here.</p>'}`;
  } catch (e) {
    el.innerHTML = `<h2>Coming up</h2><p class="dim">Earnings dates unavailable: ${esc(e.message)}</p>`;
  }
}

async function loadHeadlines() {
  const el = $('#headlines');
  try { el.innerHTML = `<h2>Market headlines</h2>${newsList(await fetchNews('SPY'), 6)}`; } catch (e) { el.innerHTML = `<h2>Market headlines</h2><p class="dim">Unavailable: ${esc(e.message)}</p>`; }
}

/** Plain-language brief built from whatever has loaded so far. */
function renderBrief() {
  const lines = [];
  const m = brief.mood;
  if (m) lines.push(`<p class="lead">The S&amp;P 500 is <span class="pill tone-${m.tone}">${m.label}</span> since ${formatTime(m.since)}. ${esc(m.reason)}.</p><p>${esc(m.play)}</p>`);
  const vix = brief.vix;
  if (vix) lines.push(`<p>VIX is ${vix.last.toFixed(1)} (${vix.regime.label.toLowerCase()}), ${Math.abs(vix.vsAvg * 100).toFixed(0)}% ${vix.vsAvg >= 0 ? 'above' : 'below'} its 20-day average${vix.term ? `; the term structure is ${vix.term.state}` : ''}.</p>`);
  const b = brief.breadth;
  if (b) {
    const { label } = breadthLabel(b);
    const washed = b.sectors.filter((s) => s.washed).map((s) => s.sector);
    lines.push(`<p>Breadth: <b>${label.toLowerCase()}</b>. ${(b.up * 100).toFixed(0)}% of ${b.n} large stocks rose and ${(b.down3 * 100).toFixed(0)}% fell 3% or more${washed.length ? `; washed-out sectors: ${washed.map(esc).join(', ')}` : ''}.</p>`);
  }
  const s = brief.setups;
  if (s) lines.push(`<p>The scan found <b>${s.bull}</b> bullish and <b>${s.bear}</b> bearish setups, with ${s.mixed} mixed${s.live ? ' so far today' : ` on ${s.date}`}.</p>`);
  $('#brief').innerHTML = `<h2>The brief</h2>${lines.join('') || '<p class="dim">Reading the market…</p>'}<p class="dim small">Describes conditions; not a recommendation.</p>`;
}

mountShell('today');
mountFooter();
const drawDate = () => { const now = Date.now() / 1000; $('#today-date').textContent = `${longDate(now)} (${zoneLabel(now)})`; };
drawDate();
window.addEventListener('ta-theme', () => { drawDate(); drawMarket(); loadComing(); });
window.addEventListener('ta-vix', (e) => { brief.vix = e.detail; renderBrief(); });
initMarket();
Promise.allSettled([loadMoods(), loadSetups(), loadJournal(), loadComing(), loadHeadlines()]).then(() => { document.body.dataset.ready = '1'; });

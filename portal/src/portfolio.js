// Portfolio page: real holdings and a watchlist, valued with live quotes.
import { fetchQuotes, cleanSymbol } from './data.js';
import { loadPortfolio, saveHolding, removeHolding, setWatch, sectorOf } from './portfolio-data.js';
import { valuePortfolio, concentration } from './analysis/portfolio.js';
import { mountShell, mountFooter, esc } from './ui/shell.js';
import { num, share, signed, toneOf } from './ui/format.js';
import { fullDate, dayMonth, daysUntil, stamp } from './ui/time.js';

const $ = (s) => document.querySelector(s);
let data = { holdings: [], watchlist: [] };
let quotes = [];

const money = (v) => (v === null ? '–' : `${v < 0 ? '−' : ''}$${num(Math.abs(v), Math.abs(v) >= 10000 ? 0 : 2)}`);
const gain = (v) => (v === null ? '–' : `${v > 0 ? '+' : ''}${money(v)}`);
const link = (s) => `<a href="stock.html?t=${encodeURIComponent(s)}"><b>${esc(s)}</b></a>`;
const earn = (t, est) => (t ? `${dayMonth(t)}${est ? ' est.' : ''}` : '–');

function status(msg) { $('#pf-status').textContent = msg || ''; $('#pf-status').hidden = !msg; }

async function refresh() {
  try {
    data = await loadPortfolio();
  } catch (e) {
    status(e.message);
    $('#pf-holdings').innerHTML = '<h2>Holdings</h2><p class="dim">Nothing to show until storage is available.</p>';
    $('#pf-watch').innerHTML = '<h2>Watchlist</h2><p class="dim">Nothing to show until storage is available.</p>';
    return;
  }
  status('');
  const symbols = [...data.holdings.map((h) => h.symbol), ...data.watchlist];
  try { quotes = await fetchQuotes(symbols); } catch (e) { quotes = []; status(`Prices unavailable: ${e.message}`); }
  draw();
}

function draw() {
  const p = valuePortfolio(data.holdings, quotes, sectorOf);
  const time = Math.max(0, ...quotes.map((q) => q.time || 0));
  const card = (label, value, note, tone = '') => `<div class="ocard"><small>${label}</small><b class="${tone}">${value}</b><span>${note}</span></div>`;
  const soon = quotes.filter((q) => q.nextEarnings && daysUntil(q.nextEarnings) <= 30).sort((a, b) => a.nextEarnings - b.nextEarnings);
  const notes = concentration(p);
  $('#pf-summary').innerHTML = p.rows.length ? `<div class="ocards">
      ${card('Total value', money(p.value), time ? `as of ${stamp(time)}` : '')}
      ${card('Today', gain(p.day), signed(p.dayPct, 2), toneOf(p.day))}
      ${card('Total gain or loss', gain(p.gain), `${signed(p.gainPct)} on ${money(p.cost)} cost`, toneOf(p.gain))}
      ${card('Next earnings', soon[0] ? esc(soon[0].symbol) : 'None soon', soon[0] ? fullDate(soon[0].nextEarnings) : 'within 30 days')}
    </div>
    ${notes.length ? `<ul class="warn-list">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    ${p.skipped.length ? `<p class="dim">Not in the totals (no price, or not in US dollars): ${p.skipped.map(esc).join(', ')}.</p>` : ''}` : '';
  $('#pf-holdings').innerHTML = `<h2>Holdings</h2>${p.rows.length ? `<div class="scroll"><table class="mini wide-table"><thead><tr><th>Ticker</th><th>Shares</th><th>Avg cost</th><th>Price</th><th>Today</th><th>Value</th><th>Gain or loss</th><th>Weight</th><th>Earnings</th><th></th></tr></thead><tbody>${
    p.rows.map((r) => `<tr><td>${link(r.symbol)}<small>${esc(r.note || r.name || '')}</small></td><td>${num(r.shares, Number.isInteger(r.shares) ? 0 : 2)}</td><td>${num(r.avg_cost)}</td><td>${num(r.price)}${r.currency && r.currency !== 'USD' ? ` ${esc(r.currency)}` : ''}</td><td class="${toneOf(r.dayPct)}">${signed(r.dayPct, 2)}</td><td>${r.counted ? money(r.value) : num(r.value)}</td><td class="${toneOf(r.gain)}">${r.counted ? gain(r.gain) : num(r.gain)}<small>${signed(r.gainPct)}</small></td><td>${share(r.weight)}</td><td>${earn(r.nextEarnings)}</td><td class="actions"><button type="button" data-edit="${esc(r.symbol)}">Edit</button> <button type="button" data-remove="${esc(r.symbol)}">Remove</button></td></tr>`).join('')}</tbody></table></div>
    ${p.sectors.length > 1 ? `<h3>By sector</h3><table class="mini sect">${p.sectors.map((s) => `<tr><td>${esc(s.sector)}</td><td class="fill"><i style="width:${(s.weight * 100).toFixed(1)}%"></i></td><td>${share(s.weight)}</td></tr>`).join('')}</table>` : ''}`
    : '<p class="dim">No holdings yet. Add the first one below.</p>'}`;
  const by = new Map(quotes.map((q) => [q.symbol, q]));
  $('#pf-watch').innerHTML = `<h2>Watchlist</h2>
    <form id="pw-form" class="ticker" autocomplete="off"><label class="vh" for="pw-symbol">Ticker to watch</label><input id="pw-symbol" maxlength="15" placeholder="Ticker" spellcheck="false" required><button type="submit">Watch</button></form>
    ${data.watchlist.length ? `<div class="scroll"><table class="mini wide-table"><thead><tr><th>Ticker</th><th>Price</th><th>Today</th><th>From 52-week high</th><th>Forward P/E</th><th>Earnings</th><th></th></tr></thead><tbody>${data.watchlist.map((s) => {
    const q = by.get(s) || {};
    return `<tr><td>${link(s)}<small>${esc(q.name || '')}</small></td><td>${num(q.price)}</td><td class="${toneOf(q.changePct)}">${signed(typeof q.changePct === 'number' ? q.changePct / 100 : null, 2)}</td><td>${signed(q.price && q.high52 ? q.price / q.high52 - 1 : null)}</td><td>${num(q.forwardPe, 1)}</td><td>${earn(q.nextEarnings, q.earningsEstimate)}</td><td class="actions"><button type="button" data-unwatch="${esc(s)}">Remove</button></td></tr>`;
  }).join('')}</tbody></table></div>` : '<p class="dim">Nothing on the watchlist yet.</p>'}`;
}

async function act(fn, msg) {
  $('#pf-msg').textContent = 'Saving…';
  try { await fn(); $('#pf-msg').textContent = msg; await refresh(); } catch (e) { $('#pf-msg').textContent = e.message; status(e.message); }
}
/** Rejects tickers Yahoo doesn't know, so typos are not stored. */
async function known(raw) {
  const s = cleanSymbol(raw);
  if (!s) throw new Error('That is not a valid ticker.');
  const q = await fetchQuotes([s]);
  if (!q.length || q[0].price === null) throw new Error(`No price found for ${s}. Check the ticker.`);
  return s;
}

mountShell('portfolio');
mountFooter();
$('#pf-form').addEventListener('submit', (e) => {
  e.preventDefault();
  act(async () => {
    const symbol = await known($('#pf-symbol').value);
    await saveHolding({ symbol, shares: Number($('#pf-shares').value), avg_cost: Number($('#pf-cost').value), note: $('#pf-note').value || null });
    $('#pf-form').reset();
  }, 'Saved.');
});
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'pw-form') return;
  e.preventDefault();
  act(async () => setWatch(await known($('#pw-symbol').value), true), 'Added to the watchlist.');
});
document.addEventListener('click', (e) => {
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if (d.edit) {
    const h = data.holdings.find((x) => x.symbol === d.edit);
    $('#pf-symbol').value = h.symbol; $('#pf-shares').value = Number(h.shares); $('#pf-cost').value = Number(h.avg_cost); $('#pf-note').value = h.note || '';
    $('#pf-shares').focus();
  } else if (d.remove) {
    if (confirm(`Remove ${d.remove} from your holdings?`)) act(() => removeHolding(d.remove), 'Removed.');
  } else if (d.unwatch) act(() => setWatch(d.unwatch, false), 'Removed from the watchlist.');
});
window.addEventListener('ta-theme', draw);
refresh().then(() => { document.body.dataset.ready = '1'; });

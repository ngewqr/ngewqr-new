// Journal page: log paper trades, see them marked to market, close them.
import { fetchSeries, cleanSymbol } from '../data.js';
import { atrValues } from '../indicators/atr.js';
import { moodSeries } from '../analysis/mood.js';
import { positionSize, defaultStop } from '../analysis/sizing.js';
import { tstat, evidence } from '../analysis/stats.js';
import { UNIVERSE } from '../scan/universe.js';
import { loadTrades, openTrade, closeTrade, deleteTrade, latestPrices, rMultiple } from './api.js';
import { riskWall } from './rules.js';
import { mountAuto } from '../auto/panel.js';
import { mountTips } from '../ui/bars.js';
import { dayMonth } from '../ui/time.js';
import { mountShell, mountFooter, store, esc } from '../ui/shell.js';

const $ = (s) => document.querySelector(s);
const SECTOR = Object.fromEntries(UNIVERSE.map((u) => [u.symbol, u.sector]));
const money = (v) => (v === null || v === undefined ? '–' : `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
const rTxt = (r) => (r === null || r === undefined ? '–' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`);

let trades = [];
let prices = {};
let marketMood = null;
let lookup = null; // { symbol, price, atr, mood }

const v = (id) => $(id).value;
const n = (id) => Number(v(id));

function formTrade() {
  return { symbol: cleanSymbol(v('#jr-symbol')), side: v('#jr-side'), entry: n('#jr-entry'), stop: n('#jr-stop'), target: v('#jr-target') ? n('#jr-target') : null, qty: n('#jr-qty'), reason: v('#jr-reason').trim() };
}

const openTrades = () => trades.filter((t) => t.exit === null || t.exit === undefined);
const closedTrades = () => trades.filter((t) => t.exit !== null && t.exit !== undefined).sort((a, b) => (a.closed_at < b.closed_at ? -1 : 1));

function drawWall() {
  const t = formTrade();
  const account = n('#jr-account');
  const riskPct = n('#jr-risk');
  store.set('ta-account', String(account));
  store.set('ta-risk', String(riskPct));
  if (!t.symbol || !(t.entry > 0) || !(t.stop > 0) || !(t.qty > 0)) { $('#jr-wall').innerHTML = ''; return; }
  const checks = riskWall({
    account, riskPct, trade: t, sector: SECTOR[t.symbol] || null,
    open: openTrades().map((x) => ({ ...x, sector: SECTOR[x.symbol] || null })),
    closed: closedTrades(),
    marketMood,
  });
  const fails = checks.filter((c) => !c.pass);
  $('#jr-wall').innerHTML = `<div class="wall ${fails.length ? 'warn' : 'ok'}"><b>Risk wall: ${fails.length ? `${fails.length} warning${fails.length > 1 ? 's' : ''}` : 'all checks pass'}</b><ul>${
    checks.map((c) => `<li class="${c.pass ? 'pass' : 'fail'}">${c.pass ? '✓' : '✗'} ${esc(c.label)}</li>`).join('')}</ul>${fails.length ? '<p class="dim">You can still log a paper trade; the warnings are saved in your habits, not hidden.</p>' : ''}</div>`;
}

async function lookupSymbol(sym) {
  if (!sym) return null;
  const { bars } = await fetchSeries(sym, '1Y');
  const atr = atrValues(bars, 14).at(-1);
  const mood = moodSeries(bars).at(-1)?.mood ?? null;
  let price = bars.at(-1).close;
  try { price = (await fetchSeries(sym, '1D')).bars.at(-1).close; } catch { /* daily close is fine */ }
  return { symbol: sym, price, atr, mood };
}

async function fill() {
  const sym = cleanSymbol(v('#jr-symbol'));
  if (!sym) { $('#jr-msg').textContent = 'Enter a ticker first.'; return; }
  $('#jr-msg').textContent = 'Looking up…';
  try {
    lookup = await lookupSymbol(sym);
    const side = v('#jr-side');
    $('#jr-entry').value = lookup.price.toFixed(2);
    $('#jr-stop').value = defaultStop(lookup.price, lookup.atr, side).toFixed(2);
    const s = positionSize({ account: n('#jr-account'), riskPct: n('#jr-risk'), entry: lookup.price, stop: n('#jr-stop'), side, atr: lookup.atr });
    $('#jr-qty').value = s.ok ? s.shares : '';
    $('#jr-hint').textContent = `${sym}: last ${lookup.price.toFixed(2)}, typical daily range (ATR) ${lookup.atr.toFixed(2)}, mood ${lookup.mood || 'n/a'}.`;
    $('#jr-msg').textContent = '';
  } catch (e) {
    $('#jr-msg').textContent = e.message;
  }
  drawWall();
}

async function submit(e) {
  e.preventDefault();
  const t = formTrade();
  if (!t.symbol) { $('#jr-msg').textContent = 'Invalid ticker.'; return; }
  $('#jr-msg').textContent = 'Saving…';
  try {
    if (!lookup || lookup.symbol !== t.symbol) lookup = await lookupSymbol(t.symbol).catch(() => null);
    await openTrade({ ...t, mood: lookup?.mood ?? null });
    $('#jr-msg').textContent = 'Logged.';
    $('#jr-form').reset();
    restoreAccount();
    $('#jr-wall').innerHTML = '';
    $('#jr-hint').textContent = '';
    history.replaceState(null, '', location.pathname);
    await refresh();
  } catch (err) {
    $('#jr-msg').textContent = err.message;
  }
}

function drawOpen() {
  const list = openTrades();
  if (!list.length) { $('#jr-open').innerHTML = '<p class="dim">No open paper trades.</p>'; return; }
  $('#jr-open').innerHTML = `<div class="scan-table-wrap"><table class="mini jr"><thead><tr><th>Ticker</th><th>Side</th><th>Shares</th><th>Entry</th><th>Stop</th><th>Last</th><th>P&amp;L</th><th>R</th><th>Opened</th><th></th></tr></thead><tbody>${
    list.map((t) => {
      const last = prices[t.symbol];
      const pnl = last ? (t.side === 'long' ? last - t.entry : t.entry - last) * t.qty : null;
      const r = last ? rMultiple(t, last) : null;
      const hitStop = last && (t.side === 'long' ? last <= t.stop : last >= t.stop);
      return `<tr><td><a href="stock.html?t=${encodeURIComponent(t.symbol)}&tf=6M"><b>${esc(t.symbol)}</b></a>${t.reason ? `<small>${esc(t.reason)}</small>` : ''}</td><td>${t.side}</td><td>${t.qty}</td><td>${Number(t.entry).toFixed(2)}</td><td>${Number(t.stop).toFixed(2)}${hitStop ? ' <span class="ev ev-weak">stop reached</span>' : ''}</td><td>${last ? last.toFixed(2) : '–'}</td><td class="${pnl >= 0 ? 'pos' : 'neg'}">${money(pnl)}</td><td class="${r >= 0 ? 'pos' : 'neg'}">${rTxt(r)}</td><td>${dayMonth(Date.parse(t.opened_at) / 1000)}</td><td class="actions"><button type="button" data-close="${t.id}">Close</button> <button type="button" data-del="${t.id}" title="Delete this record">×</button></td></tr>`;
    }).join('')}</tbody></table></div>`;
}

function drawClosed() {
  const list = closedTrades();
  if (!list.length) { $('#jr-closed').innerHTML = '<p class="dim">No closed trades yet.</p>'; $('#jr-stats').innerHTML = ''; return; }
  const rs = list.map((t) => rMultiple(t, t.exit));
  const t = tstat(rs);
  const ev = evidence(t);
  const total = rs.reduce((a, b) => a + b, 0);
  $('#jr-stats').innerHTML = `<div class="ocards">
    <div class="ocard"><small>Closed trades</small><b>${list.length}</b><span>${rs.filter((r) => r > 0).length} winners</span></div>
    <div class="ocard"><small>Average</small><b>${rTxt(total / rs.length)}</b><span>per trade</span></div>
    <div class="ocard"><small>Total</small><b>${rTxt(total)}</b><span>${money(list.reduce((a, x) => a + (x.side === 'long' ? x.exit - x.entry : x.entry - x.exit) * x.qty, 0))} on paper</span></div>
    <div class="ocard"><small>Real or luck?</small><b><span class="ev ev-${ev.level}">${ev.label}</span></b><span>${list.length < 30 ? `only ${list.length} trades: under about 30, results are mostly noise` : `t = ${t.toFixed(2)}`}</span></div></div>`;
  $('#jr-closed').innerHTML = `<div class="scan-table-wrap"><table class="mini jr"><thead><tr><th>Ticker</th><th>Side</th><th>Shares</th><th>Entry</th><th>Stop</th><th>Exit</th><th>R</th><th>Opened → closed</th><th>Why / how it ended</th></tr></thead><tbody>${
    [...list].reverse().map((x) => {
      const r = rMultiple(x, x.exit);
      const d = (s) => dayMonth(Date.parse(s) / 1000);
      return `<tr><td><b>${esc(x.symbol)}</b></td><td>${x.side}</td><td>${x.qty}</td><td>${Number(x.entry).toFixed(2)}</td><td>${Number(x.stop).toFixed(2)}</td><td>${Number(x.exit).toFixed(2)}</td><td class="${r >= 0 ? 'pos' : 'neg'}">${rTxt(r)}</td><td>${d(x.opened_at)} → ${d(x.closed_at)}</td><td>${esc(x.reason || '')}${x.exit_reason ? `<small>${esc(x.exit_reason)}</small>` : ''}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

async function refresh() {
  try {
    trades = await loadTrades();
  } catch (e) {
    $('#jr-open').innerHTML = `<p class="status">${esc(e.message)}</p>`;
    $('#jr-closed').innerHTML = '';
    return;
  }
  prices = await latestPrices([...new Set(openTrades().map((t) => t.symbol))]);
  drawOpen();
  drawClosed();
  drawWall();
}

function restoreAccount() {
  $('#jr-account').value = store.get('ta-account') || 10000;
  $('#jr-risk').value = store.get('ta-risk') || 0.5;
}

function bind() {
  window.addEventListener('ta-theme', () => { drawOpen(); drawClosed(); });
  $('#jr-form').addEventListener('submit', submit);
  $('#jr-fill').addEventListener('click', fill);
  $('#jr-form').addEventListener('input', drawWall);
  $('#jr-open').addEventListener('click', async (e) => {
    const close = e.target.closest('[data-close]')?.dataset.close;
    const del = e.target.closest('[data-del]')?.dataset.del;
    if (close) {
      const t = trades.find((x) => String(x.id) === close);
      const exit = prompt(`Close ${t.symbol} at what price?`, prices[t.symbol]?.toFixed(2) ?? '');
      if (!exit) return;
      const why = prompt('How did it end? (optional)', '') || null;
      try { await closeTrade(t.id, Number(exit), why); await refresh(); } catch (err) { alert(err.message); }
    }
    if (del && confirm('Delete this paper trade record? This cannot be undone.')) {
      try { await deleteTrade(Number(del)); await refresh(); } catch (err) { alert(err.message); }
    }
  });
}

/** Prefill from the Chart's position-size tab (journal.html?new=1&t=…). */
function prefill() {
  const p = new URLSearchParams(location.search);
  if (!p.has('new')) return;
  $('#jr-symbol').value = p.get('t') || '';
  $('#jr-side').value = p.get('side') === 'short' ? 'short' : 'long';
  for (const [k, id] of [['entry', '#jr-entry'], ['stop', '#jr-stop'], ['qty', '#jr-qty']]) if (p.get(k)) $(id).value = p.get(k);
}

(async () => {
  mountShell('journal');
  mountFooter();
mountTips();
mountAuto($('#auto'));
  restoreAccount();
  bind();
  prefill();
  try { marketMood = moodSeries((await fetchSeries('SPY', '1Y')).bars).at(-1)?.mood ?? null; } catch { /* mood check skipped */ }
  await refresh();
  document.body.dataset.ready = '1';
})();

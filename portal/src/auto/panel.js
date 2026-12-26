// Automatic paper trading: the summary on Today and the panel on Journal.
import { call } from '../journal/api.js';
import { MOODS } from '../analysis/mood.js';
import { LIMITS } from '../analysis/paper.js';
import { UNIVERSE } from '../scan/universe.js';
import { esc } from '../ui/shell.js';
import { num, signed, toneOf } from '../ui/format.js';
import { formatTime } from '../chart.js';
import { clock, zoneLabel } from '../ui/time.js';
import { trendLine } from '../ui/bars.js';

const runTime = () => Math.floor(Date.now() / 86400_000) * 86400 + 21.5 * 3600; // 21:30 UTC, the first scheduled try
const what = 'Daily run unavailable';
export const loadAuto = () => call('/auto', undefined, what);
export const setAuto = (change) => call('/auto', { action: 'set', ...change }, what);
const link = (s) => `<a href="stock.html?t=${encodeURIComponent(s)}&tab=chart&tf=6M"><b>${esc(s)}</b></a>`;
const r2 = (r) => `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`;

/** What the last run did, in sentences. */
export function dayText(d) {
  const out = [];
  if (d.opened.length) out.push(`Opened ${d.opened.map((o) => `${link(o.symbol)} (${num(o.shares, 0)} shares at ${num(o.entry)}, stop ${num(o.stop)})`).join(', ')}.`);
  if (d.closed.length) out.push(`Closed ${d.closed.map((c) => `${link(c.symbol)} <span class="${toneOf(c.pnl)}">${r2(c.r)}</span> (${esc(c.why.toLowerCase())})`).join(', ')}.`);
  if (d.orders.length) out.push(`Planned for the next open: ${d.orders.map((o) => `${link(o.symbol)} (${esc(o.rule)})`).join(', ')}.`);
  if (d.stopped) out.push(`No new trades: ${esc(d.stopped)}.`);
  else if (!d.orders.length) out.push(d.signals ? `${d.signals} signal${d.signals > 1 ? 's' : ''}, all blocked by the risk checks.` : 'No rule gave a signal.');
  if (d.notes.length) out.push(esc(d.notes.join('. ')) + '.');
  return out.join(' ');
}

export function autoSummary(a) {
  const d = a.days[0];
  if (!d) return '<h3>Daily run</h3><p class="dim">The first run happens after the next US close.</p>';
  return `<h3>Daily run · ${formatTime(d.date)}</h3><p>Paper account <b>$${num(d.equity, 0)}</b> <span class="${toneOf(d.dayPct)}">${signed(d.dayPct, 2)}</span> on the day, ${a.state.positions.length} open. ${dayText(d)}</p>`;
}

function panel(a) {
  const d = a.days[0];
  const st = a.state;
  const card = (label, value, note, tone = '') => `<div class="ocard"><small>${label}</small><b class="${tone}">${value}</b><span>${note}</span></div>`;
  const wins = a.trades.filter((t) => t.pnl > 0).length;
  const total = d ? d.equity / LIMITS.start - 1 : 0;
  return `<div class="card-head"><h2>Daily run (automatic, paper only)</h2>
      <button type="button" data-auto="${a.enabled ? 'off' : 'on'}">${a.enabled ? 'Switch off' : 'Switch on'}</button></div>
    <p>After each US close, at about ${clock(runTime())} ${zoneLabel()}, it checks the Scanner's ${UNIVERSE.length} tickers and trades a pretend $${num(LIMITS.start, 0)} account by fixed rules. It has no broker connection.${a.enabled ? '' : ' <b>It is switched off:</b> open trades still follow their stops, but nothing new opens.'}</p>
    ${st?.halted ? `<p class="status">Halted after a ${Math.abs(LIMITS.maxDrawdown * 100)}% fall from the peak. <button type="button" data-auto="resume">Resume from here</button></p>` : ''}
    ${d ? `<div class="ocards">
      ${card('Paper account', `$${num(d.equity, 0)}`, `${signed(total)} since the start`, toneOf(total))}
      ${card('Last session', signed(d.dayPct, 2), formatTime(d.date), toneOf(d.dayPct))}
      ${card('From its peak', signed(d.drawdown), `halts at −${Math.abs(LIMITS.maxDrawdown * 100)}%`)}
      ${card('Closed trades', String(a.trades.length), a.trades.length ? `${wins} winners` : 'none yet')}
      ${card('Market mood', MOODS[d.mood]?.label || '–', 'S&amp;P 500')}
    </div><p>${dayText(d)}</p>` : '<p class="dim">No run yet. The first one happens after the next US close.</p>'}
    <h3>Which rules may trade</h3>
    <p class="seg-row"><button type="button" data-auto="strict" aria-pressed="${a.mode === 'strict'}">Only rules that passed</button> <button type="button" data-auto="practice" aria-pressed="${a.mode === 'practice'}">Also near-misses</button></p>
    <p class="dim">${a.mode === 'strict' ? 'A rule must pass all four gates in the <a href="lab.html">Lab</a> on its latest test.' : 'Rules that pass three of four gates in the <a href="lab.html">Lab</a>, including the luck test, may also trade. They have not beaten simply holding, so treat this as practice.'}${d?.rules.length ? ` At the last run: ${d.rules.map((r) => `${esc(r.name)} (${r.passed ? 'passed' : 'near-miss'})`).join(', ')}.` : d ? ' At the last run: none.' : ''}</p>
    ${a.days.length > 1 ? `<h3>Account value</h3>${trendLine([...a.days].reverse().map((x) => [x.date, x.equity]), (v) => `$${num(v, 0)}`, 'Paper account')}` : ''}
    ${st?.positions.length ? `<h3>Open trades</h3><div class="scroll"><table class="mini wide-table"><thead><tr><th>Ticker</th><th>Opened</th><th>Shares</th><th>Entry</th><th>Stop</th><th>Last</th><th>Result so far</th></tr></thead><tbody>${st.positions.map((p) => `<tr><td>${link(p.symbol)}<small>${esc(p.rule)}</small></td><td>${formatTime(p.entryDate)}</td><td>${num(p.shares, Number.isInteger(p.shares) ? 0 : 2)}</td><td>${num(p.entry)}</td><td>${num(p.stop)}</td><td>${num(p.last)}</td><td class="${toneOf(p.last - p.entry)}">${r2((p.shares * (p.last - p.entry)) / p.risk)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${a.trades.length ? `<details><summary>Closed trades (${a.trades.length})</summary><div class="scroll"><table class="mini wide-table"><thead><tr><th>Ticker</th><th>Dates</th><th>Entry</th><th>Exit</th><th>Result</th><th>Why it closed</th></tr></thead><tbody>${a.trades.map((t) => `<tr><td>${link(t.symbol)}<small>${esc(t.rule)}</small></td><td>${formatTime(t.entryDate)} to ${formatTime(t.exitDate)}</td><td>${num(t.entry)}</td><td>${num(t.exit)}</td><td class="${toneOf(t.pnl)}">${r2(t.r)}</td><td>${esc(t.why)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
    ${d?.blockedCount ? `<details><summary>Signals not taken at the last run (${d.blockedCount})</summary><ul>${d.blocked.map((b) => `<li>${link(b.symbol)} ${esc(b.rule)}: ${esc(b.why.toLowerCase())}</li>`).join('')}</ul></details>` : ''}
    <details><summary>The limits</summary><ul><li>Risk ${LIMITS.riskPct}% of the account per trade, at most ${LIMITS.maxOpen} open, one per sector (funds excepted).</li><li>No new trades after a ${Math.abs(LIMITS.dayStop * 100)}% down day, in Free fall, or when too few prices load.</li><li>Everything new stops at a ${Math.abs(LIMITS.maxDrawdown * 100)}% fall from the peak until you resume it.</li><li>Entries fill at the next open with ${LIMITS.costBps / 100}% cost each way. Results are simulated, not real fills.</li></ul></details>`;
}

export async function mountAuto(el) {
  const draw = async () => {
    try { el.innerHTML = panel(await loadAuto()); } catch (e) { el.innerHTML = `<h2>Daily run</h2><p class="status">${esc(e.message)}</p>`; }
  };
  const CHANGE = { on: { enabled: true }, off: { enabled: false }, strict: { mode: 'strict' }, practice: { mode: 'practice' }, resume: { resume: true } };
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-auto]');
    if (!b) return;
    b.disabled = true;
    try { await setAuto(CHANGE[b.dataset.auto]); await draw(); } catch (err) { b.disabled = false; el.insertAdjacentHTML('beforeend', `<p class="status">${esc(err.message)}</p>`); }
  });
  window.addEventListener('ta-theme', draw);
  await draw();
}

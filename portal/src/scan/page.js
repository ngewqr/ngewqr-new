// Scanner page: load the universe once, then render any date instantly.
import { breadth, tierOutcomes, tierEvidence, HORIZONS, TESTED_H } from '../analysis/scan.js';
import { MOODS } from '../analysis/mood.js';
import { strongBar } from '../analysis/stats.js';
import { loadUniverse } from './load.js';
import { TIERS, inProgress, rowsFor, pct, spark, breadthLabel } from './common.js';
import { mountShell, mountFooter, esc } from '../ui/shell.js';

const $ = (s) => document.querySelector(s);
const LOOKBACK = 60;
const EVIDENCE_TRIALS = 4 * 2; // 4 non-quiet tiers × 2 horizons are compared

const state = { preps: new Map(), dates: [], date: null, showQuiet: false, query: '' };
const rows = (date) => rowsFor(state.preps, date);

function renderBreadth(b) {
  if (!b) return '';
  const washed = b.sectors.filter((s) => s.washed).map((s) => s.sector);
  const { label, tone } = breadthLabel(b);
  return `<div class="breadth tone-${tone}">
    <span class="mk-label">BREADTH</span><span class="pill tone-${tone}">${label}</span>
    <span>${(b.down3 * 100).toFixed(0)}% of ${b.n} stocks down 3%+ · ${(b.up * 100).toFixed(0)}% up · ${washed.length ? `washed out: ${washed.map(esc).join(', ')}` : 'no sector washed out'}</span>
    <b class="score">${b.score}<small>/100</small></b>
    <div class="sector-bars">${b.sectors.map((s) => `<span title="${esc(s.sector)}: median ${pct(s.median)}, ${(s.downShare * 100).toFixed(0)}% down (${s.n})" class="sb ${s.median < 0 ? 'neg' : 'pos'}${s.washed ? ' washed' : ''}"><i style="height:${Math.min(100, Math.abs(s.median) * 100 * 15)}%"></i><small>${esc(s.sector.split(' ')[0].slice(0, 6))}</small></span>`).join('')}</div>
  </div>`;
}

function renderTable(list) {
  const q = state.query.trim().toUpperCase();
  const shown = list.filter((r) => !q || r.symbol.includes(q) || r.sector.toUpperCase().includes(q));
  const order = (r) => -(r.tested.avg ?? -1) * (r.tested.n ? 1 : 0.0001);
  return TIERS.filter((t) => t.id !== 'quiet' || state.showQuiet || q).map((t) => {
    const inTier = shown.filter((r) => r.tier === t.id).sort((a, b) => order(a) - order(b));
    if (!inTier.length) return '';
    return `<tbody class="tier tier-${t.id}"><tr class="tier-head"><th colspan="12">${t.name} · ${inTier.length} <span class="dim">${t.desc}</span></th></tr>
      ${inTier.map((r) => {
    const m = r.mood ? MOODS[r.mood] : null;
    return `<tr class="srow" data-symbol="${esc(r.symbol)}">
        <td class="tk"><b>${esc(r.symbol)}</b></td>
        <td class="dim">${esc(r.sector)}</td>
        <td>${r.close.toFixed(2)} <span class="${r.change >= 0 ? 'pos' : 'neg'}">${pct(r.change)}</span></td>
        <td>${m ? `<span class="pill tone-${m.tone}">${m.label}</span>` : '–'}</td>
        <td class="st">${r.stance === null ? '–' : `${Math.round(r.stance)} <small>${esc(r.stanceLabel)}</small>`}</td>
        <td class="sigs">${r.signals.map((s) => `<span class="sig tone-${s.tone}">${esc(s.label.replace(/\s*\(.*\)$/, ''))}</span>`).join('') || '<span class="dim">–</span>'}</td>
        <td class="tested">${r.tested.n ? `${pct(r.tested.avg)} <small>${(r.tested.pctUp * 100).toFixed(0)}% up · n ${r.tested.n}</small>` : '<span class="dim">–</span>'}</td>
        <td class="notes">${r.notes.map((n) => `<span class="note tone-${n.tone}">${esc(n.text)}</span>`).join('')}</td>
        <td>${spark(r.spark)}</td>
        ${[1, 5, 20].map((h) => `<td class="fwd ${r.forward[h] === null ? '' : r.forward[h] >= 0 ? 'pos' : 'neg'}">${pct(r.forward[h])}</td>`).join('')}
      </tr>`;
  }).join('')}</tbody>`;
  }).join('');
}

function renderRecord(list) {
  const day = { 5: tierOutcomes(list, 5), 20: tierOutcomes(list, 20) };
  const i0 = state.dates.indexOf(state.date);
  const window = state.dates.slice(i0, i0 + LOOKBACK);
  const pooled = window.flatMap((d) => rows(d));
  const look = { 5: tierOutcomes(pooled, 5), 20: tierOutcomes(pooled, 20) };
  // Evidence uses the whole loaded history (about two years), not just the
  // window above: 60 sessions hold only three non-overlapping 20-day outcomes.
  const ref = state.preps.get('SPY') || state.preps.values().next().value;
  const oldestFirst = ref.prep.bars.map((b) => b.time).slice(260);
  const cell = (o) => (o ? `${pct(o.avg / 1)} <small>${(o.pctUp * 100).toFixed(0)}% up · n ${o.n}</small>` : '<span class="dim">–</span>');
  const evCell = (id, h) => {
    if (id === 'all') return '<span class="dim">baseline</span>';
    const e = tierEvidence(oldestFirst, rows, id, h, EVIDENCE_TRIALS);
    return `<span class="ev ev-${e.level}" title="${e.n} non-overlapping dates · t = ${e.t === null ? '–' : e.t.toFixed(2)} · edge ${pct(e.edge, 2)} vs all stocks">${e.label}</span>`;
  };
  const ids = [...TIERS.map((t) => t.id), 'all'];
  const name = (id) => (id === 'all' ? 'All stocks (baseline)' : TIERS.find((t) => t.id === id).name);
  return `<h2>Track record</h2>
    <table class="mini record"><thead><tr><th>Tier</th><th>This date +5d</th><th>This date +20d</th><th>Last ${window.length} sessions +5d</th><th>+20d</th><th>Real or noise? 2 years, +5d</th><th>+20d</th></tr></thead><tbody>
    ${ids.map((id) => `<tr class="${id === 'all' ? 'base' : ''}"><td>${name(id)}</td><td>${cell(day[5][id])}</td><td>${cell(day[20][id])}</td><td>${cell(look[5][id])}</td><td>${cell(look[20][id])}</td><td>${evCell(id, 5)}</td><td>${evCell(id, 20)}</td></tr>`).join('')}
    </tbody></table>
    <p class="dim">Average stock return after being placed in each tier, against all stocks. "Real or noise?" compares each tier with all stocks on dates spaced so outcomes don't overlap, and needs a t-stat of at least ${strongBar(EVIDENCE_TRIALS).toFixed(1)} for "strong" because ${EVIDENCE_TRIALS} comparisons are shown. "Tested" in the table = that stock's own average ${TESTED_H}-day move after the same signal types, using outcomes known on the scan date. Past behaviour only, not a forecast.</p>`;
}

function render() {
  const list = rows(state.date);
  const b = breadth(list);
  const counts = Object.fromEntries(TIERS.map((t) => [t.id, list.filter((r) => r.tier === t.id).length]));
  $('#breadth').innerHTML = renderBreadth(b);
  const live = state.date === state.dates[0] && inProgress(state.date);
  $('#scan-summary').innerHTML = `${live ? '<span class="pill tone-warn">Session in progress: signals can change by the close</span> ' : ''}${state.date} · ${list.length} tickers · ${TIERS.map((t) => `${counts[t.id]} ${t.name.toLowerCase()}`).join(' · ')}`;
  $('#scan-body').innerHTML = renderTable(list) || '<tbody><tr><td colspan="12" class="dim">No rows match.</td></tr></tbody>';
  $('#record').innerHTML = renderRecord(list);
  const p = new URLSearchParams(location.search);
  p.set('d', state.date);
  history.replaceState(null, '', `${location.pathname}?${p}`);
}

function bind() {
  $('#scan-date').addEventListener('change', (e) => { state.date = e.target.value; render(); });
  $('#show-quiet').addEventListener('change', (e) => { state.showQuiet = e.target.checked; render(); });
  $('#scan-search').addEventListener('input', (e) => { state.query = e.target.value; render(); });
  $('#scan-body').addEventListener('click', (e) => {
    const tr = e.target.closest('tr.srow');
    if (tr) location.href = `chart.html?t=${encodeURIComponent(tr.dataset.symbol)}&tf=6M`;
  });
}

(async () => {
  mountShell('scan');
  mountFooter();
  bind();
  const status = $('#scan-status');
  const { preps, dates, failed } = await loadUniverse((done, total) => {
    status.innerHTML = `<div class="progress"><i style="width:${(done / total) * 100}%"></i></div><span class="dim">Loading ${done} / ${total} tickers…</span>`;
  });
  state.preps = preps;
  state.dates = dates;
  if (!dates.length) { status.innerHTML = '<p class="status">No data loaded. Check that you are signed in.</p>'; return; }
  status.innerHTML = failed.length ? `<p class="dim">Not loaded: ${failed.map(esc).join(', ')}</p>` : '';
  const want = new URLSearchParams(location.search).get('d');
  state.date = dates.includes(want) ? want : dates[0];
  $('#scan-date').innerHTML = dates.map((d, i) => `<option value="${d}"${d === state.date ? ' selected' : ''}>${i === 0 ? `Latest · ${d}` : d}</option>`).join('');
  $('#scan-controls').hidden = false;
  render();
  document.body.dataset.ready = '1';
})();

// Stock page: one ticker, six tabs. This file owns the ticker, the chart tab and
// the position sizer; company tabs are rendered by panels.js.
import { TIMEFRAMES, TIMEFRAME_ORDER, BARS_PER_YEAR, visibleStartIndex } from '../timeframes.js';
import { fetchSeries, fetchCompany, fetchPeers, fetchNews, cleanSymbol, SYMBOL_NOTES } from '../data.js';
import { overviewHtml, financialsHtml, eventsHtml } from './panels.js';
import { peersFor } from '../analysis/company.js';
import { mountTips } from '../ui/bars.js';
import { MODULES, INDICATORS, THEORIES, byId } from '../indicators/index.js';
import { supportResistance } from '../analysis/levels.js';
import { defaultSignals, divergenceSignals } from '../analysis/signals.js';
import { rsiValues } from '../indicators/rsi.js';
import { atrValues } from '../indicators/atr.js';
import { rebase, stats } from '../compare.js';
import { renderChart, formatTime } from '../chart.js';
import { initOptions, optionsSymbolChanged, setOptionsVisible } from '../options.js';
import { stanceSeries, currentStance } from '../analysis/stance.js';
import { indexEvidence, signalIndices } from '../analysis/scorecard.js';
import { moodSeries, MOODS } from '../analysis/mood.js';
import { strongBar } from '../analysis/stats.js';
import { positionSize, defaultStop } from '../analysis/sizing.js';
import { mountShell, mountFooter, store, esc } from '../ui/shell.js';

const $ = (sel) => document.querySelector(sel);
const SECTOR_ETFS = ['XLK', 'XLF', 'XLV', 'XLE', 'XLY', 'XLP', 'XLI', 'XLU', 'XLB', 'XLRE', 'XLC'];
const MAX_COMPARE = 5;
const EVIDENCE_H = 10; // bars ahead used for the evidence verdicts

// One-click views. "Custom" shows every toggle.
const PRESETS = [
  { id: 'simple', name: 'Simple', ind: ['sma', 'volume'], hint: 'Price, moving averages, volume' },
  { id: 'trend', name: 'Trend', ind: ['sma', 'volume', 'adx'], hint: 'Is there a trend, and how strong' },
  { id: 'momentum', name: 'Momentum', ind: ['sma', 'rsi', 'macd', 'stochastic'], hint: 'Is the move speeding up or tiring' },
  { id: 'volatility', name: 'Volatility', ind: ['bollinger', 'atr', 'squeeze'], hint: 'How wide the swings are' },
];
const presetOf = (ind) => PRESETS.find((p) => p.ind.length === ind.length && p.ind.every((x) => ind.includes(x)))?.id || 'custom';

// ── State (lives in the URL) ───────────────────────────────────────────────
const state = { t: 'AAPL', tf: '1Y', cmp: [], ind: [...PRESETS[0].ind], lv: true, tab: 'overview', sub: 'signals', custom: false, period: 'annual' };
const TABS = ['overview', 'chart', 'financials', 'events', 'options', 'size'];

function readUrl() {
  const p = new URLSearchParams(location.search);
  state.t = cleanSymbol(p.get('t')) || 'AAPL';
  state.tf = TIMEFRAMES[p.get('tf')] ? p.get('tf') : '1Y';
  state.cmp = (p.get('cmp') || '').split(',').map(cleanSymbol).filter((s) => s && s !== state.t).slice(0, MAX_COMPARE);
  state.ind = p.has('ind') ? p.get('ind').split(',').filter((id) => byId(id)) : [...PRESETS[0].ind];
  state.lv = p.get('lv') !== '0';
  state.tab = TABS.includes(p.get('tab')) ? p.get('tab') : 'overview';
  state.custom = presetOf(state.ind) === 'custom';
}

function writeUrl() {
  const p = new URLSearchParams();
  p.set('t', state.t);
  p.set('tab', state.tab);
  p.set('tf', state.tf);
  if (state.cmp.length) p.set('cmp', state.cmp.join(','));
  p.set('ind', state.ind.join(','));
  if (!state.lv) p.set('lv', '0');
  const url = `${location.pathname}?${p.toString().replace(/%2C/g, ',').replace(/%5E/g, '^')}`;
  if (url !== `${location.pathname}${location.search}`) history.pushState(null, '', url);
}

// ── Controls ───────────────────────────────────────────────────────────────
function buildControls() {
  $('#tf-bar').innerHTML = TIMEFRAME_ORDER.map((tf) => `<button type="button" data-tf="${tf}">${tf}</button>`).join('');
  $('#tf-bar').addEventListener('click', (e) => {
    const tf = e.target.closest('button')?.dataset.tf;
    if (tf && tf !== state.tf) { state.tf = tf; update(); }
  });

  $('#preset-bar').innerHTML = PRESETS.map((p) => `<button type="button" data-preset="${p.id}" title="${p.hint}">${p.name}</button>`).join('')
    + '<button type="button" data-preset="custom" title="Choose indicators yourself">Custom</button>';
  $('#preset-bar').addEventListener('click', (e) => {
    const id = e.target.closest('button')?.dataset.preset;
    if (!id) return;
    if (id === 'custom') { state.custom = true; syncControls(); return; }
    state.custom = false;
    state.ind = [...PRESETS.find((p) => p.id === id).ind];
    update();
  });

  const chip = (m) => `<label class="chip"><input type="checkbox" value="${m.id}"><span>${m.name}</span></label>`;
  $('#ind-bar').innerHTML = INDICATORS.map(chip).join('')
    + (THEORIES.length ? `<span class="sep">Your rules</span>${THEORIES.map(chip).join('')}` : '')
    + '<label class="chip"><input type="checkbox" id="lv-toggle"><span>Support / resistance</span></label>';
  $('#ind-bar').addEventListener('change', (e) => {
    if (e.target.id === 'lv-toggle') { state.lv = e.target.checked; update(); return; }
    const on = new Set(state.ind);
    if (e.target.checked) on.add(e.target.value); else on.delete(e.target.value);
    state.ind = MODULES.map((m) => m.id).filter((x) => on.has(x));
    update();
  });

  $('#ticker-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const sym = cleanSymbol($('#ticker').value);
    if (!sym) { showStatus('Ticker must be 1–15 characters: A–Z, 0–9, . - ^ ='); return; }
    state.t = sym;
    state.cmp = state.cmp.filter((s) => s !== sym);
    update();
  });

  $('#cmp-form').addEventListener('submit', (e) => {
    e.preventDefault();
    addCompare($('#cmp-input').value.split(/[\s,]+/));
    $('#cmp-input').value = '';
  });
  $('#cmp-quick').innerHTML = ['SPY', 'QQQ', '^GSPC'].map((s) => `<button type="button" data-add="${s}">+ ${s}</button>`).join('')
    + `<select id="sector" aria-label="Add sector ETF"><option value="">+ Sector ETF</option>${SECTOR_ETFS.map((s) => `<option>${s}</option>`).join('')}</select>`
    + '<button type="button" id="cmp-clear">Clear</button>';
  $('#cmp-quick').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'cmp-clear') { state.cmp = []; update(); } else if (b.dataset.add) addCompare([b.dataset.add]);
  });
  $('#sector').addEventListener('change', (e) => { if (e.target.value) addCompare([e.target.value]); e.target.value = ''; });
  $('#cmp-list').addEventListener('click', (e) => {
    const sym = e.target.closest('button')?.dataset.remove;
    if (sym) { state.cmp = state.cmp.filter((s) => s !== sym); update(); }
  });

  $('#stock-tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]')?.dataset.tab;
    if (tab && tab !== state.tab) { state.tab = tab; writeUrl(); showTab(); }
  });
  $('#chart-tabs').addEventListener('click', (e) => {
    const sub = e.target.closest('[data-tab]')?.dataset.tab;
    if (sub) { store.set('ta-chart-tab', sub); showSub(sub); }
  });
  $('#tab-overview').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-goto]')?.dataset.goto;
    if (tab) { state.tab = tab; writeUrl(); showTab(); scrollTo({ top: 0 }); }
  });
  $('#tab-financials').addEventListener('click', (e) => {
    const period = e.target.closest('[data-period]')?.dataset.period;
    if (period) { state.period = period; drawCompany(); }
  });
  $('#tab-size').addEventListener('input', () => drawSize(false));
  $('#tab-size').addEventListener('change', () => drawSize(false));

  window.addEventListener('ta-theme', () => { draw(); drawCompany(); });
  window.addEventListener('popstate', () => { readUrl(); showTab(); load(); });
}

function showTab() {
  const { tab } = state;
  document.querySelectorAll('#stock-tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  document.querySelectorAll('.stock-panel').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  setOptionsVisible(tab === 'options', state.t);
  if (tab === 'chart') draw(); // the chart needs a visible container to size itself
}

function showSub(sub) {
  state.sub = sub;
  document.querySelectorAll('#chart-tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === sub)));
  document.querySelectorAll('.tab-panel.sub').forEach((p) => { p.hidden = p.dataset.panel !== sub; });
}

// ── Company data (overview, financials, earnings & news) ───────────────────
let co = { symbol: null, company: null, peers: null, news: null, errors: {} };

async function loadCompany(symbol) {
  if (co.symbol === symbol) return drawCompany();
  const mine = { symbol, company: null, peers: null, news: null, errors: {} };
  co = mine;
  drawCompany();
  const step = async (key, promise) => {
    try { mine[key] = await promise; } catch (e) { mine.errors[key] = e.message; }
    if (co === mine) drawCompany();
  };
  await Promise.all([
    step('news', fetchNews(symbol)),
    step('company', fetchCompany(symbol)).then(() => {
      if (co === mine && mine.company?.type === 'EQUITY') return step('peers', fetchPeers(peersFor(symbol, mine.company.profile.sector)));
      mine.peers = [];
      return null;
    }),
  ]);
  if (co === mine) document.body.dataset.company = symbol;
}

function drawCompany() {
  const daily = model && model.symbol === co.symbol && model.dailyBars ? { bars: model.dailyBars, price: model.dailyBars.at(-1).close, stance: model.dailyStance, mood: model.mood } : null;
  const ctx = { ...co, daily };
  $('#tab-overview').innerHTML = overviewHtml(ctx);
  $('#tab-financials').innerHTML = financialsHtml(ctx, state.period);
  $('#tab-events').innerHTML = eventsHtml(ctx);
  drawName();
}

function drawName() {
  const name = co.symbol === state.t ? co.company?.name : null;
  const d = model?.symbol === state.t ? model.dailyBars : null;
  const last = d?.at(-1)?.close;
  const chg = d?.length > 1 ? (last / d.at(-2).close - 1) * 100 : null;
  $('#stock-name').innerHTML = `<b>${esc(name || state.t)}</b>${name ? ` <span class="dim">${esc(state.t)}</span>` : ''}${last ? ` <span class="px">${last.toFixed(2)}</span>` : ''}${chg === null ? '' : ` <span class="${chg >= 0 ? 'pos' : 'neg'}">${pctTxt(chg, 2)} on the day</span>`}${SYMBOL_NOTES[state.t] ? `<span class="note">${SYMBOL_NOTES[state.t]}</span>` : ''}`;
  document.title = `${state.t} · Chartroom`;
}

function addCompare(list) {
  const add = list.map(cleanSymbol).filter((s) => s && s !== state.t && !state.cmp.includes(s));
  if (!add.length) return;
  state.cmp = [...state.cmp, ...add].slice(0, MAX_COMPARE);
  update();
}

function syncControls() {
  $('#ticker').value = state.t;
  document.querySelectorAll('#tf-bar button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tf === state.tf)));
  const active = state.custom ? 'custom' : presetOf(state.ind);
  document.querySelectorAll('#preset-bar button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.preset === active)));
  $('#ind-bar').hidden = active !== 'custom';
  const intraday = TIMEFRAMES[state.tf].intraday;
  document.querySelectorAll('#ind-bar input[value]').forEach((i) => {
    i.checked = state.ind.includes(i.value);
    const na = byId(i.value).intradayOnly && !intraday;
    i.disabled = na;
    i.closest('.chip').title = na ? 'Intraday timeframes only (1D, 5D, 1M)' : '';
  });
  $('#lv-toggle').checked = state.lv;
  $('#cmp-list').innerHTML = state.cmp.map((s) => `<span class="tag">${esc(s)}<button type="button" data-remove="${esc(s)}" aria-label="Remove ${esc(s)}">×</button></span>`).join('');
  $('#cmp-count').textContent = state.cmp.length ? ` (${state.cmp.length})` : '';
}

function showStatus(msg) {
  const el = $('#status');
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ── Load + compute ─────────────────────────────────────────────────────────
let loadToken = 0;
let model = null;

function update() { writeUrl(); load(); }

async function load() {
  syncControls();
  const token = ++loadToken;
  document.body.classList.add('loading');
  showStatus('');
  loadCompany(state.t);
  const symbols = [state.t, ...state.cmp];
  const daily = TIMEFRAMES[state.tf].interval === '1d' ? null : fetchSeries(state.t, '1Y').catch(() => null);
  const results = await Promise.allSettled(symbols.map((s) => fetchSeries(s, state.tf)));
  if (token !== loadToken) return;
  document.body.classList.remove('loading');

  const errors = results.filter((r) => r.status === 'rejected').map((r) => r.reason.message);
  if (results[0].status === 'rejected') {
    model = null;
    showStatus(errors.join(' · '));
    for (const id of ['#chart', '#read', '#cmp-table', '#tab-signals', '#tab-stats', '#tab-size']) $(id).innerHTML = '';
    return;
  }
  if (errors.length) showStatus(errors.join(' · '));
  const dailyBars = daily ? (await daily)?.bars ?? null : results[0].value.bars;
  if (token !== loadToken) return;
  model = compute(results[0].value, results.slice(1).map((r, i) => (r.status === 'fulfilled' ? r.value : { symbol: state.cmp[i], bars: null })), dailyBars);
  draw();
  drawCompany();
  loadMtf(token);
  optionsSymbolChanged(state.t);
  if (new URLSearchParams(location.search).has('debug')) globalThis.__taModel = model; // test hook
  document.body.dataset.ready = `${state.t}|${state.tf}|${state.cmp.join(',')}`;
}

function trimResult(result, startTime) {
  const keep = (t) => t >= startTime;
  return {
    ...result,
    series: result.series.map((s) => ({ ...s, data: s.data.filter((d) => keep(d.time)) })),
    signals: (result.signals || []).filter((s) => keep(s.time)),
  };
}

function compute(primary, others, dailyBars) {
  const tf = state.tf;
  const t = TIMEFRAMES[tf];
  const all = primary.bars;
  const visible = all.slice(visibleStartIndex(all, tf));
  const startTime = visible[0].time;

  const active = state.ind.map(byId).filter((m) => m && !(m.intradayOnly && !t.intraday));
  const layers = active.map((module) => {
    const result = module.compute(all, structuredClone(module.params));
    return { module, result: trimResult(result, startTime), summary: result.summary };
  });

  const rsi = rsiValues(all.map((b) => b.close));
  const divergence = divergenceSignals(all, rsi).filter((s) => s.time >= startTime);
  const theorySignals = layers.filter((l) => THEORIES.includes(l.module)).flatMap((l) => l.result.signals);
  const seen = new Set();
  const signalsAll = defaultSignals(all);
  const allSignals = [...signalsAll.filter((s) => s.time >= startTime), ...theorySignals]
    .filter((s) => { const k = `${s.kind}|${s.time}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));

  const atr = atrValues(all, 14).at(-1);
  const levels = state.lv ? supportResistance(visible, { atr }) : null;

  let compare = null;
  if (others.length) {
    const list = [{ symbol: primary.symbol || state.t, bars: visible }];
    for (const o of others) if (o.bars) list.push({ symbol: o.symbol, bars: o.bars.slice(visibleStartIndex(o.bars, tf)) });
    const rb = rebase(list);
    const statRows = list.map((s) => {
      const from = rb.start === null ? 0 : Math.max(0, s.bars.findIndex((b) => String(b.time) === String(rb.start)));
      return { symbol: s.symbol, ...stats(s.bars.slice(from), BARS_PER_YEAR[t.interval]) };
    });
    compare = { ...rb, statRows };
  }

  // Mood comes from daily bars whatever the chart's timeframe.
  let mood = null;
  let moodBand = null;
  let moodStats = null;
  if (dailyBars?.length) {
    const ms = moodSeries(dailyBars);
    const last = ms.at(-1);
    if (last) {
      let since = ms.length - 1;
      while (since > 0 && ms[since - 1]?.mood === last.mood) since--;
      mood = { ...last, ...MOODS[last.mood], since: dailyBars[since].time };
    }
    if (t.interval === '1d') {
      const firstVisible = visibleStartIndex(dailyBars, tf);
      moodBand = [];
      for (let i = firstVisible; i < dailyBars.length; i++) if (ms[i]) moodBand.push({ time: dailyBars[i].time, mood: ms[i].mood, label: MOODS[ms[i].mood].label });
    }
    const groups = Object.keys(MOODS).map((id) => ({ id, indices: ms.flatMap((x, i) => (x?.mood === id ? [i] : [])) }));
    moodStats = groups.map((g) => ({ ...MOODS[g.id], ev: indexEvidence(dailyBars, g.indices, EVIDENCE_H, groups.length) }));
  }

  // Stats tab: how this ticker behaved after each signal and stance.
  const { score } = stanceSeries(all);
  const stance = currentStance(all);
  const kinds = [...signalIndices(all, signalsAll).entries()];
  const trials = kinds.length + 2;
  const card = kinds
    .map(([kind, k]) => ({ kind, label: k.label.replace(/\s*\(.*\)$/, '').replace(/ \d+(\.\d+)?× .*$/, ' spike'), tone: k.tone, count: k.indices.length, ev: indexEvidence(all, k.indices, EVIDENCE_H, trials) }))
    .sort((a, b) => Math.abs(b.ev.t ?? 0) - Math.abs(a.ev.t ?? 0));
  const stanceEv = {
    bull: indexEvidence(all, score.flatMap((v, i) => (v !== null && v >= 15 ? [i] : [])), EVIDENCE_H, trials),
    bear: indexEvidence(all, score.flatMap((v, i) => (v !== null && v <= -15 ? [i] : [])), EVIDENCE_H, trials),
  };

  const dailyAtr = dailyBars?.length ? atrValues(dailyBars, 14).at(-1) : null;
  return { symbol: state.t, dailyBars, dailyStance: dailyBars?.length ? currentStance(dailyBars) : null, primary, visible, all, layers, divergence, allSignals, levels, compare, intraday: t.intraday, stance, mood, moodBand, moodStats, card, stanceEv, trials, atr: dailyAtr, mtf: null };
}

// ── Stance across timeframes ───────────────────────────────────────────────
const MTF = [['5m', '1D'], ['15m', '5D'], ['1h', '1M'], ['Daily', '1Y'], ['Weekly', '5Y']];

async function loadMtf(token) {
  const sym = state.t;
  const res = await Promise.allSettled(MTF.map(([, tf]) => fetchSeries(sym, tf)));
  if (token !== loadToken || !model) return;
  model.mtf = MTF.map(([label], i) => ({ label, stance: res[i].status === 'fulfilled' ? currentStance(res[i].value.bars) : null }));
  if (state.tab === 'chart') drawRead();
}

// ── Draw ───────────────────────────────────────────────────────────────────
let chartHandle = null;
const pctTxt = (v, dp = 1) => (v === null || v === undefined ? '–' : `${v >= 0 ? '+' : ''}${v.toFixed(dp)}%`);

function draw() {
  if (!model) return;
  drawSize(true);
  if (state.tab !== 'chart') return;
  chartHandle?.destroy();
  const mode = model.compare && model.compare.series.length > 1 ? 'compare' : 'price';
  chartHandle = renderChart($('#chart'), {
    intraday: model.intraday,
    mode,
    bars: model.visible,
    compare: model.compare,
    layers: model.layers,
    levels: model.levels,
    priceSignals: mode === 'price' ? model.divergence : [],
    allSignals: model.allSignals,
    moodBand: mode === 'price' ? model.moodBand : null,
  }, $('#tooltip'));
  drawHeader();
  drawRead();
  drawSignals();
  drawStats();
  drawCompareTable(mode);
}

function drawHeader() {
  const v = model.visible;
  const last = v.at(-1);
  const chg = (last.close / v[0].close - 1) * 100;
  const cur = model.primary.currency ? ` ${model.primary.currency}` : '';
  $('#quote').innerHTML = `<b>${esc(model.primary.symbol || state.t)}</b> <span>${last.close.toFixed(2)}${cur}</span>`
    + ` <span class="${chg >= 0 ? 'pos' : 'neg'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% (${state.tf})</span>`
    + ` <span class="dim">as of ${formatTime(last.time)}</span>`
    + (SYMBOL_NOTES[state.t] ? `<span class="note">${SYMBOL_NOTES[state.t]}</span>` : '');
}

/** The read: a few plain sentences, then the details folded away. */
function drawRead() {
  const st = model.stance;
  const m = model.mood;
  const last = model.visible.at(-1).close;
  const lv = model.levels;
  const near = (list) => list?.slice().sort((a, b) => Math.abs(a.price - last) - Math.abs(b.price - last))[0];
  const res = near(lv?.above);
  const sup = near(lv?.below);
  const latest = model.allSignals[0];
  const parts = [];
  parts.push(`<div class="read-row"><span class="k">Mood</span>${m ? `<span class="pill tone-${m.tone}">${m.label}</span> <span class="dim">since ${formatTime(m.since)}</span><p>${esc(m.reason)}. ${esc(m.play)}</p>` : '<span class="dim">Not enough daily history</span>'}</div>`);
  if (st) {
    parts.push(`<div class="read-row"><span class="k">Stance</span><b class="tone-text-${st.tone}">${st.label}</b> <span class="dim">${st.score >= 0 ? '+' : ''}${Math.round(st.score)} · ${st.positive} of ${st.votes.length} indicators positive</span></div>`);
  } else {
    parts.push('<div class="read-row"><span class="k">Stance</span><span class="dim">Not enough history on this timeframe</span></div>');
  }
  parts.push(`<div class="read-row"><span class="k">Key levels</span>${res || sup
    ? `${res ? `Resistance <b>${res.price.toFixed(2)}</b> (${(((res.price / last) - 1) * 100).toFixed(1)}% above)` : ''}${res && sup ? ' · ' : ''}${sup ? `Support <b>${sup.price.toFixed(2)}</b> (${(((sup.price / last) - 1) * 100).toFixed(1)}%)` : ''}`
    : '<span class="dim">none detected</span>'}</div>`);
  parts.push(`<div class="read-row"><span class="k">Latest signal</span>${latest ? `${esc(latest.label)} <span class="dim">${formatTime(latest.time)}</span>` : '<span class="dim">none in view</span>'}</div>`);
  const mtf = model.mtf
    ? `<div class="mtf">${model.mtf.map((x) => `<span class="mtf-cell tone-${x.stance?.tone || 'none'}"><small>${x.label}</small>${x.stance ? x.stance.label : 'n/a'}</span>`).join('')}</div>`
    : '<div class="mtf dim">Loading other timeframes…</div>';
  const votes = st ? `<details><summary>Why this stance</summary><table class="mini"><thead><tr><th>Indicator</th><th>Reading</th><th>Vote</th></tr></thead><tbody>${
    st.votes.map((v) => `<tr><td>${esc(v.name)}</td><td>${esc(v.reading)}</td><td class="vote v${v.vote}">${v.vote > 0 ? '+1' : v.vote < 0 ? '−1' : '0'}</td></tr>`).join('')
  }</tbody></table><p class="dim">Trend ${(st.weights.trend * 100).toFixed(0)}%, momentum ${(st.weights.momentum * 100).toFixed(0)}%, volume ${(st.weights.volume * 100).toFixed(0)}% of the score.</p></details>` : '';
  const ind = model.layers.length ? `<details><summary>Indicator readings</summary><ul>${model.layers.map((l) => `<li><span class="k">${esc(l.module.name)}</span>${esc(l.summary.text)}</li>`).join('')}</ul></details>` : '';
  $('#read').innerHTML = `<h2>The read</h2>${parts.join('')}<div class="read-row"><span class="k">Same stance on other timeframes?</span>${mtf}</div>${votes}${ind}`;
}

const MINOR = /^close-(above|below)-sma20$|^volume-spike$|^rsi-exit-/;

function drawSignals() {
  const showMinor = store.get('ta-minor') === '1';
  const all = model.allSignals;
  const list = showMinor ? all : all.filter((s) => !MINOR.test(s.kind));
  const hidden = all.length - list.length;
  const limit = 30;
  const items = (xs) => xs.map((s) => `<li class="tone-${s.tone}"><span class="k">${formatTime(s.time)}</span>${esc(s.label)}</li>`).join('');
  $('#tab-signals').innerHTML = `
    <p class="dim">${list.length} signals in this ${state.tf} window, newest first. They describe what happened, not what to do.
      <label class="inline"><input type="checkbox" id="sig-minor"${showMinor ? ' checked' : ''}> Include minor signals${hidden ? ` (${hidden} hidden: 20-day average crosses, volume spikes, RSI leaving a zone)` : ''}</label></p>
    ${list.length ? `<ul class="signals">${items(list.slice(0, limit))}</ul>${list.length > limit ? `<details><summary>${list.length - limit} older signals</summary><ul class="signals">${items(list.slice(limit))}</ul></details>` : ''}` : '<p class="dim">No signals in this window.</p>'}`;
  $('#sig-minor').addEventListener('change', (e) => { store.set('ta-minor', e.target.checked ? '1' : '0'); drawSignals(); });
}

const evCell = (ev) => `<span class="ev ev-${ev.level}" title="t = ${ev.t === null ? '–' : ev.t.toFixed(2)} on ${ev.nIndependent} non-overlapping cases">${ev.label}</span>`;

function drawStats() {
  const H = EVIDENCE_H;
  const unit = { '5m': '5-minute', '15m': '15-minute', '60m': 'hourly', '1d': 'daily', '1wk': 'weekly' }[TIMEFRAMES[state.tf].interval];
  const bar = strongBar(model.trials).toFixed(1);
  const row = (name, ev, extra = '') => `<tr><td>${name}${extra}</td><td>${ev.n}</td><td>${pctTxt(ev.avg)}</td><td>${ev.pctUp === null ? '–' : `${ev.pctUp.toFixed(0)}%`}</td><td>${pctTxt(ev.edge)}</td><td>${evCell(ev)}</td></tr>`;
  const head = `<thead><tr><th></th><th>Cases</th><th>Avg next ${H} bars</th><th>Up</th><th>vs ordinary bar</th><th>Real or noise?</th></tr></thead>`;
  const base = model.card[0]?.ev.baseAvg ?? model.stanceEv.bull.baseAvg;
  const moodTable = model.moodStats
    ? `<h3>How ${esc(state.t)} moved in each mood <small class="dim">(daily bars)</small></h3><table class="mini stats">${head.replace(`Avg next ${H} bars`, `Avg next ${H} days`)}<tbody>${
      model.moodStats.map((m) => row(`<span class="pill tone-${m.tone}">${m.label}</span>`, m.ev)).join('')}</tbody></table>`
    : '';
  $('#tab-stats').innerHTML = `
    <p class="dim">Every number below is about the past, measured on ${model.all.length} ${unit} bars of ${esc(state.t)}. "Real or noise?" tests whether the difference from an ordinary bar is bigger than luck: it counts only non-overlapping cases and needs a t-stat of at least ${bar} to say "strong", because ${model.trials} things are compared at once. An ordinary bar returned ${pctTxt(base, 2)} over the next ${H} bars.</p>
    <h3>After the stance</h3><table class="mini stats">${head}<tbody>${row('Bullish or stronger', model.stanceEv.bull)}${row('Bearish or weaker', model.stanceEv.bear)}</tbody></table>
    <h3>After each signal</h3><table class="mini stats">${head}<tbody>${model.card.map((c) => row(esc(c.label), c.ev)).join('') || '<tr><td colspan="6" class="dim">No signals in this history.</td></tr>'}</tbody></table>
    ${moodTable}`;
}

function drawSize(fresh = false) {
  const el = $('#tab-size');
  const last = model.visible.at(-1).close;
  if (fresh || !el.querySelector('#sz-entry')) {
    const side = store.get('ta-size-side') || 'long';
    const atr = model.atr || 0;
    el.innerHTML = `
      <p class="dim">How many shares so that, if the stop is hit, you lose a fixed small share of the account. Inputs are remembered in this browser.</p>
      <div class="form-grid">
        <label>Account size <input id="sz-account" type="number" min="0" step="100" value="${store.get('ta-account') || 10000}"></label>
        <label>Risk per trade (%) <input id="sz-risk" type="number" min="0.05" step="0.05" value="${store.get('ta-risk') || 0.5}"></label>
        <label>Side <select id="sz-side"><option value="long"${side === 'long' ? ' selected' : ''}>Long (buy)</option><option value="short"${side === 'short' ? ' selected' : ''}>Short (sell)</option></select></label>
        <label>Entry <input id="sz-entry" type="number" step="0.01" value="${last.toFixed(2)}"></label>
        <label>Stop <input id="sz-stop" type="number" step="0.01" value="${atr ? defaultStop(last, atr, side).toFixed(2) : ''}"></label>
      </div>
      <div id="sz-out"></div>`;
  }
  const v = (id) => Number(el.querySelector(id).value);
  const side = el.querySelector('#sz-side').value;
  store.set('ta-account', String(v('#sz-account')));
  store.set('ta-risk', String(v('#sz-risk')));
  store.set('ta-size-side', side);
  const r = positionSize({ account: v('#sz-account'), riskPct: v('#sz-risk'), entry: v('#sz-entry'), stop: v('#sz-stop'), side, atr: model.atr });
  const out = el.querySelector('#sz-out');
  if (!r.ok) { out.innerHTML = `<p class="status">${esc(r.error)}</p>`; return; }
  const q = new URLSearchParams({ new: '1', t: state.t, side, entry: v('#sz-entry'), stop: v('#sz-stop'), qty: r.shares });
  out.innerHTML = `
    <div class="ocards">
      <div class="ocard"><small>Shares</small><b>${r.shares.toLocaleString('en-US')}</b><span>position ${r.value.toLocaleString('en-US', { maximumFractionDigits: 0 })} (${r.pctOfAccount.toFixed(1)}% of account)</span></div>
      <div class="ocard"><small>Loss if stopped</small><b>${r.riskAmount.toLocaleString('en-US', { maximumFractionDigits: 0 })}</b><span>budget ${r.riskBudget.toLocaleString('en-US', { maximumFractionDigits: 0 })}</span></div>
      <div class="ocard"><small>Stop distance</small><b>${r.stopPct.toFixed(2)}%</b><span>${r.stopAtr === null ? '' : `${r.stopAtr.toFixed(1)}× ATR (typical daily range)`}</span></div>
    </div>
    ${r.warnings.length ? `<ul class="warn-list">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="dim">No warnings.</p>'}
    <p><a class="button" href="journal.html?${q}">Log as a paper trade →</a></p>`;
}

function drawCompareTable(mode) {
  const el = $('#cmp-table');
  if (mode !== 'compare') { el.innerHTML = ''; return; }
  const pct = (v) => (v === null ? 'n/a' : `${v >= 0 && v !== 0 ? '+' : ''}${v.toFixed(2)}%`);
  el.innerHTML = `<table><thead><tr><th>Ticker</th><th>Total return</th><th>Max drawdown</th><th>Ann. volatility</th></tr></thead><tbody>${
    model.compare.statRows.map((r, i) => `<tr><td><i class="swatch s${i}"></i>${esc(r.symbol)}</td><td>${pct(r.totalReturn)}</td><td>${pct(r.maxDrawdown)}</td><td>${r.volatility === null ? 'n/a' : `${r.volatility.toFixed(1)}%`}</td></tr>`).join('')
  }</tbody></table><p class="dim">Rebased to 0% at ${model.compare.start === null ? 'n/a' : formatTime(model.compare.start)}. Volatility = stdev of per-bar returns × √(bars per year).</p>`;
}

// ── Boot ───────────────────────────────────────────────────────────────────
mountShell('stock');
mountFooter();
mountTips();
buildControls();
initOptions();
readUrl();
showTab();
showSub(store.get('ta-chart-tab') === 'stats' ? 'stats' : 'signals');
load();

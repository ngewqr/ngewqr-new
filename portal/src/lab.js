// Lab: walk-forward exam of a strategy over a basket, with the four gates.
import { fetchDaily, cleanSymbol } from './data.js';
import { STRATEGIES, GRID, walkForward, gates, byStrategyId } from './analysis/backtest.js';
import { stamp } from './ui/time.js';
import { UNIVERSE } from './scan/universe.js';
import { MOODS } from './analysis/mood.js';
import { strongBar } from './analysis/stats.js';
import { loadTrials, logTrial } from './journal/api.js';
import { mountShell, mountFooter, store, esc } from './ui/shell.js';

const $ = (s) => document.querySelector(s);
const BASKETS = {
  index: { name: 'Index ETFs (SPY, QQQ, IWM, DIA)', symbols: ['SPY', 'QQQ', 'IWM', 'DIA'] },
  mega: { name: 'Mega caps (AAPL, MSFT, NVDA, AMZN, GOOGL, META)', symbols: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META'] },
  sectors: { name: 'Sector ETFs (9)', symbols: ['XLK', 'XLF', 'XLV', 'XLE', 'XLY', 'XLP', 'XLI', 'XLU', 'XLB'] },
  universe: { name: `Scanner tickers (${UNIVERSE.length}, used by the daily run)`, symbols: UNIVERSE.map((u) => u.symbol) },
  custom: { name: 'Your own tickers…', symbols: [] },
};
const pct = (v, dp = 1) => (v === null || v === undefined ? '–' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(dp)}%`);

let trials = [];
let trialsOk = true;
let chart = null;
let lastExam = null;

/** Versions tried so far: each logged run tried every setting in the grid. */
const versionsTried = () => trials.length * GRID.length;

function setup() {
  $('#lab-strategy').innerHTML = STRATEGIES.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  $('#lab-basket').innerHTML = Object.entries(BASKETS).map(([id, b]) => `<option value="${id}">${esc(b.name)}</option>`).join('');
  $('#lab-strategy').value = store.get('ta-lab-strategy') || STRATEGIES[0].id;
  $('#lab-basket').value = store.get('ta-lab-basket') || 'index';
  $('#lab-custom').value = store.get('ta-lab-custom') || '';
  const onStrategy = () => {
    const s = byStrategyId($('#lab-strategy').value);
    $('#lab-sentence').innerHTML = `<b>Rule:</b> ${esc(s.sentence)} <b>Why it might work:</b> ${esc(s.why)}`;
    $('#lab-moods').innerHTML = Object.values(MOODS).map((m) => `<label class="chip"><input type="checkbox" value="${m.id}"${s.moods.includes(m.id) ? ' checked' : ''}><span>${m.label}</span></label>`).join('');
    store.set('ta-lab-strategy', s.id);
  };
  const onBasket = () => {
    $('#lab-custom-wrap').hidden = $('#lab-basket').value !== 'custom';
    store.set('ta-lab-basket', $('#lab-basket').value);
  };
  $('#lab-strategy').addEventListener('change', onStrategy);
  $('#lab-basket').addEventListener('change', onBasket);
  $('#lab-custom').addEventListener('change', () => store.set('ta-lab-custom', $('#lab-custom').value));
  $('#lab-run').addEventListener('click', run);
  window.addEventListener('ta-theme', () => { if (lastExam) drawEquity(lastExam); if (trialsOk) renderTrials(); });
  onStrategy();
  onBasket();
}

async function refreshTrials() {
  try {
    trials = await loadTrials();
    trialsOk = true;
  } catch (e) {
    trialsOk = false;
    $('#lab-trials').innerHTML = `<p class="status">${esc(e.message)}. Runs still work, but can't be logged, and the luck bar can't count earlier tries.</p>`;
  }
  $('#lab-versions').textContent = `${versionsTried()} versions tried so far · next run needs t ≥ ${strongBar(versionsTried() + GRID.length).toFixed(2)}`;
  if (trialsOk) renderTrials();
}

function renderTrials() {
  if (!trials.length) { $('#lab-trials').innerHTML = '<p class="dim">No tests yet.</p>'; return; }
  const passed = trials.filter((t) => t.passed);
  $('#lab-trials').innerHTML = `
    <p>${trials.length} tests · <b>${passed.length} passed all four gates</b>${passed.length ? `: ${passed.map((t) => esc(`${byStrategyId(t.strategy)?.name || t.strategy} on ${t.basket}`)).join(', ')}` : ''}.</p>
    <div class="scan-table-wrap"><table class="mini trials"><thead><tr><th>When</th><th>Strategy</th><th>Tickers</th><th>Unseen trades</th><th>t / bar</th><th>Return vs hold</th><th>Gates</th><th>Verdict</th></tr></thead><tbody>${
    trials.map((t) => {
      const r = t.result || {};
      return `<tr><td>${stamp(Date.parse(t.created_at) / 1000)}</td><td>${esc(byStrategyId(t.strategy)?.name || t.strategy)}</td><td>${esc(t.basket)}</td><td>${r.trades ?? '–'}</td><td>${r.t === null || r.t === undefined ? '–' : r.t.toFixed(2)} / ${r.bar?.toFixed(2) ?? '–'}</td><td>${pct(r.total, 0)} vs ${pct(r.bhTotal, 0)}</td><td>${esc((r.gates || []).map((g) => (g ? '✓' : '✗')).join(''))}</td><td>${t.passed ? '<span class="ev ev-strong">Passed</span>' : '<span class="ev">Failed</span>'}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

async function run() {
  const strategy = byStrategyId($('#lab-strategy').value);
  const basketId = $('#lab-basket').value;
  const symbols = basketId === 'custom'
    ? [...new Set($('#lab-custom').value.split(/[\s,]+/).map(cleanSymbol).filter(Boolean))].slice(0, 12)
    : BASKETS[basketId].symbols;
  if (!symbols.length) { $('#lab-status').innerHTML = '<p class="status">Enter at least one ticker.</p>'; return; }
  const moods = [...document.querySelectorAll('#lab-moods input:checked')].map((i) => i.value);
  if (!moods.length) { $('#lab-status').innerHTML = '<p class="status">Pick at least one mood.</p>'; return; }
  const costBps = Math.max(0, Number($('#lab-cost').value) || 0);
  $('#lab-run').disabled = true;
  let done = 0;
  const tick = () => { $('#lab-status').innerHTML = `<div class="progress"><i style="width:${(done / symbols.length) * 100}%"></i></div><span class="dim">Loading 10 years for ${done} / ${symbols.length} tickers…</span>`; };
  tick();
  try {
    const loaded = [];
    const queue = [...symbols];
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (queue.length) {
        const s = queue.shift();
        const d = await fetchDaily(s);
        loaded.push({ symbol: s, bars: d.bars });
        done++;
        tick();
      }
    }));
    // The test only uses dates every ticker has, so in the big list a recent
    // listing would cut everyone's history short: leave those out.
    const longest = Math.max(...loaded.map((d) => d.bars.length));
    const data = loaded.filter((d) => basketId !== 'universe' || d.bars.length >= longest * 0.95).sort((a, b) => symbols.indexOf(a.symbol) - symbols.indexOf(b.symbol));
    $('#lab-status').innerHTML = '<span class="dim">Running the exam…</span>';
    await new Promise((r) => setTimeout(r, 20));
    const exam = walkForward(data, strategy, { costBps, moods });
    if (!exam.windows.length) throw new Error('Not enough shared history for a walk-forward test (needs about 3½ years).');
    const versions = versionsTried() + GRID.length;
    const g = gates(exam, { versions, costBps });
    lastExam = { exam, g, strategy, symbols: exam.symbols, moods, costBps };
    renderResult(lastExam);
    $('#lab-status').innerHTML = '';
    const basketLabel = basketId === 'custom' ? symbols.join(', ') : BASKETS[basketId].name.replace(/ \(.*\)$/, '');
    if (trialsOk) {
      try {
        await logTrial({
          strategy: strategy.id,
          basket: basketLabel,
          params: { symbols: exam.symbols, moods, costBps, grid: GRID },
          result: { trades: g.summary.trades, t: g.summary.t, bar: g.summary.bar, total: g.summary.total, bhTotal: g.summary.bhTotal, dd: g.summary.dd, bhDd: g.summary.bhDd, gates: g.gates.map((x) => x.pass), windows: exam.windows.length, setting: exam.windows.at(-1).setting },
          passed: g.passed,
        });
      } catch (e) {
        $('#lab-status').innerHTML = `<p class="status">Result shown, but not logged: ${esc(e.message)}</p>`;
      }
      await refreshTrials();
    }
  } catch (e) {
    $('#lab-status').innerHTML = `<p class="status">${esc(e.message)}</p>`;
  } finally {
    $('#lab-run').disabled = false;
  }
}

function renderResult({ exam, g, strategy, symbols, moods, costBps }) {
  const S = g.summary;
  const failed = g.gates.filter((x) => !x.pass).map((x) => x.name.toLowerCase());
  $('#lab-result').innerHTML = `
    <div class="card verdict ${g.passed ? 'pass' : 'fail'}">
      <h2>Result</h2>
      <p class="lead">${g.passed ? '<b>Passed all four gates.</b> Worth watching, not yet proven: paper-trade it next.' : `<b>Failed</b> ${failed.length} of 4 gates (${esc(failed.join('; '))}). Retired and logged; tweaking it until it passes would just fit the past.`}</p>
      <p class="dim">${esc(strategy.name)} on ${symbols.length > 20 ? `${symbols.length} tickers` : esc(symbols.join(', '))} · moods: ${esc(moods.map((m) => MOODS[m].label).join(', '))} · costs ${costBps} bps per side · ${exam.windows.length} unseen 6-month windows, ${exam.dates[0]} to ${exam.dates.at(-1)}.</p>
      <div class="gates">${g.gates.map((x) => `<div class="gate ${x.pass ? 'pass' : 'fail'}"><b>${x.pass ? '✓' : '✗'} ${esc(x.name)}</b><span>${esc(x.detail)}</span></div>`).join('')}</div>
      <div class="ocards">
        <div class="ocard"><small>Unseen trades</small><b>${S.trades}</b><span>${S.winRate === null ? '' : `${(S.winRate * 100).toFixed(0)}% winners`}</span></div>
        <div class="ocard"><small>Average trade</small><b>${pct(S.avgTrade, 2)}</b><span>after costs</span></div>
        <div class="ocard"><small>Time in the market</small><b>${(S.exposure * 100).toFixed(0)}%</b><span>holding is 100%</span></div>
        <div class="ocard"><small>Total, unseen stretches</small><b>${pct(S.total, 0)}</b><span>hold: ${pct(S.bhTotal, 0)}</span></div>
        <div class="ocard"><small>Worst drop</small><b>${pct(S.dd, 0)}</b><span>hold: ${pct(S.bhDd, 0)}</span></div>
      </div>
      <h3>Growth of 1 on the unseen stretches</h3>
      <div id="lab-equity" class="lab-equity"></div>
      <p class="dim legend"><span class="swatch s0"></span>Strategy <span class="swatch s1"></span>Buy and hold, same tickers</p>
      <details><summary>Every test window (${exam.windows.length})</summary>
        <div class="scan-table-wrap"><table class="mini"><thead><tr><th>Tuned on</th><th>Tested on (unseen)</th><th>Setting chosen</th><th>Trades</th><th>Strategy</th><th>Hold</th><th>Worst drop</th><th>Hold's worst</th></tr></thead><tbody>${
    exam.windows.map((w) => `<tr><td>${w.tuneFrom} →</td><td>${w.testFrom} to ${w.testTo}</td><td>${w.setting.hold} days, stop ${w.setting.stopAtr}× ATR</td><td>${w.trades}</td><td class="${w.ret >= 0 ? 'pos' : 'neg'}">${pct(w.ret)}</td><td>${pct(w.bh)}</td><td>${pct(w.dd)}</td><td>${pct(w.bhDd)}</td></tr>`).join('')}
        </tbody></table></div></details>
    </div>`;
  drawEquity(lastExam);
}

function drawEquity({ exam }) {
  const host = $('#lab-equity');
  if (!host) return;
  chart?.remove();
  const { createChart, LineSeries } = globalThis.LightweightCharts;
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(`--${n}`).trim();
  chart = createChart(host, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: v('muted-text'), fontFamily: getComputedStyle(document.body).fontFamily },
    grid: { vertLines: { color: v('grid') }, horzLines: { color: v('grid') } },
    rightPriceScale: { borderColor: v('border') },
    timeScale: { borderColor: v('border') },
  });
  const curve = (rs) => { let e = 1; return rs.map((r, i) => { e *= 1 + r; return { time: exam.dates[i], value: e }; }); };
  chart.addSeries(LineSeries, { color: v('c1'), lineWidth: 2, priceLineVisible: false }).setData(curve(exam.daily));
  chart.addSeries(LineSeries, { color: v('c2'), lineWidth: 1.5, priceLineVisible: false }).setData(curve(exam.bhDaily));
  chart.timeScale().fitContent();
}

mountShell('lab');
mountFooter();
setup();
refreshTrials().then(() => { document.body.dataset.ready = '1'; });

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tstat, thin, invNorm, strongBar, evidence, edgeTest } from '../src/analysis/stats.js';
import { moodSeries, currentMood, realizedVol } from '../src/analysis/mood.js';

const DAILY = JSON.parse(readFileSync(new URL('./fixtures/synthetic-daily.json', import.meta.url), 'utf8'));
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);

test('t-stat', () => {
  const xs = [1, 2, 3, 4, 5];
  near(tstat(xs), 3 / Math.sqrt(2.5 / 5));
  assert.equal(tstat([1, 2]), null);
  assert.equal(tstat([0, 0, 0]), 0);
});

test('thin keeps non-overlapping indices', () => {
  assert.deepEqual(thin([0, 1, 2, 5, 6, 10, 11, 20], 5), [0, 5, 10, 20]);
});

test('inverse normal and the strong-evidence bar', () => {
  near(invNorm(0.975), 1.959964, 1e-5);
  near(invNorm(0.5), 0, 1e-9);
  near(invNorm(0.001), -3.090232, 1e-5);
  assert.equal(strongBar(1), 3);
  assert.ok(strongBar(1000) > 3.9 && strongBar(1000) < 4.1); // Bonferroni z(1 - 0.025/1000) ≈ 4.06
  assert.equal(evidence(3.5).level, 'strong');
  assert.equal(evidence(3.5, 1000).level, 'weak');
  assert.equal(evidence(-2.4).level, 'weak');
  assert.equal(evidence(1.1).level, 'noise');
  assert.equal(evidence(null).level, 'none');
});

test('edge test thins overlapping outcomes before testing', () => {
  const rets = [0, 1, 2, 3, 10, 11, 20].map((i) => ({ i, r: 0.02 + i * 0.0001 }));
  const e = edgeTest(rets, 0.01, 10);
  assert.equal(e.n, 3); // indices 0, 10, 20
  near(e.edge, ((0.02 - 0.01) + (0.021 - 0.01) + (0.022 - 0.01)) / 3);
});

test('realized volatility matches a direct calculation', () => {
  const closes = DAILY.map((b) => b.close);
  const v = realizedVol(closes, 20);
  const r = [];
  for (let j = 81; j <= 100; j++) r.push(Math.log(closes[j] / closes[j - 1]));
  const m = r.reduce((a, b) => a + b) / 20;
  near(v[100], Math.sqrt((r.reduce((a, x) => a + (x - m) ** 2, 0) / 19) * 252), 1e-12);
  assert.equal(v[19], null);
});

const bar = (i, c, range = 0.01) => ({ time: i, open: c, high: c * (1 + range), low: c * (1 - range), close: c, volume: 1 });

test('mood: steady uptrend is Calm, then a crash is Free fall', () => {
  const bars = [];
  let c = 100;
  for (let i = 0; i < 300; i++) { c *= 1 + 0.002 + (i % 2 ? 0.004 : -0.004); bars.push(bar(i, c)); }
  for (let i = 300; i < 312; i++) { c *= 0.96; bars.push(bar(i, c, 0.03)); }
  const s = moodSeries(bars);
  assert.equal(s[299].mood, 'calm');
  assert.equal(s.at(-1).mood, 'freefall');
  const firstFF = s.findIndex((x) => x?.mood === 'freefall');
  assert.equal(s[firstFF - 1].raw, 'freefall', 'switch needs two agreeing readings');
  assert.equal(currentMood(bars).label, 'Free fall');
});

test('mood: flat choppy market is Ranging', () => {
  const bars = [];
  for (let i = 0; i < 300; i++) bars.push(bar(i, 100 * (1 + 0.01 * Math.sin(i * 1.7))));
  assert.equal(moodSeries(bars).at(-1).mood, 'ranging');
});

test('mood: a small dip in a very quiet stock is not Free fall', () => {
  const bars = [];
  let c = 100;
  for (let i = 0; i < 300; i++) { c *= 1 + (i % 2 ? 0.001 : -0.001); bars.push(bar(i, c, 0.002)); }
  for (let i = 300; i < 312; i++) { c *= 0.998; bars.push(bar(i, c, 0.002)); } // about -2.4%: many sigmas, but small
  assert.notEqual(moodSeries(bars).at(-1).raw, 'freefall');
});

test('mood: no look-ahead and confirmation rule', () => {
  const full = moodSeries(DAILY);
  const cut = moodSeries(DAILY.slice(0, 450));
  for (let i = 0; i < 450; i++) assert.deepEqual(cut[i], full[i], `bar ${i}`);
  for (let i = 1; i < full.length; i++) {
    if (full[i] && full[i - 1] && full[i].mood !== full[i - 1].mood) {
      assert.equal(full[i].raw, full[i - 1].raw, `switch at ${i} not confirmed`);
    }
  }
});

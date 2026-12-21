import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { simulate, walkForward, gates, context, STRATEGIES, GRID } from '../src/analysis/backtest.js';
import { strongBar } from '../src/analysis/stats.js';

const DAILY = JSON.parse(readFileSync(new URL('./fixtures/synthetic-daily.json', import.meta.url), 'utf8'));
const near = (a, b, tol = 1e-12, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);

// Hand-made context: flat-ish prices, ATR fixed at 1, entry forced at bar 2.
function ctx(rows) {
  return {
    open: rows.map((r) => r[0]), high: rows.map((r) => r[1]), low: rows.map((r) => r[2]), close: rows.map((r) => r[3]),
    atr: rows.map(() => 1), mood: rows.map(() => 'calm'),
  };
}
const at = (k) => ({ entry: (c, i) => i === k });

test('enters at the next open, exits at the close after `hold` days, pays costs both ways', () => {
  const c = ctx([[10, 10, 10, 10], [10, 10, 10, 10], [10, 10, 10, 10], [11, 12, 10.5, 11.5], [11.5, 12.5, 11, 12], [12, 13, 11.5, 12.5]]);
  const { trades, daily } = simulate(c, at(2), { hold: 2, stopAtr: 2 }, { costBps: 10 });
  assert.equal(trades.length, 1);
  const t = trades[0];
  assert.deepEqual([t.entryI, t.exitI, t.entry, t.exit, t.reason], [3, 4, 11, 12, 'time']);
  near(t.ret, (12 / 11) * 0.999 ** 2 - 1);
  near((1 + daily[3]) * (1 + daily[4]) - 1, t.ret, 1e-12, 'daily returns compound to the trade return');
  assert.equal(daily[2], 0);
});

test('stop: exits at the stop, or at the open on a gap through it', () => {
  const c = ctx([[10, 10, 10, 10], [10, 10, 10, 10], [10, 10, 10, 10], [11, 11, 10.5, 10.8], [10.6, 10.7, 8.5, 9], [9, 9, 9, 9]]);
  const s = simulate(c, at(2), { hold: 3, stopAtr: 1 }, { costBps: 0 }); // stop = 11 - 1 = 10
  assert.deepEqual([s.trades[0].exitI, s.trades[0].exit, s.trades[0].reason], [4, 10, 'stop']);
  const g = ctx([[10, 10, 10, 10], [10, 10, 10, 10], [10, 10, 10, 10], [11, 11, 10.5, 10.8], [9.5, 9.6, 9, 9.2], [9, 9, 9, 9]]);
  assert.equal(simulate(g, at(2), { hold: 3, stopAtr: 1 }, { costBps: 0 }).trades[0].exit, 9.5);
});

test('mood filter blocks entries in other moods', () => {
  const c = ctx([[10, 10, 10, 10], [10, 10, 10, 10], [10, 10, 10, 10], [11, 12, 10.5, 11.5], [11.5, 12.5, 11, 12]]);
  c.mood = c.mood.map(() => 'nervous');
  assert.equal(simulate(c, at(2), { hold: 1, stopAtr: 2 }, { moods: ['calm'] }).trades.length, 0);
});

test('library strategies: no look-ahead (decisions match a truncated history)', () => {
  const full = context(DAILY);
  const cut = context(DAILY.slice(0, 400));
  for (const s of STRATEGIES) {
    for (let i = 0; i < 400; i++) assert.equal(s.entry(cut, i), s.entry(full, i), `${s.id} at ${i}`);
  }
});

test('walk-forward: only unseen stretches count, settings come from the grid', () => {
  const shifted = DAILY.map((b) => ({ ...b, open: b.open * 1.1, high: b.high * 1.1, low: b.low * 1.1, close: b.close * 1.1 }));
  const exam = walkForward([{ symbol: 'A', bars: DAILY }, { symbol: 'B', bars: shifted }], STRATEGIES[1], { tuneDays: 100, testDays: 50, warmup: 200 });
  assert.equal(exam.windows.length, Math.ceil((600 - 300) / 50));
  assert.equal(exam.windows[0].testFrom, DAILY[300].time);
  assert.equal(exam.daily.length, 300);
  exam.windows.forEach((w) => assert.ok(GRID.some((g) => g.hold === w.setting.hold && g.stopAtr === w.setting.stopAtr)));
  exam.trades.forEach((t) => assert.ok(t.signalI >= 300));
  const g = gates(exam, { versions: 18 });
  assert.equal(g.gates.length, 4);
  near(g.summary.bar, strongBar(18));
  assert.equal(typeof g.passed, 'boolean');
});

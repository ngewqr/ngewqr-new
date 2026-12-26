import { test } from 'node:test';
import assert from 'node:assert/strict';
import { step, freshState, prepareTicker, activeRules, lastFinishedSession, LIMITS } from '../src/analysis/paper.js';

const day = (i) => new Date(Date.UTC(2025, 0, 1) + i * 86400_000).toISOString().slice(0, 10);
// Flat-ish bars, then a "gap down, recovered" signal on the last given bar.
function series(n, extra = []) {
  const bars = Array.from({ length: n }, (_, i) => { const c = 100 + Math.sin(i / 3) * 1.5; return { time: day(i), open: c, high: c + 1, low: c - 1, close: c, volume: 1e6 }; });
  const last = bars.at(-1);
  bars.push({ time: day(n), open: last.low - 1, high: last.low + 1, low: last.low - 1.5, close: last.low + 0.5, volume: 1e6 });
  extra.forEach((b, k) => bars.push({ time: day(n + 1 + k), volume: 1e6, ...b }));
  return bars;
}
const flat = (p) => ({ open: p, high: p + 0.5, low: p - 0.5, close: p });
const RULE = { id: 'gap-recover', name: 'Gap down, recovered', basket: 'x', symbols: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'], moods: ['calm', 'ranging', 'nervous', 'freefall'], setting: { hold: 5, stopAtr: 2 }, t: 4, passed: true };
const S = 300; // signal day index
const world = (map, sector = (s) => s) => new Map(Object.entries(map).map(([s, b]) => [s, prepareTicker(s, sector(s), b)]));
const opts = { rules: [RULE] };
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test('signal at the close, fill at the next open, sized to 1% risk', () => {
  const w = world({ AAA: series(S, [flat(98), flat(98)]) });
  const a = step(freshState(), day(S), w, opts);
  assert.deepEqual([a.state.positions.length, a.state.pending.length, a.state.cash], [0, 1, 10000]);
  const b = step(a.state, day(S + 1), w, opts);
  const p = b.state.positions[0];
  assert.equal(p.entry, 98);
  assert.ok(p.risk <= 100 && p.risk > 100 - (p.entry - p.stop));
  near(b.state.equity, 10000 - p.shares * 98 * 0.001);
});

test('missed stop: a gap through the stop fills at the open, not at the stop', () => {
  const w = world({ AAA: series(S, [flat(98), flat(80)]) });
  let r = step(freshState(), day(S), w, opts);
  r = step(r.state, day(S + 1), w, opts);
  r = step(r.state, day(S + 2), w, opts);
  assert.equal(r.closed[0].exit, 80);
  assert.equal(r.closed[0].why, 'Opened below the stop');
  assert.ok(r.closed[0].r < -1);
  near(r.state.equity, 10000 + r.closed[0].pnl);
});

test('time exit at the close `hold` days after the signal', () => {
  const w = world({ AAA: series(S, [98, 98, 98, 98, 99, 99].map(flat)) });
  let r = step(freshState(), day(S), w, opts);
  for (let k = 1; k <= 5; k++) r = step(r.state, day(S + k), w, { rules: [] });
  assert.equal(r.closed[0].exitDate, day(S + 5));
  assert.equal(r.closed[0].exit, 99);
});

test('duplicate run: the same session cannot be processed twice', () => {
  const w = world({ AAA: series(S) });
  const a = step(freshState(), day(S), w, opts);
  assert.throws(() => step(a.state, day(S), w, opts), /already processed/);
});

test('limits: three trades at most, one per sector', () => {
  const all = { AAA: series(S), BBB: series(S), CCC: series(S), DDD: series(S) };
  const a = step(freshState(), day(S), world(all), opts);
  assert.equal(a.state.pending.length, 3);
  assert.match(a.report.blocked[0].why, /3 open/);
  const b = step(freshState(), day(S), world(all, () => 'Tech'), opts);
  assert.equal(b.state.pending.length, 1);
  assert.match(b.report.blocked[0].why, /Tech/);
});

test('account stops: off switch, free fall, bad feed, no rule, day stop, drawdown halt', () => {
  const w = world({ AAA: series(S) });
  const why = (o, st = freshState()) => { const r = step(st, day(S), w, { ...opts, ...o }); assert.equal(r.state.pending.length, 0); return r.report.stopped; };
  assert.match(why({ enabled: false }), /off switch/);
  assert.match(why({ marketMood: 'freefall' }), /Free fall/);
  assert.match(why({ loaded: 0.5 }), /50% of prices/);
  assert.match(why({ rules: [] }), /No rule/);
  assert.match(why({}, { ...freshState(), equity: 10400, peak: 10400 }), /for the day/);
  assert.match(why({}, { ...freshState(), peak: 12000 }), /Halted/);
  assert.match(why({}, { ...freshState(), halted: true }), /Halted/); // stays halted after recovery
});

test('stale feed: no price today cancels the order and carries the position', () => {
  const w = world({ AAA: series(S) });
  const a = step(freshState(), day(S), w, opts);
  const b = step(a.state, day(S + 1), w, opts);
  assert.equal(b.state.positions.length + b.state.pending.length, 0);
  assert.match(b.report.notes[0], /order cancelled/);
});

test('a split rescales the holding without changing its value', () => {
  const bars = series(S, [flat(98), flat(98), flat(98)]);
  let r = step(freshState(), day(S), world({ AAA: bars }), opts);
  r = step(r.state, day(S + 1), world({ AAA: bars }), opts);
  const half = bars.map((b) => ({ ...b, open: b.open / 2, high: b.high / 2, low: b.low / 2, close: b.close / 2 }));
  const x = step(r.state, day(S + 2), world({ AAA: half }), opts);
  assert.equal(x.closed.length, 0);
  near(x.state.equity, r.state.equity);
  near(x.state.positions[0].shares, r.state.positions[0].shares * 2);
});

test('time zone: a session counts only after the New York close', () => {
  const d = ['2026-07-01', '2026-07-02', '2026-12-22'];
  assert.equal(lastFinishedSession(d, new Date('2026-07-02T20:10:00Z')), '2026-07-01'); // 16:10 in summer
  assert.equal(lastFinishedSession(d, new Date('2026-07-02T20:25:00Z')), '2026-07-02');
  assert.equal(lastFinishedSession(d, new Date('2026-12-22T20:25:00Z')), '2026-07-02'); // 15:25 in winter
  assert.equal(lastFinishedSession(d, new Date('2026-12-23T01:00:00Z')), '2026-12-22'); // already tomorrow in UTC
});

test('rules come from the latest Lab test only', () => {
  const t = (gates, basket = 'b') => ({ strategy: 'gap-recover', basket, passed: gates.every(Boolean), params: { symbols: ['AAA'], moods: ['calm'] }, result: { gates, t: 5, setting: { hold: 5, stopAtr: 2 } } });
  const pass = t([true, true, true, true]);
  const near3 = t([true, false, true, true]);
  assert.equal(activeRules([pass]).length, 1);
  assert.equal(activeRules([near3, pass]).length, 0); // the newer fail wins
  assert.equal(activeRules([near3], 'practice').length, 1);
  assert.equal(activeRules([t([false, true, true, true])], 'practice').length, 0); // may be luck
  assert.equal(activeRules([{ ...pass, result: { gates: [true] } }]).length, 0); // no saved setting
});

test('limits match what was agreed', () => {
  assert.deepEqual([LIMITS.start, LIMITS.riskPct, LIMITS.maxOpen, LIMITS.dayStop, LIMITS.maxDrawdown], [10000, 1, 3, -0.03, -0.15]);
});

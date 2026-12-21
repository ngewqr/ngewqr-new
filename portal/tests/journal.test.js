import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTrade, cleanTrial } from '../../worker/src/journal.js';
import { riskWall } from '../src/journal/rules.js';
import { rMultiple } from '../src/journal/api.js';
import { positionSize } from '../src/analysis/sizing.js';

test('worker validates trades', () => {
  assert.deepEqual(cleanTrade({ symbol: 'aapl', side: 'long', qty: '3', entry: '340', stop: '330', reason: 'x'.repeat(600) }).reason.length, 500);
  assert.throws(() => cleanTrade({ symbol: 'AAPL', side: 'long', qty: 3, entry: 340, stop: 345 }), /below the entry/);
  assert.throws(() => cleanTrade({ symbol: 'AAPL', side: 'short', qty: 3, entry: 340, stop: 330 }), /above the entry/);
  assert.throws(() => cleanTrade({ symbol: 'AAPL', side: 'sideways', qty: 3, entry: 340, stop: 330 }), /long or short/);
  assert.throws(() => cleanTrade({ symbol: 'DROP TABLE', side: 'long', qty: 3, entry: 340, stop: 330 }), /invalid symbol/);
  assert.throws(() => cleanTrade({ symbol: 'AAPL', side: 'long', qty: 0, entry: 340, stop: 330 }), /qty/);
  assert.throws(() => cleanTrial({ strategy: 's', basket: 'b', params: { x: 'y'.repeat(9000) } }), /too large/);
  assert.equal(cleanTrial({ strategy: 's', basket: 'b', passed: 'yes' }).passed, false);
});

test('R multiple', () => {
  assert.equal(rMultiple({ side: 'long', entry: 100, stop: 95 }, 110), 2);
  assert.equal(rMultiple({ side: 'short', entry: 100, stop: 105 }, 110), -2);
});

test('position size', () => {
  const r = positionSize({ account: 10000, riskPct: 0.5, entry: 100, stop: 98, atr: 1.5 });
  assert.equal(r.shares, 25);
  assert.equal(r.riskAmount, 50);
  assert.equal(positionSize({ account: 10000, riskPct: 0.5, entry: 100, stop: 101 }).ok, false);
  assert.ok(positionSize({ account: 10000, riskPct: 2, entry: 100, stop: 99.5 }).warnings.length >= 2);
});

test('risk wall checks', () => {
  const open = [{ symbol: 'MSFT', side: 'long', exit: null, sector: 'Technology' }, { symbol: 'XOM', side: 'long', exit: null, sector: 'Energy' }];
  const base = { account: 10000, riskPct: 0.5, trade: { symbol: 'NVDA', side: 'long', entry: 100, stop: 95, qty: 10 }, sector: 'Technology', open, closed: [], marketMood: 'calm' };
  const ok = riskWall(base);
  assert.equal(ok.find((c) => c.id === 'stop').pass, true);
  assert.equal(ok.find((c) => c.id === 'size').pass, true); // 10 × 5 = 50 = 0.5%
  assert.equal(ok.find((c) => c.id === 'sector').pass, false); // MSFT already open in Technology
  assert.equal(riskWall({ ...base, trade: { ...base.trade, qty: 20 } }).find((c) => c.id === 'size').pass, false);
  assert.equal(riskWall({ ...base, marketMood: 'freefall' }).find((c) => c.id === 'mood').pass, false);
  assert.equal(riskWall({ ...base, open: [...open, { symbol: 'KO', exit: null, sector: 'Consumer Staples' }] }).find((c) => c.id === 'count').pass, false);
  const losses = Array.from({ length: 31 }, () => ({ side: 'long', entry: 100, stop: 95, exit: 95, qty: 10 })); // 31 × 0.5% ≈ -15.5%
  assert.equal(riskWall({ ...base, closed: losses }).find((c) => c.id === 'drawdown').pass, false);
});

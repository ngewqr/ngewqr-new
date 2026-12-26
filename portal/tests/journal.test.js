import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTrade, cleanTrial, cleanHolding, handle } from '../../supabase/functions/auto-paper/store.js';
import { verifyToken } from '../../worker/src/access.js';
import { riskWall } from '../src/journal/rules.js';
import { rMultiple } from '../src/journal/api.js';
import { positionSize } from '../src/analysis/sizing.js';

test('storage validates input', () => {
  assert.deepEqual(cleanTrade({ symbol: 'aapl', side: 'long', qty: '3', entry: '340', stop: '330', reason: 'x'.repeat(600) }).reason.length, 500);
  assert.throws(() => cleanTrade({ symbol: 'AAPL', side: 'long', qty: 3, entry: 340, stop: 345 }), /below the entry/);
  assert.throws(() => cleanTrade({ symbol: 'AAPL', side: 'short', qty: 3, entry: 340, stop: 330 }), /above the entry/);
  assert.throws(() => cleanTrade({ symbol: 'AAPL', side: 'sideways', qty: 3, entry: 340, stop: 330 }), /long or short/);
  assert.throws(() => cleanTrade({ symbol: 'DROP TABLE', side: 'long', qty: 3, entry: 340, stop: 330 }), /invalid symbol/);
  assert.throws(() => cleanTrade({ symbol: 'AAPL', side: 'long', qty: 0, entry: 340, stop: 330 }), /qty/);
  assert.throws(() => cleanTrial({ strategy: 's', basket: 'b', params: { x: 'y'.repeat(9000) } }), /too large/);
  assert.equal(cleanTrial({ strategy: 's', basket: 'b', passed: 'yes' }).passed, false);
});

test('holdings are validated and tied to the login', async () => {
  assert.deepEqual(cleanHolding({ symbol: 'aapl', shares: '2.5', avg_cost: 100 }), { symbol: 'AAPL', shares: 2.5, avg_cost: 100, note: null });
  assert.throws(() => cleanHolding({ symbol: 'AAPL', shares: 0, avg_cost: 1 }));
  const bad = (e) => e.status === 400;
  const sql = () => assert.fail('must not reach the database');
  await assert.rejects(handle(sql, 'portfolio', null, null), bad);
  for (const [route, body] of [['nope', null], ['constructor', null], ['journal', {}], ['journal', { action: 'read' }], ['journal', { action: 'toString' }], ['auto', { action: 'set', mode: 'x' }]]) {
    await assert.rejects(handle(sql, route, body, 'a@b.c'), bad);
  }
});

test('login token check', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const make = async (claims, header = {}) => {
    const head = `${enc({ alg: 'RS256', kid: 'k1', ...header })}.${enc({ iss: 'https://team.test', aud: ['app'], email: 'a@b.c', exp: Date.now() / 1000 + 60, ...claims })}`;
    return `${head}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head))).toString('base64url')}`;
  };
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ keys: [jwk] });
  try {
    const check = (t) => verifyToken(t, 'team.test', 'app');
    const good = await make({});
    assert.equal(await check(good), 'a@b.c');
    const [h, , s] = good.split('.');
    await assert.rejects(check(`${h}.${enc({ iss: 'https://team.test', aud: ['app'], email: 'x@y.z', exp: 9e9 })}.${s}`), /signature/);
    await assert.rejects(check(await make({ aud: ['other'] })), /claims/);
    await assert.rejects(check(await make({ iss: 'https://evil.test' })), /claims/);
    await assert.rejects(check(await make({ exp: 1 })), /expired/);
    await assert.rejects(check(await make({ exp: undefined })), /expired/);
    await assert.rejects(check(await make({}, { alg: 'none' })), /alg/);
    await assert.rejects(check(await make({}, { kid: 'k2' })), /kid/);
    await assert.rejects(check(null), /missing/);
    await assert.rejects(verifyToken(good, undefined, undefined), /not configured/);
  } finally { globalThis.fetch = real; }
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

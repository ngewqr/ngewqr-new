// Number formats shared by the company, market and portfolio pages.
const ok = (v) => typeof v === 'number' && Number.isFinite(v);
export const num = (v, dp = 2) => (ok(v) ? v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : '–');
/** Fraction → percent, no sign. */
export const share = (v, dp = 1) => (ok(v) ? `${(v * 100).toFixed(dp)}%` : '–');
/** Fraction → signed percent. */
export const signed = (v, dp = 1) => (ok(v) ? `${v < 0 && Number(Math.abs(v * 100).toFixed(dp)) ? '−' : '+'}${Math.abs(v * 100).toFixed(dp)}%` : '–');
export const times = (v, dp = 1) => (ok(v) ? `${v.toFixed(dp)}×` : '–');
/** 4,970,000,000,000 → 4.97T */
export function big(v) {
  if (!ok(v)) return '–';
  const a = Math.abs(v);
  const [d, u] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, ''];
  const x = a / d;
  return `${v < 0 ? '−' : ''}${x.toFixed(x >= 100 || (!u && Number.isInteger(x)) ? 0 : x >= 10 ? 1 : 2)}${u}`;
}
export const toneOf = (v) => (!ok(v) || v === 0 ? '' : v > 0 ? 'pos' : 'neg');

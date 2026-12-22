// "Is this a real effect or noise?" Pure helpers.
//
// Forward returns from neighbouring bars overlap (two 20-day windows one day
// apart share 19 days), which makes naive t-stats far too confident. Every
// test here first thins the sample so no two outcomes overlap.
// The bar for "strong" follows Harvey, Liu & Zhu (2016): a t-stat of at least
// 3, raised further when many things are compared at once.

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** t-statistic of the mean of xs against zero (sample stdev). Null below 3 values. */
export function tstat(xs) {
  if (xs.length < 3) return null;
  const m = mean(xs);
  const v = xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
  if (v === 0) return m === 0 ? 0 : Math.sign(m) * Infinity;
  return m / Math.sqrt(v / xs.length);
}

/** Keep indices so that consecutive kept ones are at least `gap` apart (input sorted ascending). */
export function thin(indices, gap) {
  const out = [];
  let last = -Infinity;
  for (const i of indices) {
    if (i - last >= gap) { out.push(i); last = i; }
  }
  return out;
}

/** Inverse standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9). */
export function invNorm(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) return -invNorm(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/**
 * The t-stat needed to call a result "strong" when `trials` things were
 * compared: at least 3, and at least the Bonferroni 5% two-sided bar.
 */
export function strongBar(trials = 1) {
  const n = Math.max(1, trials);
  return Math.max(3, invNorm(1 - 0.025 / n));
}

/** Plain-language verdict for a t-stat. */
export function evidence(t, trials = 1) {
  const bar = strongBar(trials);
  if (t === null || Number.isNaN(t)) return { level: 'none', label: 'Too few cases', bar };
  const a = Math.abs(t);
  if (a >= bar) return { level: 'strong', label: t > 0 ? 'Strong evidence (up)' : 'Strong evidence (down)', bar };
  if (a >= 2) return { level: 'weak', label: 'Weak evidence: could be luck', bar };
  return { level: 'noise', label: 'Could be noise', bar };
}

/**
 * Edge of a set of event outcomes over a baseline return, on a
 * non-overlapping sample. `rets` are [{ i, r }] sorted by bar index i.
 */
export function edgeTest(rets, baselineMean, h, trials = 1) {
  const byIndex = new Map(rets.map((x) => [x.i, x.r]));
  const kept = thin(rets.map((x) => x.i), h).map((i) => byIndex.get(i) - baselineMean);
  const t = tstat(kept);
  return { n: kept.length, edge: kept.length ? mean(kept) : null, t, ...evidence(t, trials) };
}

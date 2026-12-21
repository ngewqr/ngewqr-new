// Loads the scanner universe once per page: daily bars for every ticker,
// prepared for instant scans of any date. Shared by Today and Scanner.
import { fetchSeries } from '../data.js';
import { UNIVERSE } from './universe.js';
import { prepare } from '../analysis/scan.js';

const CONCURRENCY = 6;

/**
 * @param {(done:number,total:number)=>void} onProgress
 * @returns {Promise<{ preps: Map, dates: string[], failed: string[] }>} dates newest first (last 120 sessions)
 */
export async function loadUniverse(onProgress = () => {}) {
  const preps = new Map();
  const failed = [];
  const queue = [...UNIVERSE];
  let done = 0;
  onProgress(0, UNIVERSE.length);
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const u = queue.shift();
      try {
        const { bars } = await fetchSeries(u.symbol, '1Y');
        preps.set(u.symbol, { meta: u, prep: prepare(bars) });
      } catch { failed.push(u.symbol); }
      done++;
      onProgress(done, UNIVERSE.length);
    }
  }));
  const ref = preps.get('SPY') || preps.values().next().value;
  const dates = ref ? ref.prep.bars.map((b) => b.time).slice(-120).reverse() : [];
  return { preps, dates, failed };
}

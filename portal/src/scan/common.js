// Pieces shared by the Today and Scanner pages.
import { sessionDate } from '../timeframes.js';
import { row } from '../analysis/scan.js';

export const TIERS = [
  { id: 'bullish', name: 'Bullish setup', tone: 'bull', desc: 'a bullish signal today, stance bullish, nothing bearish against it' },
  { id: 'bearish', name: 'Bearish setup', tone: 'bear', desc: 'a bearish signal today, stance bearish, nothing bullish against it' },
  { id: 'mixed', name: 'Mixed', tone: 'warn', desc: 'signals that disagree with each other or with the stance' },
  { id: 'watch', name: 'Watch', tone: 'info', desc: 'no directional signal, but an unusual move or volume' },
  { id: 'quiet', name: 'Quiet', tone: 'info', desc: 'nothing notable' },
];

/** True while `date` is today's New York session and the regular session has not closed. */
export function inProgress(date) {
  const now = Math.floor(Date.now() / 1000);
  if (sessionDate(now) !== date) return false;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return Number(parts.hour) * 60 + Number(parts.minute) < 16 * 60;
}

/** Scan rows for one date across the loaded universe. */
export function rowsFor(preps, date) {
  const rows = [];
  for (const { meta, prep } of preps.values()) {
    const i = prep.index.get(String(date));
    if (i === undefined || i < 1) continue;
    rows.push(row(prep, i, meta));
  }
  return rows;
}

export const pct = (v, dp = 1) => (v === null || v === undefined ? '–' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(dp)}%`);

export const spark = (vals) => {
  if (vals.length < 2) return '';
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const w = 80;
  const h = 22;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - ((v - min) / (max - min || 1)) * (h - 2) - 1).toFixed(1)}`).join(' ');
  return `<svg class="spark ${vals.at(-1) >= vals[0] ? 'up' : 'down'}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
};

/** Breadth banner label from a breadth() result. */
export function breadthLabel(b) {
  if (b.score >= 70) return { label: 'Washout', tone: 'bear' };
  if (b.score >= 40) return { label: 'Broad selling', tone: 'warn' };
  if (b.up >= 0.6) return { label: 'Broad strength', tone: 'bull' };
  return { label: 'Normal', tone: 'info' };
}

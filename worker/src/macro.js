// Economy series from FRED (St. Louis Fed) public CSV files. No key needed.
import { HttpError } from './yahoo.js';

export const SERIES = ['FEDFUNDS', 'DGS2', 'DGS10', 'T10Y2Y', 'T10YIE', 'CPIAUCSL', 'PCEPILFE', 'UNRATE', 'BAMLH0A0HYM2'];

// FRED refuses requests with a browser-like or missing client name.
const HEADERS = { 'User-Agent': 'chartroom/1.0', Accept: 'text/csv' };

/** "date,value" CSV → [[date, number]]; gaps ('.' or empty) are dropped. */
export function parseCsv(text) {
  return text.trim().split(/\r?\n/).slice(1).map((l) => l.split(',')).filter(([d, v]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && v !== '' && v !== '.' && Number.isFinite(Number(v))).map(([d, v]) => [d, Number(v)]);
}

export async function handleMacro() {
  const from = new Date();
  from.setUTCFullYear(from.getUTCFullYear() - 5);
  const res = await Promise.allSettled(SERIES.map(async (id) => {
    const r = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${from.toISOString().slice(0, 10)}`, { headers: HEADERS });
    if (!r.ok) throw new Error(String(r.status));
    const rows = parseCsv(await r.text());
    if (!rows.length) throw new Error('empty');
    return [id, rows];
  }));
  const series = Object.fromEntries(res.filter((x) => x.status === 'fulfilled').map((x) => x.value));
  if (!Object.keys(series).length) throw new HttpError(502, 'Economic data unavailable');
  return { series, missing: SERIES.filter((s) => !series[s]) };
}

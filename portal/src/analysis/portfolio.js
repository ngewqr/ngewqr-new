// Portfolio arithmetic. Pure. Totals cover US-dollar holdings with a price;
// everything else is listed but left out of the sums, and counted in `skipped`.
export function valuePortfolio(holdings, quotes, sectorOf = () => null) {
  const by = new Map(quotes.map((q) => [q.symbol, q]));
  const rows = holdings.map((h) => {
    const q = by.get(h.symbol) || null;
    const shares = Number(h.shares);
    const avg = Number(h.avg_cost);
    const priced = typeof q?.price === 'number';
    const value = priced ? shares * q.price : null;
    const cost = shares * avg;
    return {
      ...h, shares, avg_cost: avg, name: q?.name ?? null, currency: q?.currency ?? null, price: q?.price ?? null, value, cost,
      gain: priced ? value - cost : null, gainPct: priced ? value / cost - 1 : null,
      day: priced && typeof q.prevClose === 'number' ? shares * (q.price - q.prevClose) : null,
      dayPct: typeof q?.changePct === 'number' ? q.changePct / 100 : null,
      nextEarnings: q?.nextEarnings ?? null, sector: sectorOf(h.symbol, q), counted: priced && (q.currency ?? 'USD') === 'USD',
    };
  });
  const used = rows.filter((r) => r.counted);
  const sum = (k) => used.reduce((a, r) => a + (r[k] || 0), 0);
  const value = sum('value');
  const cost = sum('cost');
  const day = sum('day');
  for (const r of rows) r.weight = r.counted && value ? r.value / value : null;
  rows.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const sectors = new Map();
  for (const r of used) { const k = r.sector || 'Other'; sectors.set(k, (sectors.get(k) || 0) + r.weight); }
  return {
    rows, value, cost, gain: value - cost, gainPct: cost ? value / cost - 1 : null, day, dayPct: value - day > 0 ? day / (value - day) : null,
    sectors: [...sectors].map(([sector, weight]) => ({ sector, weight })).sort((a, b) => b.weight - a.weight),
    skipped: rows.filter((r) => !r.counted).map((r) => r.symbol),
  };
}

/** Plain concentration notes. */
export function concentration(p) {
  const notes = [];
  const held = p.rows.filter((r) => r.weight !== null);
  const top = held[0];
  if (top && held.length > 1 && top.weight > 0.25 && top.sector !== 'Fund') notes.push(`${top.symbol} is ${(top.weight * 100).toFixed(0)}% of the total: a 20% fall in it alone would take ${(top.weight * 20).toFixed(1)}% off the portfolio.`);
  const s = p.sectors.find((x) => x.sector !== 'Fund' && x.sector !== 'Other');
  if (s && held.length > 1 && s.weight > 0.4) notes.push(`${(s.weight * 100).toFixed(0)}% sits in ${s.sector}: these holdings tend to fall together.`);
  return notes;
}

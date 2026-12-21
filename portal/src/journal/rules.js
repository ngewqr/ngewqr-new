// The risk wall for paper trades: plain checks, run before a trade is logged.
// They warn; for paper trades you can still log, so the habit is practised
// without the journal ever pretending a rule was followed.

const MAX_OPEN = 3;
const MAX_DRAWDOWN = 0.15;

/** Paper equity curve (fraction of account) from closed trades in order. */
export function paperDrawdown(closed, account) {
  let eq = account;
  let peak = account;
  let worst = 0;
  for (const t of closed) {
    const pnl = (t.side === 'long' ? t.exit - t.entry : t.entry - t.exit) * t.qty;
    eq += pnl;
    peak = Math.max(peak, eq);
    worst = Math.min(worst, eq / peak - 1);
  }
  return { equity: eq, fromPeak: eq / peak - 1, worst };
}

export function riskWall({ account, riskPct, trade, sector, open, closed, marketMood }) {
  const risk = Math.abs(trade.entry - trade.stop) * trade.qty;
  const stopOk = trade.side === 'long' ? trade.stop < trade.entry : trade.stop > trade.entry;
  const sameSector = open.filter((t) => t.sector && t.sector === sector && sector !== 'ETF');
  const dd = paperDrawdown(closed, account);
  return [
    { id: 'stop', label: 'Stop attached, on the right side of the entry', pass: stopOk && trade.stop > 0 },
    { id: 'size', label: `Risk ${(risk / account * 100).toFixed(2)}% of the account (limit ${riskPct}%)`, pass: risk <= account * (riskPct / 100) + 1e-9 },
    { id: 'count', label: `Open positions: ${open.length} of at most ${MAX_OPEN}`, pass: open.length < MAX_OPEN },
    { id: 'sector', label: sameSector.length ? `Already open in ${sector}: ${sameSector.map((t) => t.symbol).join(', ')} (trades that move together count as one)` : 'No other open trade in the same sector', pass: sameSector.length === 0 },
    { id: 'drawdown', label: `Paper account ${(dd.fromPeak * 100).toFixed(1)}% from its peak (halt at -${MAX_DRAWDOWN * 100}%)`, pass: dd.fromPeak > -MAX_DRAWDOWN },
    { id: 'mood', label: marketMood === 'freefall' && trade.side === 'long' ? 'Market is in Free fall: the playbook opens no new longs' : 'Market mood allows this side', pass: !(marketMood === 'freefall' && trade.side === 'long') },
  ];
}

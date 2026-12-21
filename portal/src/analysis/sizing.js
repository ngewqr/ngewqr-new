// Position sizing: how many shares so that hitting the stop loses a fixed
// share of the account. Pure.

/**
 * @param {object} p account, riskPct (e.g. 0.5 for 0.5%), entry, stop, side ('long'|'short'), atr (optional)
 */
export function positionSize({ account, riskPct, entry, stop, side = 'long', atr = null }) {
  const warnings = [];
  if (!(account > 0 && riskPct > 0 && entry > 0 && stop > 0)) return { ok: false, error: 'Enter account size, risk, entry and stop.' };
  const perShare = side === 'long' ? entry - stop : stop - entry;
  if (perShare <= 0) return { ok: false, error: side === 'long' ? 'For a long trade the stop must be below the entry.' : 'For a short trade the stop must be above the entry.' };
  const riskBudget = account * (riskPct / 100);
  const shares = Math.floor(riskBudget / perShare);
  const value = shares * entry;
  const riskAmount = shares * perShare;
  if (shares === 0) warnings.push('The stop is too far away to buy even one share within this risk budget.');
  if (riskPct > 0.5) warnings.push(`Risking ${riskPct}% per trade; the playbook's rule is 0.5% or less, so a losing streak stays survivable.`);
  if (value > account) warnings.push('Position is larger than the account (would need margin).');
  else if (value > account * 0.25) warnings.push(`Position is ${((value / account) * 100).toFixed(0)}% of the account: concentrated in one name.`);
  let stopAtr = null;
  if (atr) {
    stopAtr = perShare / atr;
    if (stopAtr < 1) warnings.push(`Stop is only ${stopAtr.toFixed(1)}× ATR away: normal daily noise may hit it.`);
    if (stopAtr > 4) warnings.push(`Stop is ${stopAtr.toFixed(1)}× ATR away: a very wide stop.`);
  }
  return {
    ok: true,
    shares,
    perShare,
    riskAmount,
    riskBudget,
    value,
    pctOfAccount: (value / account) * 100,
    stopPct: (perShare / entry) * 100,
    stopAtr,
    warnings,
  };
}

/** Default stop: 2 × ATR from the entry, on the losing side. */
export const defaultStop = (entry, atr, side = 'long', mult = 2) => (side === 'long' ? entry - mult * atr : entry + mult * atr);

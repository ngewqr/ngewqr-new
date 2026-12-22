// Holdings and watchlist, stored per login through the Worker.
import { call } from './journal/api.js';
import { UNIVERSE } from './scan/universe.js';

const what = 'Portfolio unavailable';
export const loadPortfolio = () => call('/portfolio', undefined, what);
export const saveHolding = (holding) => call('/portfolio', { action: 'save', holding }, what);
export const removeHolding = (symbol) => call('/portfolio', { action: 'remove', symbol }, what);
export const setWatch = (symbol, on) => call('/portfolio', { action: 'watch', symbol, on }, what);

const SECTORS = new Map(UNIVERSE.map((u) => [u.symbol, u.sector]));
/** Sector label for grouping; funds are kept apart from single companies. */
export const sectorOf = (symbol, quote) => (quote?.type === 'ETF' || quote?.type === 'MUTUALFUND' || SECTORS.get(symbol) === 'ETF' ? 'Fund' : SECTORS.get(symbol) || null);

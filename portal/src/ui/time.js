// Clock times in the reader's chosen time zone. Daily bars are session dates
// (YYYY-MM-DD, New York) and are never shifted.
const KEY = 'ta-tz';
export const DEFAULT_ZONE = 'America/New_York';

export const COMMON_ZONES = [
  ['America/New_York', 'New York (exchange time)'],
  ['UTC', 'UTC'],
  ['Europe/London', 'London'],
  ['Asia/Dubai', 'Dubai'],
  ['Asia/Kolkata', 'India'],
  ['Asia/Singapore', 'Singapore / Kuala Lumpur'],
  ['Asia/Hong_Kong', 'Hong Kong'],
  ['Asia/Tokyo', 'Tokyo'],
  ['Australia/Sydney', 'Sydney'],
];

export function validZone(z) {
  if (!z) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch { return false; }
}
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_ZONE;
export const allZones = () => (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []);

let zone = null;
let fmt = null;

export function zoneName() {
  if (!zone) {
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch { /* unavailable */ }
    zone = validZone(saved) ? saved : DEFAULT_ZONE;
  }
  return zone;
}

export function setZone(z) {
  if (!validZone(z)) return false;
  zone = z;
  fmt = null;
  try { localStorage.setItem(KEY, z); } catch { /* unavailable */ }
  return true;
}

function f() {
  if (!fmt) {
    const timeZone = zoneName();
    fmt = {
      clock: new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      day: new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }),
      date: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
      long: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric' }),
      label: new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' }),
    };
  }
  return fmt;
}
const at = (unix) => new Date(unix * 1000);

export const clock = (unix) => f().clock.format(at(unix));
export const dayMonth = (unix) => f().day.format(at(unix));
export const fullDate = (unix) => f().date.format(at(unix));
export const longDate = (unix) => f().long.format(at(unix));
export const zoneLabel = (unix = Date.now() / 1000) => f().label.formatToParts(at(unix)).find((p) => p.type === 'timeZoneName')?.value || zoneName();
export const stamp = (unix) => `${dayMonth(unix)} ${clock(unix)} ${zoneLabel(unix)}`;

/** "5 min ago", "3 h ago", then the date. */
export function ago(unix, now = Date.now() / 1000) {
  const m = Math.round((now - unix) / 60);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  return dayMonth(unix);
}
export const daysUntil = (unix, now = Date.now() / 1000) => Math.ceil((unix - now) / 86400);

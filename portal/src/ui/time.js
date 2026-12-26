// Clock times in the reader's own time zone: the device's, unless they pick one.
// Daily bars are session dates (YYYY-MM-DD, New York) and are never shifted.
const KEY = 'ta-tz';
export const DEFAULT_ZONE = 'America/New_York';

export const COMMON_ZONES = [
  ['Asia/Kuala_Lumpur', 'Kuala Lumpur'],
  ['Asia/Singapore', 'Singapore'],
  ['Asia/Bangkok', 'Bangkok'],
  ['Asia/Hong_Kong', 'Hong Kong'],
  ['Asia/Tokyo', 'Tokyo'],
  ['Australia/Melbourne', 'Melbourne'],
  ['Australia/Sydney', 'Sydney'],
  ['Asia/Kolkata', 'India'],
  ['Asia/Dubai', 'Dubai'],
  ['Europe/London', 'London'],
  ['America/New_York', 'New York (exchange time)'],
  ['America/Chicago', 'Chicago'],
  ['America/Denver', 'Denver'],
  ['America/Los_Angeles', 'Los Angeles'],
  ['UTC', 'UTC'],
];

export function validZone(z) {
  if (!z) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch { return false; }
}
export const deviceZone = () => { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return validZone(z) ? z : DEFAULT_ZONE; };
/** "Kuala Lumpur" for Asia/Kuala_Lumpur. */
export const placeName = (z = zoneName()) => z.split('/').pop().replace(/_/g, ' ');
export const allZones = () => (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []);

let zone = null;
let chosen = false; // false: follow the device
let fmt = null;

export function zoneName() {
  if (!zone) {
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch { /* unavailable */ }
    chosen = validZone(saved);
    zone = chosen ? saved : deviceZone();
  }
  return zone;
}
export const isAutoZone = () => { zoneName(); return !chosen; };

/** A zone name, or 'auto' to follow the device. */
export function setZone(z) {
  if (z !== 'auto' && !validZone(z)) return false;
  chosen = z !== 'auto';
  zone = chosen ? z : deviceZone();
  fmt = null;
  try { if (chosen) localStorage.setItem(KEY, z); else localStorage.removeItem(KEY); } catch { /* unavailable */ }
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
export const fullDate = (unix) => `${f().date.format(at(unix))} (${zoneLabel(unix)})`;
export const longDate = (unix) => f().long.format(at(unix));
export const zoneLabel = (unix = Date.now() / 1000) => f().label.formatToParts(at(unix)).find((p) => p.type === 'timeZoneName')?.value || zoneName();
export const stamp = (unix) => `${dayMonth(unix)} ${clock(unix)} ${zoneLabel(unix)}`;

const nyParts = new Intl.DateTimeFormat('en-US', { timeZone: DEFAULT_ZONE, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
/** Unix time of hh:mm in New York on the New York date of `now`. */
export function newYorkTime(h, m, now = Date.now() / 1000) {
  const p = Object.fromEntries(nyParts.formatToParts(at(now)).map((x) => [x.type, Number(x.value)]));
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 1000 - Math.floor(now / 60) * 60;
  return Date.UTC(p.year, p.month - 1, p.day, h, m) / 1000 - offset;
}
/** Regular US hours on the reader's clock, daylight saving included. */
export const usHours = (now) => `${clock(newYorkTime(9, 30, now))}–${clock(newYorkTime(16, 0, now))}`;

/** "5 min ago", "3 h ago", then the date. */
export function ago(unix, now = Date.now() / 1000) {
  const m = Math.round((now - unix) / 60);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  return dayMonth(unix);
}
export const daysUntil = (unix, now = Date.now() / 1000) => Math.ceil((unix - now) / 86400);

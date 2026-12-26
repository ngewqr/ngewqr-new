// Shared page chrome: navigation, theme and palette. Every page calls mountShell().
// Pages that draw charts listen for the 'ta-theme' event and redraw.

import { COMMON_ZONES, allZones, deviceZone, zoneName, setZone, zoneLabel, isAutoZone, placeName, usHours, dayMonth, clock } from './time.js';

const NAV = [
  ['today', 'Today', './'],
  ['markets', 'Markets', 'markets.html'],
  ['stock', 'Stock', 'stock.html'],
  ['scan', 'Scanner', 'scan.html'],
  ['lab', 'Lab', 'lab.html'],
  ['portfolio', 'Portfolio', 'portfolio.html'],
  ['journal', 'Journal', 'journal.html'],
];

// The ngewqr.com logo, same shape as /favicon.svg there
const LOGO = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="25.752" cy="25.752" r="23.752"/><circle cx="52.927" cy="52.927" r="9.073"/></svg>';

export const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* unavailable */ } },
};

export function applyPrefs() {
  const root = document.documentElement;
  const theme = store.get('ta-theme');
  if (theme) root.dataset.theme = theme; else delete root.dataset.theme;
  root.dataset.palette = store.get('ta-palette') === 'cb' ? 'cb' : 'std';
}

const isDark = () => (document.documentElement.dataset.theme
  ? document.documentElement.dataset.theme === 'dark'
  : matchMedia('(prefers-color-scheme: dark)').matches);

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function zoneOptions() {
  const now = isAutoZone() ? 'auto' : zoneName();
  const names = new Set(['auto', ...COMMON_ZONES.map(([z]) => z)]);
  const others = [...new Set([...allZones(), now])].filter((z) => !names.has(z)).sort();
  const opt = (z, label) => `<option value="${esc(z)}"${z === now ? ' selected' : ''}>${esc(label)}</option>`;
  return `<optgroup label="Common">${opt('auto', `Automatic: this device (${placeName(deviceZone())})`)}${COMMON_ZONES.map(([z, l]) => opt(z, l)).join('')}</optgroup><optgroup label="All time zones">${others.map((z) => opt(z, z.replace(/_/g, ' '))).join('')}</optgroup>`;
}

export function mountShell(active) {
  applyPrefs();
  const el = document.querySelector('#shell');
  el.className = 'top';
  el.innerHTML = `
    <a class="brand" href="./" aria-label="Chartroom home">${LOGO}Chartroom</a>
    <nav class="views" aria-label="Sections">${NAV.map(([id, label, href]) => `<a href="${href}"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    <details class="menu prefs">
      <summary aria-label="Display settings">Display</summary>
      <div class="menu-body">
        <button type="button" data-pref="theme"></button>
        <button type="button" data-pref="palette"></button>
      </div>
    </details>
    <div class="zone-line"><span id="tz-note"></span> <label>Time zone <select id="tz-pick">${zoneOptions()}</select></label></div>`;
  const label = () => {
    el.querySelector('[data-pref="theme"]').textContent = isDark() ? 'Light theme' : 'Dark theme';
    el.querySelector('[data-pref="palette"]').textContent = document.documentElement.dataset.palette === 'cb'
      ? 'Standard colours' : 'Colour-blind safe colours';
  };
  label();
  const tzNote = () => {
    const now = Date.now() / 1000;
    el.querySelector('#tz-note').innerHTML = `Times are in <b>${esc(placeName())} (${esc(zoneLabel())})</b>, now ${dayMonth(now)} ${clock(now)}. US market hours: ${usHours(now)}. Daily prices use the New York trading date.`;
  };
  tzNote();
  setInterval(tzNote, 20_000);
  el.querySelector('#tz-pick').addEventListener('change', (e) => {
    if (setZone(e.target.value)) { tzNote(); window.dispatchEvent(new Event('ta-theme')); }
  });
  el.addEventListener('click', (e) => {
    const pref = e.target.closest('[data-pref]')?.dataset.pref;
    if (!pref) return;
    if (pref === 'theme') store.set('ta-theme', isDark() ? 'light' : 'dark');
    else store.set('ta-palette', document.documentElement.dataset.palette === 'cb' ? 'std' : 'cb');
    applyPrefs();
    label();
    window.dispatchEvent(new Event('ta-theme'));
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!store.get('ta-theme')) { label(); window.dispatchEvent(new Event('ta-theme')); }
  });
}

/** Footer shared by all pages. */
export function mountFooter() {
  const f = document.querySelector('#foot');
  if (f) f.innerHTML = `<a href="https://ngewqr.com/">${LOGO}ngewqr.com</a><br>Personal analysis only. Prices and company data from Yahoo Finance, economic data from FRED; may be delayed or incomplete. Not investment advice. Labels describe what the data shows; they are not buy or sell instructions.`;
}

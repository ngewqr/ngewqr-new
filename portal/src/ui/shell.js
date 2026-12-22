// Shared page chrome: navigation, theme and palette. Every page calls mountShell().
// Pages that draw charts listen for the 'ta-theme' event and redraw.

import { COMMON_ZONES, allZones, deviceZone, zoneName, setZone, zoneLabel } from './time.js';

const NAV = [
  ['today', 'Today', './'],
  ['markets', 'Markets', 'markets.html'],
  ['stock', 'Stock', 'stock.html'],
  ['scan', 'Scanner', 'scan.html'],
  ['lab', 'Lab', 'lab.html'],
  ['portfolio', 'Portfolio', 'portfolio.html'],
  ['journal', 'Journal', 'journal.html'],
];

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
  const now = zoneName();
  const device = deviceZone();
  const common = COMMON_ZONES.some(([z]) => z === device) ? COMMON_ZONES : [[device, `This device (${device.replace(/_/g, ' ')})`], ...COMMON_ZONES];
  const names = new Set(common.map(([z]) => z));
  const others = [...new Set([...allZones(), now])].filter((z) => !names.has(z)).sort();
  const opt = (z, label) => `<option value="${esc(z)}"${z === now ? ' selected' : ''}>${esc(label)}</option>`;
  return `<optgroup label="Common">${common.map(([z, l]) => opt(z, z === device && !l.startsWith('This device') ? `${l} (this device)` : l)).join('')}</optgroup><optgroup label="All time zones">${others.map((z) => opt(z, z.replace(/_/g, ' '))).join('')}</optgroup>`;
}

export function mountShell(active) {
  applyPrefs();
  const el = document.querySelector('#shell');
  el.className = 'top';
  el.innerHTML = `
    <a class="brand" href="./" aria-label="Chartroom home">Chartroom</a>
    <nav class="views" aria-label="Sections">${NAV.map(([id, label, href]) => `<a href="${href}"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    <details class="menu prefs">
      <summary aria-label="Display settings">Display</summary>
      <div class="menu-body">
        <button type="button" data-pref="theme"></button>
        <button type="button" data-pref="palette"></button>
        <label>Time zone<select id="tz-pick">${zoneOptions()}</select></label>
        <p class="dim" id="tz-note"></p>
      </div>
    </details>`;
  const label = () => {
    el.querySelector('[data-pref="theme"]').textContent = isDark() ? 'Light theme' : 'Dark theme';
    el.querySelector('[data-pref="palette"]').textContent = document.documentElement.dataset.palette === 'cb'
      ? 'Standard colours' : 'Colour-blind safe colours';
  };
  label();
  const tzNote = () => { el.querySelector('#tz-note').textContent = `Clock times show in ${zoneLabel()}. Daily prices keep their New York trading date.`; };
  tzNote();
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
  if (f) f.textContent = 'Personal analysis only. Prices and company data from Yahoo Finance, economic data from FRED; may be delayed or incomplete. Not investment advice. Labels describe what the data shows; they are not buy or sell instructions.';
}

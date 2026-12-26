// Shared page chrome: makes the header drawn by ui/header.js work. Every page calls mountShell().
// Pages that draw charts listen for the 'ta-theme' event and redraw.

import { COMMON_ZONES, allZones, deviceZone, zoneName, setZone, zoneLabel, isAutoZone, placeName, usHours, dayMonth, clock } from './time.js';

// Set by ui/header.js, which every page runs first. Tests load this file without it.
const { store, applyPrefs, logo } = globalThis.chartroom ?? {};
export { store };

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

export function mountShell() {
  const el = document.querySelector('#shell');
  el.querySelector('#tz-pick').innerHTML = zoneOptions();
  const label = () => {
    el.querySelector('[data-pref="theme"]').textContent = isDark() ? 'Light theme' : 'Dark theme';
    el.querySelector('[data-pref="palette"]').textContent = document.documentElement.dataset.palette === 'cb'
      ? 'Standard colours' : 'Colour-blind safe colours';
  };
  label();
  const tzNote = () => {
    const now = Date.now() / 1000;
    const place = `${placeName()} (${zoneLabel()})`;
    const rest = `, now ${dayMonth(now)} ${clock(now)}. US market hours: ${usHours(now)}. Daily prices use the New York trading date.`;
    el.querySelector('#tz-note b').textContent = place;
    el.querySelector('#tz-note span').textContent = rest;
    store.set('ta-zone-line', [place, rest, el.querySelector('#tz-pick').selectedOptions[0]?.textContent].join('\n'));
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
  if (f) f.innerHTML = `<a href="https://ngewqr.com/">${logo}ngewqr.com</a><br>Personal analysis only. Prices and company data from Yahoo Finance, economic data from FRED; may be delayed or incomplete. Not investment advice. Labels describe what the data shows; they are not buy or sell instructions.`;
}

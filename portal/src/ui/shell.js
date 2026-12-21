// Shared page chrome: navigation, theme and palette. Every page calls mountShell().
// Pages that draw charts listen for the 'ta-theme' event and redraw.

const NAV = [
  ['today', 'Today', './'],
  ['chart', 'Chart', 'chart.html'],
  ['scan', 'Scanner', 'scan.html'],
  ['lab', 'Lab', 'lab.html'],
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
      </div>
    </details>`;
  const label = () => {
    el.querySelector('[data-pref="theme"]').textContent = isDark() ? 'Light theme' : 'Dark theme';
    el.querySelector('[data-pref="palette"]').textContent = document.documentElement.dataset.palette === 'cb'
      ? 'Standard colours' : 'Colour-blind safe colours';
  };
  label();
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
  if (f) f.textContent = 'Personal analysis only. Data from Yahoo Finance, may be delayed. Not investment advice. Labels describe what the data shows; they are not buy or sell instructions.';
}

// Draws the header before the page first appears. A plain script in <head>, not a
// module: modules run after the first paint, which made the header blink on reload.
// ui/shell.js adds the behaviour (menus, clock, time-zone list) once it loads.
(() => {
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
  const logo = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="25.752" cy="25.752" r="23.752"/><circle cx="52.927" cy="52.927" r="9.073"/></svg>';

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* unavailable */ } },
  };

  function applyPrefs() {
    const root = document.documentElement;
    const theme = store.get('ta-theme');
    if (theme) root.dataset.theme = theme; else delete root.dataset.theme;
    root.dataset.palette = store.get('ta-palette') === 'cb' ? 'cb' : 'std';
  }
  applyPrefs();

  customElements.define('site-header', class extends HTMLElement {
    connectedCallback() {
      if (this.firstElementChild) return;
      const page = this.getAttribute('page');
      this.innerHTML = `
    <a class="brand" href="./" aria-label="Chartroom home">${logo}Chartroom</a>
    <nav class="views" aria-label="Sections">${NAV.map(([id, label, href]) => `<a href="${href}"${id === page ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    <details class="menu prefs">
      <summary aria-label="Display settings">Display</summary>
      <div class="menu-body">
        <button type="button" data-pref="theme"></button>
        <button type="button" data-pref="palette"></button>
      </div>
    </details>
    <div class="zone-line"><span id="tz-note">Times are in <b></b><span></span></span> <label>Time zone <select id="tz-pick"><option></option></select></label></div>`;
      // Last visit's wording, until shell.js works out the current time
      const [place = '…', rest = '', picked = ''] = (store.get('ta-zone-line') || '').split('\n');
      this.querySelector('#tz-note b').textContent = place || '…';
      this.querySelector('#tz-note span').textContent = rest;
      this.querySelector('#tz-pick option').textContent = picked;
    }
  });

  globalThis.chartroom = { store, applyPrefs, logo };
})();

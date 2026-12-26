// Small single-series charts (inline SVG) with a shared hover tooltip.
import { esc } from './shell.js';

/** Column chart. items: [{ label, value, text }]. Negative values hang below the baseline. */
export function columns(title, items) {
  const pts = items.filter((d) => typeof d.value === 'number');
  if (pts.length < 2) return '';
  const W = 300;
  const H = 150;
  const top = 20;
  const bottom = 22;
  const max = Math.max(0, ...pts.map((d) => d.value));
  const min = Math.min(0, ...pts.map((d) => d.value));
  const y = (v) => top + ((max - v) / (max - min || 1)) * (H - top - bottom - (min < 0 ? 12 : 0));
  const step = W / items.length;
  const w = Math.min(34, step - 10);
  const body = items.map((d, i) => {
    const cx = step * (i + 0.5);
    const lab = `<text x="${cx}" y="${H - 5}" class="ax">${esc(d.label)}</text>`;
    if (typeof d.value !== 'number') return `${lab}<text x="${cx}" y="${y(0) - 6}" class="ax">n/a</text>`;
    const y0 = y(0);
    const y1 = y(d.value);
    const h = Math.max(1, Math.abs(y1 - y0));
    const r = Math.min(4, h);
    const x = cx - w / 2;
    const up = d.value >= 0;
    const path = up
      ? `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`
      : `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
    const last = i === items.length - 1 ? `<text x="${cx}" y="${up ? y1 - 6 : y1 + 13}" class="val">${esc(d.text)}</text>` : '';
    return `<g data-tip="${esc(`${d.label}: ${d.text}`)}"><rect x="${step * i}" y="0" width="${step}" height="${H - bottom}" class="hit"/><path d="${path}"/></g>${last}${lab}`;
  }).join('');
  return `<figure class="cols"><figcaption>${esc(title)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${title}: ${pts.map((d) => `${d.label} ${d.text}`).join(', ')}`)}">${body}<line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="base"/></svg></figure>`;
}

/** Line for a [[date, value]] series with a hover readout. */
export function trendLine(rows, fmtValue, name) {
  if (rows.length < 2) return '';
  const W = 260;
  const H = 64;
  const vals = rows.map((r) => r[1]);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const x = (i) => 3 + (i / (rows.length - 1)) * (W - 6);
  const y = (v) => 5 + ((hi - v) / (hi - lo || 1)) * (H - 10);
  const pts = rows.map((r, i) => `${x(i).toFixed(1)},${y(r[1]).toFixed(1)}`).join(' ');
  const step = (W - 6) / (rows.length - 1);
  const hits = rows.map((r, i) => `<rect x="${(x(i) - step / 2).toFixed(1)}" y="0" width="${Math.max(step, 0.5).toFixed(1)}" height="${H}" class="hit" data-tip="${esc(`${r[0]}: ${fmtValue(r[1])}`)}"/>`).join('');
  return `<svg class="tline" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${name}, ${rows[0][0]} ${fmtValue(vals[0])} to ${rows.at(-1)[0]} ${fmtValue(vals.at(-1))}`)}"><polyline points="${pts}"/><circle cx="${x(rows.length - 1)}" cy="${y(vals.at(-1))}" r="3"/>${hits}</svg>`;
}

let tip = null;
/** One tooltip per page for every element with data-tip. */
export function mountTips() {
  if (tip) return;
  tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  document.body.append(tip);
  const show = (e) => {
    const el = e.target.closest?.('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(8, Math.min(e.clientX - w / 2, innerWidth - w - 8))}px`;
    tip.style.top = `${Math.max(8, e.clientY - 38)}px`;
  };
  document.addEventListener('pointermove', show);
  document.addEventListener('pointerdown', show);
  document.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true, capture: true });
}

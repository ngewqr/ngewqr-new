// Yahoo access shared by the data routes. The crumb stays on the server.
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
export const SYMBOL_RE = /^[A-Z0-9.\-^=]{1,15}$/;

export class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

let crumbCache = { crumb: null, cookie: null, exp: 0 };

export async function getCrumb(force = false) {
  if (!force && crumbCache.crumb && crumbCache.exp > Date.now()) return crumbCache;
  const r1 = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' });
  const raw = typeof r1.headers.getSetCookie === 'function' ? r1.headers.getSetCookie() : [r1.headers.get('set-cookie') || ''];
  const cookie = raw.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
  const r2 = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: cookie } });
  const crumb = (await r2.text()).trim();
  if (!r2.ok || !crumb || crumb.includes('<')) throw new Error('Cannot obtain Yahoo crumb');
  crumbCache = { crumb, cookie, exp: Date.now() + 3600_000 };
  return crumbCache;
}

/** GET a Yahoo endpoint that needs a crumb; retries once with a fresh one. */
export async function yahooJson(path, params) {
  for (const force of [false, true]) {
    const { crumb, cookie } = await getCrumb(force);
    const q = new URLSearchParams({ ...params, crumb });
    const res = await fetch(`https://query1.finance.yahoo.com${path}?${q}`, { headers: { 'User-Agent': UA, Cookie: cookie, Accept: 'application/json' } });
    if (res.status === 401 && !force) continue;
    if (res.status === 404) throw new HttpError(404, 'No data for this symbol');
    if (!res.ok) throw new HttpError(502, `Upstream error ${res.status}`);
    return res.json();
  }
  throw new HttpError(502, 'Upstream auth failed');
}

export function symbolParam(url) {
  const s = (url.searchParams.get('symbol') || '').toUpperCase();
  if (!SYMBOL_RE.test(s)) throw new HttpError(400, 'Invalid symbol');
  return s;
}

export function symbolsParam(url, max) {
  const list = [...new Set((url.searchParams.get('symbols') || '').toUpperCase().split(',').filter(Boolean))];
  if (!list.length || list.length > max || !list.every((s) => SYMBOL_RE.test(s))) throw new HttpError(400, `Give 1 to ${max} valid symbols`);
  return list;
}

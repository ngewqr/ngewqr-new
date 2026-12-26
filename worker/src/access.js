// Cloudflare Access login check, shared by the Worker and the Supabase function.
let certs = { team: null, keys: null, exp: 0 };

const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const decode = (s) => JSON.parse(new TextDecoder().decode(bytes(s)));

async function accessKeys(team) {
  if (certs.team === team && certs.exp > Date.now()) return certs.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('certs');
  certs = { team, keys: (await res.json()).keys, exp: Date.now() + 3600_000 };
  return certs.keys;
}

/** Returns the login email, or throws an Error naming the check that failed. */
export async function verifyToken(token, team, aud) {
  if (!team || !aud) throw new Error('not configured');
  const [h, p, s] = String(token || '').split('.');
  if (!h || !p || !s) throw new Error('missing');
  const header = decode(h);
  if (header.alg !== 'RS256') throw new Error('alg');
  const jwk = (await accessKeys(team)).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('kid');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(s), new TextEncoder().encode(`${h}.${p}`))) throw new Error('signature');
  const c = decode(p);
  if (!(c.exp > Date.now() / 1000)) throw new Error('expired');
  if (c.iss !== `https://${team}` || ![c.aud].flat().includes(aud)) throw new Error('claims');
  return typeof c.email === 'string' ? c.email : null;
}

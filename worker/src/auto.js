// Automatic paper trading: what the daily run saved, and its two switches.
// The run itself is a Supabase function (supabase/functions/auto-paper).
import { BadRequest, rpc } from './journal.js';

export async function handleAuto(request, env, user) {
  if (request.method === 'GET') return rpc(env, 'chartroom_auto_get', {});
  const b = await request.json().catch(() => { throw new BadRequest('invalid JSON'); });
  if (b.action !== 'set') throw new BadRequest('unknown action');
  if (b.mode !== undefined && !['strict', 'practice'].includes(b.mode)) throw new BadRequest('invalid mode');
  if (b.enabled !== undefined && typeof b.enabled !== 'boolean') throw new BadRequest('invalid switch');
  await rpc(env, 'chartroom_auto_set', { p_enabled: b.enabled ?? null, p_mode: b.mode ?? null, p_resume: b.resume === true, p_user: user });
  return { ok: true };
}

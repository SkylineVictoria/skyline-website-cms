// attendance-agent (STAFF-ATTENDANCE / SKYLINE-DESKTOP, owner 2026-12-24): the only door for the Skyline desktop app. The computer's own secret comes in
// x-device-token; the database finds the employee from its SHA-256 (hr_att_agent), so the app can never name a person. JSON actions: sync, punch,
// activity, update. A screenshot is a POST of the JPEG itself with its details in the address. Files go to the private bucket in Sydney.
// organisation {address} (from app 1.1.0, before a computer is linked, no secret needed): the name, address and logo of a confirmed address of an active
// organisation, or nothing. leave: the computer moves to another organisation, so its link ends (only while punched out).
// The person is never shown a database message they cannot act on, and tokens are never logged.
import { asPlatform, currentTenant, forTenant } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
const MAX_SHOT = 3 * 1024 * 1024;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const ACTIONS = new Set(['sync', 'punch', 'activity', 'update', 'leave']);

/** The computer's secret says whose computer it is, and so which RTO. The app never names either. */
const ofDevice = async (req: Request): Promise<[string, string] | null> => {
  const token = req.headers.get('x-device-token') ?? '';
  return /^[A-Za-z0-9_-]{43,100}$/.test(token) ? ['device', hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))] : null;
};

/** What an address shows before anything is linked. Unknown, unconfirmed and suspended addresses all get the same empty answer. */
async function organisationAt(text: string): Promise<Response> {
  let address = '';
  try { address = String(JSON.parse(text).address ?? '').trim().toLowerCase(); } catch { /* the empty answer */ }
  if (!/^[a-z0-9]([a-z0-9.-]{0,250}[a-z0-9])?$/.test(address)) return json({ organisation: null });
  const { data, error } = await asPlatform(async () => await createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false, autoRefreshToken: false } }).rpc('rto_by_address', { p_address: address }));
  if (error) return json({ error: 'That did not work. It will be tried again.' }, 503);
  const o = data as { name?: string; address?: string; logo?: string | null } | null;
  return json({ organisation: o?.address === address && o.name ? { name: o.name, address: o.address, logo: o.logo ?? null } : null });
}

Deno.serve(forTenant(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (req.headers.get('x-skyline-ask') === 'organisation') {
    if (Number(req.headers.get('content-length') ?? 0) > 1000) return json({ error: 'Too large.' }, 413);
    const asked = await req.text();
    return asked.length > 1000 ? json({ error: 'Too large.' }, 413) : await organisationAt(asked);
  }
  const token = req.headers.get('x-device-token') ?? '';
  if (!/^[A-Za-z0-9_-]{43,100}$/.test(token)) return json({ error: 'not_linked' }, 401);
  if (!currentTenant()) return json({ error: 'not_linked' }, 401);
  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
  const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  const ask = async (action: string, p: Record<string, unknown>) => {
    const { data, error } = await admin.rpc('hr_att_agent', { p_hash: hash, p_action: action, p });
    if (error) { console.error('attendance-agent', action, error.code); throw Object.assign(new Error(error.message), { mine: error.code === '22023' || error.code === '42501' }); }
    return data as Record<string, unknown>;
  };
  const answer = (d: Record<string, unknown>) => json(d, d.error === 'not_linked' || d.error === 'cancelled' ? 401 : 200);
  try {
    if ((req.headers.get('content-type') ?? '').startsWith('image/jpeg')) {
      if (Number(req.headers.get('content-length') ?? 0) > MAX_SHOT) return json({ error: 'Too large.' }, 413);
      const body = new Uint8Array(await req.arrayBuffer()), q = new URL(req.url).searchParams, num = (k: string) => { const n = Number(q.get(k)); return Number.isFinite(n) ? n : 0; };
      if (body.length > MAX_SHOT) return json({ error: 'Too large.' }, 413);
      if (body.length < 200 || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff) return json({ error: 'Not a picture.' }, 400);
      const slot = await ask('shot', { group: q.get('group'), screen: num('screen'), width: Math.round(num('width')), height: Math.round(num('height')), age: num('age'), bytes: body.length });
      if (!slot.path) return answer(slot);
      const up = await admin.storage.from('staff-screenshots').upload(String(slot.path), body, { contentType: 'image/jpeg', upsert: true });
      if (up.error) return json({ error: 'The picture could not be saved.' }, 503);
      return answer(await ask('shot_stored', { id: slot.id }));
    }
    const text = await req.text();
    if (text.length > 300_000) return json({ error: 'Too large.' }, 413);
    let b: Record<string, unknown> = {};
    try { b = JSON.parse(text) as Record<string, unknown>; } catch { return json({ error: 'Invalid request.' }, 400); }
    const action = String(b.action ?? '');
    if (!ACTIONS.has(action)) return json({ error: 'Unknown action.' }, 400);
    const { action: _drop, ...rest } = b;
    const out = await ask(action, rest);
    if (action === 'update' && out.update) {
      const u = out.update as Record<string, unknown>, link = await admin.storage.from('desktop-app').createSignedUrl(String(u.path), 600);
      if (link.error) return json({ update: null });
      return json({ update: { version: u.version, url: link.data.signedUrl, signature: u.signature, notes: u.notes, date: u.date } });
    }
    return answer(out);
  } catch (e) {
    const err = e as Error & { mine?: boolean };
    return err.mine ? json({ error: 'refused', message: err.message }, 400) : json({ error: 'That did not work. It will be tried again.' }, 503);
  }
}, { find: ofDevice, allowNone: () => true }));

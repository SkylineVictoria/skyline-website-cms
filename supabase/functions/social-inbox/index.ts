// social-inbox (SOCIAL part 6, owner 2026-12-23): sends one reply a person wrote, hides or shows a comment, reads Google reviews (system tick) and takes our answer away, and asks Facebook to tell us about new
// ones. Every action first asks the database as the signed-in person: it checks the switch, the role, testing mode and the words. verify_jwt stays on.
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { accountToken } from '../_shared/social/tokens.ts';
import { runReviews, unanswerReview } from '../_shared/social/google.ts';
import { isServiceCaller } from '../_shared/service-role.ts';
import { hideComment, listen, runReply } from '../_shared/social/inbox.ts';
import { Refused, type Rpc, type Work } from '../_shared/social/work.ts';
import { rtoEnv } from "../_shared/per-rto.ts";
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-tenant-domain', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
type Account = NonNullable<Work['account']>;
Deno.serve(forTenant(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const url = Deno.env.get('SUPABASE_URL') ?? '', auth = req.headers.get('Authorization') ?? '', site = req.headers.get('x-tenant-domain'), env = (n: string) => rtoEnv(n);
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', { global: { headers: { Authorization: auth, ...(site ? { 'x-tenant-domain': site } : {}) } }, auth: { persistSession: false } });
  const rpc: Rpc = (n, a) => admin.rpc(n, a), tokenOf = (a: Account) => accountToken(a, rpc, env, fetch);
  let b: Record<string, unknown> = {}; try { b = JSON.parse((await req.text()).slice(0, 20000)); } catch { return json({ error: 'Invalid request.' }, 400); }
  try {
    if (b.action === 'reviews') { // the system tick
      if (!isServiceCaller(auth, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', url)) return json({ error: 'Worker access only.' }, 403);
      return json({ ok: true, ...await runReviews({ rpc, request: fetch, tokenOf }) });
    }
    if (b.action === 'unreply' && uuid(b.thread)) {
      const q = await caller.rpc('social_review_unreply', { p_id: b.thread }); if (q.error) return json({ error: q.error.message }, q.error.code === '42501' ? 403 : 409);
      const place = (await rpc('social_review_place', { p_id: b.thread })).data as { review: string; account: Account | null } | null; if (!place?.account) return json({ error: 'This account is not connected.' }, 409);
      await unanswerReview(place.review, await tokenOf(place.account), fetch); await rpc('social_review_unreplied', { p_id: b.thread }); return json({ ok: true });
    }
    if (b.action === 'reply' && uuid(b.thread) && uuid(b.key)) {
      const q = await caller.rpc('social_inbox_reply', { p_id: b.thread, p_key: b.key, p_words: String(b.words ?? '') });
      if (q.error) return json({ error: q.error.message }, q.error.code === '42501' ? 403 : 409);
      return json(await runReply(b.key, { rpc, request: fetch, tokenOf }));
    }
    if (b.action === 'hide' && uuid(b.message)) {
      const on = b.on !== false, q = await caller.rpc('social_inbox_hide', { p_message: b.message, p_on: on }); if (q.error) return json({ error: q.error.message }, q.error.code === '42501' ? 403 : 409);
      const place = (await rpc('social_inbox_place', { p_message: b.message })).data as { platform: string; to: string; account: Account | null } | null; if (!place?.account || !place.to) return json({ error: 'This account is not connected.' }, 409);
      await hideComment(place.platform, place.to, on, await tokenOf(place.account), fetch); await rpc('social_inbox_hidden', { p_message: b.message, p_on: on }); return json({ ok: true });
    }
    if (b.action === 'listen') {
      const c = await caller.rpc('social_connection_start', { p_group: 'meta' }); if (c.error) return json({ error: c.error.message }, 403);
      const pages = ((await rpc('social_inbox_pages', { p_connection: c.data })).data as Account[] | null) ?? []; for (const p of pages) await listen(p.externalId, await tokenOf(p), fetch); return json({ ok: true, pages: pages.length });
    }
    return json({ error: 'Unknown action.' }, 400);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  } catch (e) { return json({ error: e instanceof Refused ? e.message : 'The platform did not answer. Try again in a minute.' }, e instanceof Refused ? 409 : 502); }
}));

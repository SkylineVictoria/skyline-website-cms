// social-publish (SOCIAL, owner 2026-12-23): "run" (service role only: the system tick, or Post now) sends the posts that are due; "setup",
// "find" and "check" (an Admin, while Social is on) show which platforms are ready and read the accounts of a sign-in. verify_jwt stays on.
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { oauthConfig, readOAuthCredential } from '../_shared/integrations/oauth.ts';
import { accessToken } from '../_shared/integrations/credentials.ts';
import { socialApps } from '../_shared/integrations/social-oauth.ts';
import { isServiceCaller } from '../_shared/service-role.ts';
import { findAccounts, platformsFor, xOn } from '../_shared/social/platforms.ts';
import { accountToken, keepPageTokens } from '../_shared/social/tokens.ts';
import { Refused, runWork, type Rpc } from '../_shared/social/work.ts';
import { rtoEnv } from "../_shared/per-rto.ts";
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-tenant-domain', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
// rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
Deno.serve(forTenant(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const url = Deno.env.get('SUPABASE_URL') ?? '', service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', auth = req.headers.get('Authorization') ?? '', env = (n: string) => rtoEnv(n);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const rpc: Rpc = (n, a) => admin.rpc(n, a), files = admin.storage.from('social-media');
  let b: Record<string, unknown> = {}; try { b = JSON.parse((await req.text()).slice(0, 5000)); } catch { return json({ error: 'Invalid request.' }, 400); }
  try {
    if (b.action === 'run') {
      if (!isServiceCaller(auth, service, url)) return json({ error: 'Worker access only.' }, 403);
      const results = await runWork({ rpc, request: fetch, platforms: platformsFor(env), tokenOf: (w) => accountToken(w.account!, rpc, env, fetch),
        fileUrl: async (p) => { const r = await files.createSignedUrl(p, 600); if (r.error) throw Error('The file could not be read.'); return r.data.signedUrl; },
        file: async (p) => { const r = await files.download(p); if (r.error) throw Error('The file could not be read.'); return r.data; } });
      return json({ ok: true, results });
    }
    const site = req.headers.get('x-tenant-domain');
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', { global: { headers: { Authorization: auth, ...(site ? { 'x-tenant-domain': site } : {}) } }, auth: { persistSession: false } });
    const state = (await caller.rpc('social_state')).data as { on?: boolean; role?: string } | null;
    // rule-policy: security social 2026-12-23 owner (SOCIAL): only an Admin connects accounts, and only while the module is on; no configurable value.
    if (!state?.on || state.role !== 'admin') return json({ error: 'Only an Admin can do this.' }, 403);
    if (b.action === 'setup') return json({ ready: Object.keys(socialApps).filter((p) => { try { return (p !== 'social_x' || xOn(env)) && !!oauthConfig(p, env); } catch { return false; } }).map((p) => p.slice(7)) });
    if (b.action === 'find' || b.action === 'check') {
      const group = String(b.group ?? ''), provider = `social_${group}`; if (!socialApps[provider] || (group === 'x' && !xOn(env))) return json({ error: 'Unknown platform.' }, 400);
      const id = await caller.rpc('social_connection_start', { p_group: group }); if (id.error) return json({ error: id.error.message }, 403);
      const c = (await admin.from('integration_connections').select('id,connector_id,updated_at').eq('id', id.data).single()).data!;
      if (!(await readOAuthCredential(c.id, rpc)).token) return json({ error: 'Not connected yet.' }, 409);
      try {
        const found = await findAccounts(provider, (await accessToken(c, rpc, env, fetch)).token, fetch);
        if (!found.length) return json({ error: 'No page or business account was found for this sign-in. Choose the page when you connect.' }, 409);
        if (provider === 'social_meta') await keepPageTokens(c.id, Object.fromEntries(found.map((f) => [f.id, f.token!])), rpc);
        const saved = await rpc('social_accounts_found', { p_connection: c.id, p_accounts: found.map((f) => ({ platform: f.platform, id: f.id, name: f.name, link: f.link })) }); if (saved.error) throw Error('save_failed');
        return json({ ok: true, found: found.length });
      // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
      } catch (e) { return json({ error: e instanceof Refused ? e.message : e instanceof Error && e.message === 'oauth_reconnect_required' ? 'Connect this account again.' : 'The platform did not answer. Try again in a minute.' }, 409); }
    }
    return json({ error: 'Unknown action.' }, 400);
  } catch { return json({ error: 'That did not work. Please try again.' }, 500); }
}));

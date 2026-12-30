// social-insights (SOCIAL part 9, owner 2026-12-23): reads the likes, comments, shares and views of posts that are out. Service role only (the system
// tick). It writes nothing on a platform. verify_jwt stays on.
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { isServiceCaller } from '../_shared/service-role.ts';
import { runInsights } from '../_shared/social/insights.ts';
import { accountToken } from '../_shared/social/tokens.ts';
import type { Rpc } from '../_shared/social/work.ts';
import { rtoEnv } from "../_shared/per-rto.ts";
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
Deno.serve(forTenant(async (req: Request) => {
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const url = Deno.env.get('SUPABASE_URL') ?? '', service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!isServiceCaller(req.headers.get('Authorization') ?? '', service, url)) return json({ error: 'Worker access only.' }, 403);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } }), rpc: Rpc = (n, a) => admin.rpc(n, a);
  try { return json({ ok: true, ...await runInsights({ rpc, request: fetch, tokenOf: (a) => accountToken(a, rpc, (n) => rtoEnv(n), fetch) }) }); } catch { return json({ error: 'That did not work.' }, 500); }
}));

// social-webhook (SOCIAL part 6, owner 2026-12-23): Meta tells us here about new comments and private messages. Public (Meta cannot sign in): every
// call must carry Meta's signature over the exact bytes, made with our app secret (EF_SOCIAL_META_CLIENT_SECRET); without it nothing is read. The
// first check of the address uses EF_SOCIAL_META_WEBHOOK_TOKEN. While Social is off the check is refused and nothing is saved.
import { asPlatform, asTenant, forTenant, socialOwners } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { accountToken } from '../_shared/social/tokens.ts';
import { fillNames, readMeta, signedByMeta } from '../_shared/social/inbox.ts';
import type { Rpc } from '../_shared/social/work.ts';
import { rtoEnv } from "../_shared/per-rto.ts";
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const LIMIT = 1048576;
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const answer = (words: string, status: number) => new Response(words, { status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
Deno.serve(forTenant(async (req: Request) => {
  const env = (n: string) => rtoEnv(n), rpc: Rpc = (n, a) => createClient(env('SUPABASE_URL') ?? '', env('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false, autoRefreshToken: false } }).rpc(n, a);
  try {
    if (req.method === 'GET') {
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      const q = new URL(req.url).searchParams, mine = env('EF_SOCIAL_META_WEBHOOK_TOKEN') ?? '';
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      if (q.get('hub.mode') !== 'subscribe' || mine.length < 16 || q.get('hub.verify_token') !== mine || !/^[\w-]{1,200}$/.test(q.get('hub.challenge') ?? '')) return answer('refused', 403);
      return (await asPlatform(async () => await rpc('social_any_on', {}))).data === true ? answer(q.get('hub.challenge')!, 200) : answer('off', 403);
    }
    if (req.method !== 'POST') return answer('refused', 405);
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    if (Number(req.headers.get('content-length') ?? 0) > LIMIT) return answer('too large', 413);
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    const raw = new Uint8Array(await req.arrayBuffer()); if (raw.length > LIMIT) return answer('too large', 413);
    if (!await signedByMeta(raw, req.headers.get('x-hub-signature-256'), env('EF_SOCIAL_META_CLIENT_SECRET') ?? '')) return answer('refused', 401);
    let body: unknown; try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return answer('refused', 400); }
    const events = readMeta(body); if (!events.length) return answer('ok', 200);
    // One message from Meta can be about pages of several RTOs: each RTO's part is saved on its own. Our own list says whose page it is.
    const owners = await socialOwners([...new Set(events.map((e) => e.account))]);
    for (const tenant of new Set(owners.map((o) => o.tenant_id))) {
      const pages = new Set(owners.filter((o) => o.tenant_id === tenant).map((o) => o.external_id)), theirs = events.filter((e) => pages.has(e.account));
      const kept = await asTenant(tenant, async () => {
        // an error here makes Meta send it again later; saving twice changes nothing
        const saved = await rpc('social_inbox_receive', { p: theirs }); if (saved.error) return false;
        const names = (saved.data as { names?: Parameters<typeof fillNames>[0] }).names ?? [];
        if (names.length) { const work = fillNames(names, { rpc, request: fetch, tokenOf: (a) => accountToken(a, rpc, env, fetch) }); if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work); else await work; }
        return true;
      });
      if (!kept) return answer('try again', 503);
    }
    return answer('ok', 200);
  } catch { return answer('try again', 503); }
}, { allowNone: () => true }));

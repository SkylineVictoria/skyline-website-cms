// social-maker (SOCIAL part 10, owner 2026-12-23): AI writes the words of a post, or two replies for a person to choose from. The database is asked first
// as the signed-in person: the switch, the role, 100 uses a day, and what may be sent (no student names, emails or phone numbers). Nothing is saved or
// sent here. verify_jwt stays on. OpenAI is asked not to keep the request.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { runArticle, runMaker, type AskAi, type Context, type Input } from '../_shared/social/maker.ts';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-tenant-domain', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const KEPT = 'AI could not help this time. Your own words are kept.';
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const env = (n: string) => Deno.env.get(n) ?? '', site = req.headers.get('x-tenant-domain');
  let b: Record<string, unknown> = {}; try { b = JSON.parse((await req.text()).slice(0, 20000)); } catch { return json({ error: 'Invalid request.' }, 400); }
  // WEBSITE-CMS-4: 'article' drafts a website article; the database treats it as an all-year library request (same role, same daily limit, same word check).
  // rule-policy: technical website-cms-4 2027-01-02 owner (WEBSITE-CMS-4): the article draft uses the Social team's access, limit and word check; no configurable value.
  const asked = String(b.action ?? ''), article = asked === 'article', action = (article ? 'library' : asked) as Input['action']; if (!['make', 'change', 'rewrite', 'library', 'replies'].includes(action)) return json({ error: 'Unknown action.' }, 400);
  if (action === 'replies' && !/^[0-9a-f-]{36}$/i.test(String(b.thread ?? ''))) return json({ error: 'Invalid request.' }, 400);
  const caller = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '', ...(site ? { 'x-tenant-domain': site } : {}) } }, auth: { persistSession: false } });
  const thread = action === 'replies' ? String(b.thread) : null, words = b.words && typeof b.words === 'object' && !Array.isArray(b.words) ? b.words : {};
  const start = await caller.rpc('social_ai_start', { p: { action, words, courseId: typeof b.courseId === 'string' ? b.courseId : null, thread } });
  if (start.error) return json({ error: start.error.message }, start.error.code === '42501' ? 403 : start.error.code === '54000' ? 429 : 409);
  const c = start.data as Context, key = env('OPENAI_API_KEY'); if (!key && !c.talk.visa) return json({ error: 'AI is not set up yet. Your own words are kept.' }, 503);
  const ask: AskAi = async (instructions, input, name, schema) => {
    const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      body: JSON.stringify({ model: env('EF_SOCIAL_MODEL').trim() || 'gpt-4.1-mini', store: false, instructions, input, text: { format: { type: 'json_schema', name, strict: true, schema } } }) });
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    if (!r.ok) { await r.body?.cancel(); throw Error(`model ${r.status}`); }
    const o = await r.json() as { output?: { content?: { type?: string; text?: string }[] }[] }, t = o.output?.flatMap((x) => x.content ?? []).find((x) => x.type === 'output_text')?.text ?? ''; try { return JSON.parse(t); } catch { return null; }
  };
  try {
    if (article) { const made = await runArticle(c, ask, async (w) => { const r = await caller.rpc('social_ai_check', { p_words: w, p_thread: null }); if (r.error) throw Error('check_failed'); return r.data as string | null; }); return 'error' in made ? json(made, 422) : json({ ...made, left: c.left }); }
    const out = await runMaker({ action, how: String(b.how ?? '') }, c, ask, async (w) => { const r = await caller.rpc('social_ai_check', { p_words: w, p_thread: thread }); if (r.error) throw Error('check_failed'); return r.data as string | null; });
    return 'error' in out ? json(out, 422) : json({ ...out, left: c.left });
  } catch { return json({ error: KEPT }, 502); }
});

// social-maker (SOCIAL part 10, owner 2026-12-23): AI writes the words of a post, or two replies for a person to choose from. The database is asked first
// as the signed-in person: the switch, the role, 100 uses a day, and what may be sent (no student names, emails or phone numbers). Nothing is saved or
// sent here. verify_jwt stays on. OpenAI is asked not to keep the request.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { runMaker, type AskAi, type Context, type Input } from '../_shared/social/maker.ts';
import { writeBlog, type BlogContext } from '../_shared/social/blog.ts';
import { generateMotion } from "../_shared/social/motion.ts";
import { generateVisual, isScene } from '../_shared/social/visual.ts';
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
  const caller = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '', ...(site ? { 'x-tenant-domain': site } : {}) } }, auth: { persistSession: false } });
  if (b.action === 'motion') {
    if (!isScene(b.scene)) return json({ error: 'Choose a video scene.' }, 400);
    const key = env('EF_SOCIAL_VIDEO_API_KEY'), model = env('EF_SOCIAL_VIDEO_MODEL').trim();
    if (!key || !model) return json({ error: 'AI video is not configured.' }, 503);
    const reserved = await caller.rpc('social_motion_reserve');
    if (reserved.error) return json({ error: reserved.error.message }, reserved.error.code === '54000' ? 429 : 403);
    try { return json({ video: await generateMotion(b.scene, key, model) }); }
    catch { return json({ error: 'AI could not create this clip. Your existing media is kept.' }, 502); }
  }
  if (b.action === 'visual') {
    if (!isScene(b.scene)) return json({ error: 'Choose a background.' }, 400);
    const key = env('OPENAI_API_KEY'), model = env('EF_SOCIAL_IMAGE_MODEL').trim();
    if (!key || !model) return json({ error: 'AI images are not configured.' }, 503);
    const reserved = await caller.rpc('social_image_reserve');
    if (reserved.error) return json({ error: reserved.error.message }, reserved.error.code === '54000' ? 429 : 403);
    try { return json({ image: await generateVisual(b.scene, key, model) }); }
    catch { return json({ error: 'AI could not create this background. Your existing media is kept.' }, 502); }
  }
  const ask: AskAi = async (instructions, input, name, schema) => {
    const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${env('OPENAI_API_KEY')}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      body: JSON.stringify({ model: env('EF_SOCIAL_MODEL').trim() || 'gpt-4.1-mini', store: false, instructions, input, text: { format: { type: 'json_schema', name, strict: true, schema } } }) });
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    if (!r.ok) { await r.body?.cancel(); throw Error(`model ${r.status}`); }
    const o = await r.json() as { output?: { content?: { type?: string; text?: string }[] }[] }, t = o.output?.flatMap((x) => x.content ?? []).find((x) => x.type === 'output_text')?.text ?? ''; try { return JSON.parse(t); } catch { return null; }
  };
  if (b.action === 'blog') {
    if (!env('OPENAI_API_KEY')) return json({ error: 'AI is not set up yet.' }, 503);
    const start = await caller.rpc('cms_blog_context', { p_topic: typeof b.topic === 'string' ? b.topic : '', p_page: typeof b.pageId === 'string' ? b.pageId : null });
    if (start.error) return json({ error: start.error.message }, start.error.code === '54000' ? 429 : 403);
    try {
      const draft = await writeBlog(start.data as BlogContext, ask, async (words) => {
        const r = await caller.rpc('social_ai_check', { p_words: words });
        if (r.error) throw Error('check_failed');
        return r.data as string | null;
      });
      return json({ draft, links: [...start.data.links, ...start.data.courses] });
    } catch { return json({ error: 'AI could not create a compliant blog. Your draft is kept.' }, 422); }
  }
  const action = String(b.action ?? '') as Input['action']; if (!['make', 'change', 'rewrite', 'library', 'replies'].includes(action)) return json({ error: 'Unknown action.' }, 400);
  if (action === 'replies' && !/^[0-9a-f-]{36}$/i.test(String(b.thread ?? ''))) return json({ error: 'Invalid request.' }, 400);
  const thread = action === 'replies' ? String(b.thread) : null, words = b.words && typeof b.words === 'object' && !Array.isArray(b.words) ? b.words : {};
  const start = await caller.rpc('social_ai_start', { p: { action, words, courseId: typeof b.courseId === 'string' ? b.courseId : null, thread } });
  if (start.error) return json({ error: start.error.message }, start.error.code === '42501' ? 403 : start.error.code === '54000' ? 429 : 409);
  const c = start.data as Context, key = env('OPENAI_API_KEY'); if (!key && !c.talk.visa) return json({ error: 'AI is not set up yet. Your own words are kept.' }, 503);
  try {
    const out = await runMaker({ action, how: String(b.how ?? '') }, c, ask, async (w) => { const r = await caller.rpc('social_ai_check', { p_words: w, p_thread: thread }); if (r.error) throw Error('check_failed'); return r.data as string | null; });
    return 'error' in out ? json(out, 422) : json({ ...out, left: c.left });
  } catch { return json({ error: KEPT }, 502); }
});

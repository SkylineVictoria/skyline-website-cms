// SOCIAL part 9: the numbers of a post that is out: likes, comments, shares and views. Reading only. Meta retires "impressions" and Page reach,
// so they are not used (developers.facebook.com, read 2026-12-24).
import { GRAPH } from '../integrations/social-oauth.ts';
import { call, Refused, type Rpc, type Work } from './work.ts';
export type Ask = { target: string; platform: string; id: string; account: Work['account'] };
export type Numbers = { likes: number | null; comments: number | null; shares: number | null; views: number | null };
type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}), num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const total = (v: unknown) => num(obj(obj(v).summary).total_count);
export async function readNumbers(platform: string, id: string, token: string, request: typeof fetch): Promise<Numbers> {
  const init = { headers: { Authorization: `Bearer ${token}` } }, at = `${GRAPH}/${encodeURIComponent(id)}`;
  if (platform === 'facebook') {
    // a post is called page_post; a video or Reel has one number and no "shares"
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    const post = id.includes('_'), b = (await call(request, `${at}?fields=${post ? 'reactions' : 'likes'}.limit(0).summary(total_count),comments.limit(0).summary(total_count)${post ? ',shares' : ''}`, init, 'Facebook', 15000)).body;
    return { likes: total(b.reactions ?? b.likes), comments: total(b.comments), shares: post ? num(obj(b.shares).count) ?? 0 : null, views: null };
  }
  const b = (await call(request, `${at}?fields=like_count,comments_count`, init, 'Instagram', 15000)).body, out: Numbers = { likes: num(b.like_count), comments: num(b.comments_count), shares: null, views: null };
  try { for (const m of (await call(request, `${at}/insights?metric=views,shares`, init, 'Instagram', 15000)).body.data as Row[]) { const v = num(obj((m.values as Row[] | undefined)?.[0]).value); if (m.name === 'views') out.views = v; if (m.name === 'shares') out.shares = v; } } catch { /* the first two numbers still count */ }
  return out;
}
export async function runInsights(d: { rpc: Rpc; request: typeof fetch; tokenOf: (a: NonNullable<Work['account']>) => Promise<string> }): Promise<{ asked: number; saved: number }> {
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const q = await d.rpc('social_insights_claim', { p_limit: 40 }); if (q.error) throw Error('queue_unavailable');
  const rows = (q.data as Ask[]) ?? []; let saved = 0;
  for (let i = 0; i < rows.length; i += 5) await Promise.all(rows.slice(i, i + 5).map(async (r) => {
    try { const n = await readNumbers(r.platform, r.id, await d.tokenOf(r.account!), d.request); await d.rpc('social_insights_save', { p_target: r.target, p_likes: n.likes, p_comments: n.comments, p_shares: n.shares, p_views: n.views }); saved++; }
    catch (e) { if (e instanceof Refused && e.reconnect && r.account) await d.rpc('social_account_problem', { p_account: r.account.id, p_error: e.message }); /* asked again tomorrow */ } }));
  return { asked: rows.length, saved };
}

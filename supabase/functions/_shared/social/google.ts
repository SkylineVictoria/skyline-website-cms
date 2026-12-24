// SOCIAL part 11: Google Business Profile: posts, reviews, one public answer. Official docs read 2026-12-24: posts and reviews are API v4
// (mybusiness.googleapis.com), accounts and locations v1. A post takes one picture and one button; an answer is one text that can be replaced.
import { call, Refused, Stopped, type Platform, type Rpc, type Work } from './work.ts';
import type { Found } from './meta.ts';
const V4 = 'https://mybusiness.googleapis.com/v4', name = 'Google';
type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}), list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(obj) : []), str = (v: unknown): string => (typeof v === 'string' ? v : '');
const head = (token: string, json = false) => ({ Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) });

export const google: Platform = async (w, t) => {
  if (w.media && w.media.kind !== 'image') throw new Refused('Google Business takes a picture, not a video.');
  const file = w.media ? await t.fileUrl() : ''; if (!await t.go()) throw new Stopped();
  const r = (await call(t.request, `${V4}/${w.account!.externalId}/localPosts`, { method: 'POST', headers: head(t.token, true), body: JSON.stringify({ languageCode: 'en-AU', topicType: 'STANDARD', summary: w.text, ...(w.link ? { callToAction: { actionType: 'LEARN_MORE', url: w.link } } : {}), ...(file ? { media: [{ mediaFormat: 'PHOTO', sourceUrl: file }] } : {}) }) }, name, 60000)).body;
  const id = str(r.name); if (!id) throw Error('Google gave no answer we know.');
  if (r.state === 'REJECTED') throw new Refused('Google did not accept this post. Look at it in Google Business.');
  return { id, url: str(r.searchUrl) || undefined, note: [r.state === 'PROCESSING' ? 'Google is checking it. It shows soon.' : '', w.firstComment ? 'Google has no comments, so the first comment was left out.' : ''].filter(Boolean).join(' ') || undefined };
};
/** The places (locations) this sign-in may use, with the page where people write a review. */
export async function googleAccounts(token: string, request: typeof fetch): Promise<Found[]> {
  const out: Found[] = [], accounts = list((await call(request, 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20', { headers: head(token) }, name)).body.accounts);
  for (const a of accounts.slice(0, 5)) {
    const id = str(a.name); if (!/^accounts\/\d+$/.test(id)) continue;
    for (const l of list((await call(request, `https://mybusinessbusinessinformation.googleapis.com/v1/${id}/locations?readMask=name,title,metadata&pageSize=50`, { headers: head(token) }, name)).body.locations)) {
      const link = str(obj(l.metadata).newReviewUri); if (/^locations\/\d+$/.test(str(l.name)) && !out.some((f) => f.id.endsWith(`/${str(l.name)}`))) out.push({ platform: 'google', id: `${id}/${str(l.name)}`, name: str(l.title) || 'Google Business', ...(/^https:\/\//.test(link) ? { link } : {}) }); } }
  return out.slice(0, 20);
}
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
export type Review = { id: string; name: string; stars: number; words: string; at: string; reply?: { words: string; at: string; state: string } };
/** The newest 200 reviews. complete = that is all of them, so one we know that is missing was deleted on Google. */
export async function readReviews(place: string, token: string, request: typeof fetch): Promise<{ average: number | null; total: number | null; complete: boolean; rows: Review[] }> {
  let next = '', average: number | null = null, total: number | null = null; const rows: Review[] = [];
  for (let i = 0; i < 4; i++) {
    const b = (await call(request, `${V4}/${place}/reviews?${new URLSearchParams({ pageSize: '50', orderBy: 'updateTime desc', ...(next ? { pageToken: next } : {}) })}`, { headers: head(token) }, name)).body;
    if (i === 0) { average = typeof b.averageRating === 'number' ? b.averageRating : null; total = typeof b.totalReviewCount === 'number' ? b.totalReviewCount : null; }
    for (const r of list(b.reviews)) { const who = obj(r.reviewer), p = obj(r.reviewReply), stars = STARS[str(r.starRating)]; if (!str(r.name) || !stars) continue;
      rows.push({ id: str(r.name), name: who.isAnonymous === true ? '' : str(who.displayName), stars, words: str(r.comment), at: str(r.updateTime) || str(r.createTime), ...(str(p.comment) ? { reply: { words: str(p.comment), at: str(p.updateTime) || new Date().toISOString(), state: str(p.reviewReplyState) } } : {}) }); }
    next = str(b.nextPageToken); if (!next) return { average, total, complete: true, rows };
  }
  return { average, total, complete: false, rows };
}
const REVIEW = /^accounts\/\d+\/locations\/\d+\/reviews\/[\w-]+$/;
const at = (review: string) => { if (!REVIEW.test(review)) throw new Refused('This review was not found.'); return `${V4}/${review}/reply`; };
/** Google keeps one answer for a review: writing again replaces it. */
export async function answerReview(review: string, words: string, token: string, request: typeof fetch): Promise<string> { await call(request, at(review), { method: 'PUT', headers: head(token, true), body: JSON.stringify({ comment: words }) }, name); return `${review}/reply`; }
export async function unanswerReview(review: string, token: string, request: typeof fetch): Promise<void> { await call(request, at(review), { method: 'DELETE', headers: head(token) }, name); }
export async function runReviews(d: { rpc: Rpc; request: typeof fetch; tokenOf: (a: NonNullable<Work['account']>) => Promise<string> }): Promise<{ places: number; news: number }> {
  const q = await d.rpc('social_reviews_claim', {}); if (q.error) throw Error('queue_unavailable'); const places = (q.data as NonNullable<Work['account']>[]) ?? []; let news = 0;
  for (const a of places) try { const r = await d.rpc('social_reviews_save', { p_account: a.id, p: await readReviews(a.externalId, await d.tokenOf(a), d.request) }); if (r.error) throw Error('save_failed'); news += Number(r.data) || 0; }
    catch (e) { if (e instanceof Refused && e.reconnect) await d.rpc('social_account_problem', { p_account: a.id, p_error: e.message }); /* asked again in half an hour */ }
  return { places: places.length, news };
}

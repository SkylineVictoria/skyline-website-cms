// SOCIAL: Facebook Page and Instagram through Meta's Graph API.
import { GRAPH } from '../integrations/social-oauth.ts';
import { call, Later, Refused, Stopped, type Platform, type Tools, type Work } from './work.ts';

const form = (t: Tools, fields: Record<string, string>): RequestInit => ({ method: 'POST', headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });
const get = (t: Tools): RequestInit => ({ headers: { Authorization: `Bearer ${t.token}` } });
const must = (v: unknown, name: string): string => { if (typeof v !== 'string' || !v) throw Error(`${name} gave no answer we know.`); return v; };
/** The first comment comes after the post; when it fails the post is still out, and we say so. */
async function comment(w: Work, t: Tools, id: string, name: string): Promise<string | undefined> {
  if (!w.firstComment) return undefined;
  try { await call(t.request, `${GRAPH}/${id}/comments`, form(t, { message: w.firstComment }), name); return undefined; } catch { return 'It is out, but the first comment did not go. Add it on the page.'; }
}
async function address(t: Tools, id: string, field: string): Promise<string | undefined> {
  try { const u = (await call(t.request, `${GRAPH}/${id}?fields=${field}`, get(t), 'Meta', 10000)).body[field]; return typeof u === 'string' ? u : undefined; } catch { return undefined; }
}

export const facebook: Platform = async (w, t) => {
  const page = w.account!.externalId, name = 'Facebook';
  if (w.kind === 'carousel') {
    const fields: Record<string, string> = { message: w.text };
    for (const [i, slide] of w.slides!.entries()) {
      // Upload unpublished photos only before the lease-protected send.
      const r = await call(t.request, `${GRAPH}/${page}/photos`, form(t, { url: await t.fileUrl(slide.path), published: 'false', alt_text_custom: slide.alt }), name, 10000);
      fields[`attached_media[${i}]`] = JSON.stringify({ media_fbid: must(r.body.id, name) });
    }
    if (!await t.go()) throw new Stopped();
    const id = must((await call(t.request, `${GRAPH}/${page}/feed`, form(t, fields), name)).body.id, name);
    return { id, url: await address(t, id, 'permalink_url') ?? `https://www.facebook.com/${id}`, note: await comment(w, t, id, name) };
  }
  if (w.media?.kind === 'video' && w.kind === 'short') {
    // a Reel: open the upload, let Facebook fetch the file (nothing is out yet), then publish
    let id = w.container;
    if (!id) {
      const s = (await call(t.request, `${GRAPH}/${page}/video_reels`, form(t, { upload_phase: 'start' }), name)).body; id = must(s.video_id, name);
      await call(t.request, must(s.upload_url, name), { method: 'POST', headers: { Authorization: `OAuth ${t.token}`, file_url: await t.fileUrl() } }, name, 60000);
    }
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    const st = (await call(t.request, `${GRAPH}/${id}?fields=status`, get(t), name)).body.status as { video_status?: string; uploading_phase?: { status?: string } } | undefined;
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    if (st?.video_status === 'error') throw new Refused('Facebook could not read the video.');
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    if (st?.uploading_phase?.status !== 'complete') throw new Later('Facebook is getting the video ready.', 30, id);
    if (!await t.go(id)) throw new Stopped();
    await call(t.request, `${GRAPH}/${page}/video_reels`, form(t, { upload_phase: 'finish', video_id: id, video_state: 'PUBLISHED', description: w.text, title: w.title }), name, 60000);
    return { id, url: `https://www.facebook.com/reel/${id}`, note: await comment(w, t, id, name) };
  }
  const file = w.media ? await t.fileUrl() : '';
  if (!await t.go()) throw new Stopped();
  const r = !w.media ? await call(t.request, `${GRAPH}/${page}/feed`, form(t, { message: w.text, ...(w.link ? { link: w.link } : {}) }), name)
    : w.media.kind === 'image' ? await call(t.request, `${GRAPH}/${page}/photos`, form(t, { url: file, message: w.text, alt_text_custom: w.alt }), name, 60000)
    : await call(t.request, `${GRAPH}/${page}/videos`, form(t, { file_url: file, description: w.text, title: w.title }), name, 90000);
  const id = must(r.body.post_id ?? r.body.id, name);
  return { id, url: await address(t, id, 'permalink_url') ?? `https://www.facebook.com/${id}`, note: await comment(w, t, id, name) };
};

export const instagram: Platform = async (w, t) => {
  const me = w.account!.externalId, name = 'Instagram'; if (!w.media) throw new Refused('Instagram needs a picture or a video.');
  let box = w.container;
  if (!box) {
    if (w.kind === 'carousel') {
      const children: string[] = [];
      for (const slide of w.slides!) {
        children.push(must((await call(t.request, `${GRAPH}/${me}/media`, form(t, { image_url: await t.fileUrl(slide.path), is_carousel_item: 'true', alt_text: slide.alt }), name, 10000)).body.id, name));
      }
      box = must((await call(t.request, `${GRAPH}/${me}/media`, form(t, { media_type: 'CAROUSEL', children: children.join(','), caption: w.text }), name, 15000)).body.id, name);
    } else {
    const file = await t.fileUrl();
    box = must((await call(t.request, `${GRAPH}/${me}/media`, form(t, w.media.kind === 'image' ? { image_url: file, caption: w.text, alt_text: w.alt } : { media_type: 'REELS', video_url: file, caption: w.text, share_to_feed: 'true' }), name, 60000)).body.id, name);
    }
  }
  for (let i = 0; ; i++) {
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    const s = (await call(t.request, `${GRAPH}/${box}?fields=status_code,status`, get(t), name)).body;
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    if (s.status_code === 'FINISHED') break;
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    if (s.status_code === 'PUBLISHED') throw new Refused('Instagram says this is already out. Look at the page.');
    // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Refused(`Instagram could not use the ${w.media.kind === 'image' ? 'picture' : 'video'}.`);
    if (i >= 3) throw new Later('Instagram is getting it ready.', 30, box);
    await t.wait(3000);
  }
  if (!await t.go(box)) throw new Stopped();
  const id = must((await call(t.request, `${GRAPH}/${me}/media_publish`, form(t, { creation_id: box }), name, 60000)).body.id, name);
  return { id, url: await address(t, id, 'permalink'), note: await comment(w, t, id, name) };
};

export type Found = { platform: string; id: string; name: string; token?: string; link?: string };
/** The Pages this sign-in may use, and the Instagram account joined to each. */
export async function metaAccounts(token: string, request: typeof fetch): Promise<Found[]> {
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const r = await call(request, `${GRAPH}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=25`, { headers: { Authorization: `Bearer ${token}` } }, 'Facebook');
  return ((r.body.data as { id: string; name: string; access_token?: string; instagram_business_account?: { id: string; username?: string } }[]) ?? []).filter((p) => p.access_token).slice(0, 15).flatMap((p) => [
    { platform: 'facebook', id: p.id, name: p.name, token: p.access_token }, ...(p.instagram_business_account ? [{ platform: 'instagram', id: p.instagram_business_account.id, name: `@${p.instagram_business_account.username ?? p.name}`, token: p.access_token }] : [])]);
}

// SOCIAL part 12: Threads, LinkedIn, TikTok (a draft in the app), YouTube and X. Official docs read 2026-12-24. The same promise everywhere: all that
// happens before "go" leaves nothing in public; after "go" there is one send, and without a clear answer nobody sends it again by itself.
import { call, Later, Refused, Stopped, type Platform, type Tools, type Work } from './work.ts';
import type { Found } from './meta.ts';
type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}), list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(obj) : []), str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const must = (v: unknown, name: string): string => { const s = str(v); if (!s) throw Error(`${name} gave no answer we know.`); return s; };
const auth = (token: string, more: Record<string, string> = {}) => ({ Authorization: `Bearer ${token}`, ...more }), JSON_ = { 'Content-Type': 'application/json' };
const NO_COMMENT = 'It is out, but the first comment did not go. Add it on the page.';
/** Sends the bytes of a file to an address the platform gave us. Nothing is public yet. */
async function put(t: Tools, url: string, body: Blob, headers: Record<string, string>, name: string, method = 'PUT'): Promise<Headers> {
  if (!/^https:\/\//.test(url)) throw Error(`${name} gave no answer we know.`);
  const r = await t.request(url, { method, headers, body, signal: AbortSignal.timeout(110000) }); await r.body?.cancel();
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (!r.ok) { if (r.status >= 500) throw Error(`${name} did not answer (${r.status}).`); throw new Refused(`${name} did not take the file (${r.status}).`); } return r.headers;
}

const TH = 'https://graph.threads.net/v1.0';
const thForm = (t: Tools, f: Record<string, string>): RequestInit => ({ method: 'POST', headers: auth(t.token, { 'Content-Type': 'application/x-www-form-urlencoded' }), body: new URLSearchParams(f) });
async function thReady(t: Tools, box: string): Promise<void> {
  for (let i = 0; ; i++) {
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    const s = (await call(t.request, `${TH}/${box}?fields=status,error_message`, { headers: auth(t.token) }, 'Threads')).body;
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    if (s.status === 'FINISHED') return; if (s.status === 'PUBLISHED') throw new Refused('Threads says this is already out. Look at the page.');
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    if (s.status === 'ERROR' || s.status === 'EXPIRED') throw new Refused('Threads could not use this post.');
    if (i >= 3) throw new Later('Threads is getting it ready.', 30, box); await t.wait(3000); }
}
export const threads: Platform = async (w, t) => {
  const me = w.account!.externalId, name = 'Threads'; let box = w.container;
  if (!box) { const file = w.media ? await t.fileUrl() : '';
    box = must((await call(t.request, `${TH}/${me}/threads`, thForm(t, { text: w.text, ...(!w.media ? { media_type: 'TEXT', ...(w.link ? { link_attachment: w.link } : {}) } : w.media.kind === 'image' ? { media_type: 'IMAGE', image_url: file, alt_text: w.alt.slice(0, 1000) } : { media_type: 'VIDEO', video_url: file, alt_text: w.alt.slice(0, 1000) }) }), name, 60000)).body.id, name); }
  await thReady(t, box); if (!await t.go(box)) throw new Stopped();
  const id = must((await call(t.request, `${TH}/${me}/threads_publish`, thForm(t, { creation_id: box }), name, 60000)).body.id, name); let url: string | undefined, note: string | undefined;
  try { url = str((await call(t.request, `${TH}/${id}?fields=permalink`, { headers: auth(t.token) }, name, 10000)).body.permalink) || undefined; } catch { /* the post is out */ }
  if (w.firstComment) try { const c = must((await call(t.request, `${TH}/${me}/threads`, thForm(t, { media_type: 'TEXT', text: w.firstComment.slice(0, 500), reply_to_id: id }), name)).body.id, name); await thReady(t, c); await call(t.request, `${TH}/${me}/threads_publish`, thForm(t, { creation_id: c }), name); } catch { note = NO_COMMENT; }
  return { id, url, note };
};

const LI = 'https://api.linkedin.com/rest';
export const LINKEDIN_VERSION = '202611';
const li = (token: string, more: Record<string, string> = {}) => auth(token, { 'Linkedin-Version': LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0', ...more });
/** LinkedIn reads some signs as code: they get a backslash. A hashtag stays a hashtag. */
export const littleText = (s: string) => s.replace(/(^|\s)#([\p{L}\d]+)|[\\|{}@[\]()<>#*_~]/gu, (m, a: string | undefined, tag: string | undefined) => (tag ? `${a}{hashtag|\\#|${tag}}` : `\\${m}`));
export const linkedin: Platform = async (w, t) => {
  const name = 'LinkedIn', owner = `urn:li:organization:${w.account!.externalId}`, json = li(t.token, JSON_); let asset = w.container ?? '';
  if (w.media && !asset) {
    const file = await t.file();
    if (w.media.kind === 'image') { const v = obj((await call(t.request, `${LI}/images?action=initializeUpload`, { method: 'POST', headers: json, body: JSON.stringify({ initializeUploadRequest: { owner } }) }, name)).body.value); asset = must(v.image, name); await put(t, str(v.uploadUrl), file, auth(t.token, { 'Content-Type': w.media.mime }), name); }
    else { const v = obj((await call(t.request, `${LI}/videos?action=initializeUpload`, { method: 'POST', headers: json, body: JSON.stringify({ initializeUploadRequest: { owner, fileSizeBytes: file.size, uploadCaptions: false, uploadThumbnail: false } }) }, name)).body.value), parts: string[] = []; asset = must(v.video, name);
      for (const p of list(v.uploadInstructions)) parts.push((await put(t, str(p.uploadUrl), file.slice(Number(p.firstByte), Number(p.lastByte) + 1), { 'Content-Type': 'application/octet-stream' }, name)).get('etag')?.replace(/^"|"$/g, '') ?? '');
      await call(t.request, `${LI}/videos?action=finalizeUpload`, { method: 'POST', headers: json, body: JSON.stringify({ finalizeUploadRequest: { video: asset, uploadToken: str(v.uploadToken), uploadedPartIds: parts } }) }, name); }
  }
  if (asset) for (let i = 0; ; i++) {
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    const s = (await call(t.request, `${LI}/${w.media!.kind === 'image' ? 'images' : 'videos'}/${encodeURIComponent(asset)}`, { headers: li(t.token) }, name)).body.status;
    if (s === 'AVAILABLE') break; if (s === 'PROCESSING_FAILED') throw new Refused('LinkedIn could not use the file.'); if (i >= 3) throw new Later('LinkedIn is getting it ready.', 30, asset); await t.wait(3000); }
  if (!await t.go(asset || undefined)) throw new Stopped();
  const r = await call(t.request, `${LI}/posts`, { method: 'POST', headers: json, body: JSON.stringify({ author: owner, commentary: littleText(w.text), visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
    ...(asset ? { content: { media: w.media!.kind === 'image' ? { id: asset, altText: w.alt.slice(0, 4000) } : { id: asset, title: w.title.slice(0, 200) } } } : w.link ? { content: { article: { source: w.link, title: w.title.slice(0, 200) || 'Read more' } } } : {}) }) }, name, 60000);
  const id = must(r.headers.get('x-restli-id'), name); let note: string | undefined;
  if (w.firstComment) try { await call(t.request, `${LI}/socialActions/${encodeURIComponent(id)}/comments`, { method: 'POST', headers: json, body: JSON.stringify({ actor: owner, object: id, message: { text: w.firstComment } }) }, name); } catch { note = NO_COMMENT; }
  return { id, url: `https://www.linkedin.com/feed/update/${id}`, note };
};

const TT = 'https://open.tiktokapis.com/v2', MB = 1048576;
/** TikTok answers 200 or not, with error.code "ok" when it is fine. */
async function tt(request: typeof fetch, token: string, path: string, body?: unknown): Promise<Row> {
  const b = (await call(request, `${TT}${path}`, body === undefined ? { headers: auth(token) } : { method: 'POST', headers: auth(token, { 'Content-Type': 'application/json; charset=UTF-8' }), body: JSON.stringify(body) }, 'TikTok')).body, e = obj(b.error);
  if (e.code && e.code !== 'ok') throw new Refused(`TikTok said no: ${str(e.message || e.code).slice(0, 240)}`, e.code === 'access_token_invalid'); return obj(b.data);
}
/** Pieces of 10 MB; the last one takes what is left. A small file goes in one piece. */
export function pieces(size: number): { chunk: number; count: number } { return size <= 64 * MB ? { chunk: size, count: 1 } : { chunk: 10 * MB, count: Math.floor(size / (10 * MB)) }; }
export const tiktok: Platform = async (w, t) => {
  const name = 'TikTok'; if (w.media?.kind !== 'video') throw new Refused('TikTok needs a video.');
  const file = await t.file(), { chunk, count } = pieces(file.size), v = await tt(t.request, t.token, '/post/publish/inbox/video/init/', { source_info: { source: 'FILE_UPLOAD', video_size: file.size, chunk_size: chunk, total_chunk_count: count } }), id = must(v.publish_id, name);
  // the draft reaches the app with the last piece, so that is the one send
  if (!await t.go(id)) throw new Stopped();
  for (let i = 0; i < count; i++) { const from = i * chunk, to = i === count - 1 ? file.size : from + chunk; await put(t, str(v.upload_url), file.slice(from, to), { 'Content-Type': w.media.mime, 'Content-Range': `bytes ${from}-${to - 1}/${file.size}` }, name); }
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  for (let i = 0; i < 4; i++) { await t.wait(3000); let s: Row; try { s = await tt(t.request, t.token, '/post/publish/status/fetch/', { publish_id: id }); } catch { break; } if (s.status === 'FAILED') throw new Refused(`TikTok could not use the video (${str(s.fail_reason) || 'no reason given'}).`); if (s.status === 'SEND_TO_USER_INBOX' || s.status === 'PUBLISH_COMPLETE') break; }
  return { id, note: 'It is a draft in the TikTok app. Open TikTok, paste the words and post it.' };
};

const YT = 'https://www.googleapis.com';
export const youtube: Platform = async (w, t) => {
  const name = 'YouTube'; if (w.media?.kind !== 'video') throw new Refused('YouTube needs a video.');
  const clean = (s: string) => s.replace(/[<>]/g, ''), file = await t.file(), title = clean(w.title || w.text.split('\n')[0]).slice(0, 100).trim() || 'Video';
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const s = await call(t.request, `${YT}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, { method: 'POST', headers: auth(t.token, { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(file.size), 'X-Upload-Content-Type': w.media.mime }),
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    body: JSON.stringify({ snippet: { title, description: clean(w.text).slice(0, 5000), categoryId: '27' }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } }) }, name), to = str(s.headers.get('location'));
  if (!to.startsWith('https://')) throw Error('YouTube gave no answer we know.'); if (!await t.go()) throw new Stopped();
  const b = (await call(t.request, to, { method: 'PUT', headers: auth(t.token, { 'Content-Type': w.media.mime }), body: file }, name, 120000)).body, id = must(b.id, name);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return { id, url: w.kind === 'short' ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`, note: [obj(b.status).privacyStatus === 'private' ? 'YouTube keeps it private. Make it public in YouTube Studio.' : '', w.firstComment ? 'Add the first comment on YouTube yourself.' : ''].filter(Boolean).join(' ') || undefined };
};

const X = 'https://api.x.com/2';
export const x: Platform = async (w, t) => {
  const name = 'X', json = auth(t.token, JSON_); let media = w.container ?? '';
  const state = (d: Row) => str(obj(d.processing_info).state);
  if (w.media && !media) {
    const file = await t.file(), send = async (url: string, f: Record<string, string | Blob>) => { const b = new FormData(); Object.entries(f).forEach(([k, v]) => b.append(k, v)); return obj((await call(t.request, url, { method: 'POST', headers: auth(t.token), body: b }, name, 90000)).body.data); };
    if (w.media.kind === 'image') { if (file.size > 5 * MB) throw new Refused('X takes pictures up to 5 MB.'); media = must((await send(`${X}/media/upload`, { media: file, media_category: 'tweet_image' })).id, name);
      if (w.alt) try { await call(t.request, `${X}/media/metadata`, { method: 'POST', headers: json, body: JSON.stringify({ id: media, metadata: { alt_text: { text: w.alt.slice(0, 1000) } } }) }, name); } catch { /* the picture still goes */ } }
    else { media = must(obj((await call(t.request, `${X}/media/upload/initialize`, { method: 'POST', headers: json, body: JSON.stringify({ media_type: w.media.mime, total_bytes: file.size, media_category: 'tweet_video' }) }, name)).body.data).id, name);
      for (let i = 0; i * 4 * MB < file.size; i++) await send(`${X}/media/upload/${media}/append`, { segment_index: String(i), media: file.slice(i * 4 * MB, (i + 1) * 4 * MB) });
      const d = obj((await call(t.request, `${X}/media/upload/${media}/finalize`, { method: 'POST', headers: auth(t.token) }, name)).body.data); if (state(d) && state(d) !== 'succeeded') throw new Later('X is getting the video ready.', 20, media); }
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  } else if (media && w.media?.kind === 'video') { const s = state(obj((await call(t.request, `${X}/media/upload?command=STATUS&media_id=${media}`, { headers: auth(t.token) }, name)).body.data)); if (s === 'failed') throw new Refused('X could not use the video.'); if (s && s !== 'succeeded') throw new Later('X is getting the video ready.', 20, media); }
  if (!await t.go(media || undefined)) throw new Stopped();
  const id = must(obj((await call(t.request, `${X}/tweets`, { method: 'POST', headers: json, body: JSON.stringify({ text: w.text, ...(media ? { media: { media_ids: [media] } } : {}) }) }, name, 60000)).body.data).id, name); let note: string | undefined;
  if (w.firstComment) try { await call(t.request, `${X}/tweets`, { method: 'POST', headers: json, body: JSON.stringify({ text: w.firstComment.slice(0, 280), reply: { in_reply_to_tweet_id: id } }) }, name); } catch { note = NO_COMMENT; }
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return { id, url: `https://x.com/i/web/status/${id}`, note };
};

/** Who a sign-in is, for each platform. */
export const threadsAccounts = async (token: string, request: typeof fetch): Promise<Found[]> => { const b = (await call(request, `${TH}/me?fields=id,username`, { headers: auth(token) }, 'Threads')).body; return b.id ? [{ platform: 'threads', id: str(b.id), name: `@${str(b.username)}` }] : []; };
export async function linkedinAccounts(token: string, request: typeof fetch): Promise<Found[]> {
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const ids = [...new Set(list((await call(request, `${LI}/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=20`, { headers: li(token) }, 'LinkedIn')).body.elements).map((e) => /^urn:li:organization:(\d+)$/.exec(str(e.organization) || str(e.organizationTarget))?.[1]).filter((v): v is string => !!v))];
  return await Promise.all(ids.map(async (id) => ({ platform: 'linkedin', id, name: str((await call(request, `${LI}/organizations/${id}`, { headers: li(token) }, 'LinkedIn')).body.localizedName) || 'LinkedIn page' })));
}
export const tiktokAccounts = async (token: string, request: typeof fetch): Promise<Found[]> => { const u = obj((await tt(request, token, '/user/info/?fields=open_id,display_name')).user); return u.open_id ? [{ platform: 'tiktok', id: str(u.open_id), name: str(u.display_name) || 'TikTok' }] : []; };
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export const youtubeAccounts = async (token: string, request: typeof fetch): Promise<Found[]> => list((await call(request, `${YT}/youtube/v3/channels?part=snippet&mine=true`, { headers: auth(token) }, 'YouTube')).body.items).map((c) => ({ platform: 'youtube', id: str(c.id), name: str(obj(c.snippet).title) || 'YouTube' })).filter((c) => c.id);
export const xAccounts = async (token: string, request: typeof fetch): Promise<Found[]> => { const u = obj((await call(request, `${X}/users/me`, { headers: auth(token) }, 'X')).body.data); return u.id ? [{ platform: 'x', id: str(u.id), name: `@${str(u.username)}` }] : []; };

// SOCIAL part 6: comments and private messages of Facebook and Instagram (Meta's webhooks and Graph API; official docs read 2026-12-23).
import { GRAPH } from '../integrations/social-oauth.ts';
import { answerReview } from './google.ts';
import { call, Refused, type Rpc, type Work } from './work.ts';

export type InboxEvent = { platform: 'facebook' | 'instagram'; account: string; kind: 'comment' | 'message'; what: 'add' | 'edit' | 'remove' | 'hide' | 'unhide'; id: string; parent?: string; post?: string; personId?: string; personName?: string; words: string; at: string; own: boolean };
type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}), list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
/** Meta sends seconds for comments and milliseconds for messages. */
const moment = (v: unknown): string => { const n = Number(v); return new Date(!Number.isFinite(n) || n <= 0 ? Date.now() : n > 1e11 ? n : n * 1000).toISOString(); };
const FILE = '(Sent a picture, a video or a file. Open the app to see it.)';

/** True only when Meta signed exactly these bytes with our app secret. */
export async function signedByMeta(raw: Uint8Array, header: string | null, secret: string): Promise<boolean> {
  const hex = /^sha256=([0-9a-f]{64})$/i.exec(header ?? '')?.[1]; if (!hex || !secret) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return await crypto.subtle.verify('HMAC', key, Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16))), raw as Uint8Array<ArrayBuffer>);
}

/** One webhook call to a flat list. Anything we do not know is left out. */
export function readMeta(body: unknown): InboxEvent[] {
  const b = obj(body), platform = b.object === 'page' ? 'facebook' : b.object === 'instagram' ? 'instagram' : null, out: InboxEvent[] = []; if (!platform) return out;
  for (const e of list(b.entry)) {
    const account = str(e.id); if (!account) continue;
    for (const c of list(e.changes)) {
      const v = obj(c.value), from = obj(v.from);
      if (platform === 'facebook' && c.field === 'feed' && v.item === 'comment') {
        const verb = str(v.verb), what = verb === 'add' ? 'add' : verb === 'edit' || verb === 'edited' ? 'edit' : verb === 'remove' || verb === 'delete' ? 'remove' : verb === 'hide' ? 'hide' : verb === 'unhide' ? 'unhide' : null, id = str(v.comment_id); if (!what || !id) continue;
        const post = str(v.post_id), parent = str(v.parent_id);
        out.push({ platform, account, kind: 'comment', what, id, parent: parent && parent !== post ? parent : undefined, post, personId: str(from.id), personName: str(from.name), words: str(v.message) || (what === 'add' ? FILE : ''), at: moment(v.created_time ?? e.time), own: str(from.id) === account });
      } else if (platform === 'instagram' && c.field === 'comments') {
        const id = str(v.comment_id) || str(v.id); if (!id) continue;
        out.push({ platform, account, kind: 'comment', what: 'add', id, parent: str(v.parent_id) || undefined, post: str(obj(v.media).id), personId: str(from.id), personName: from.username ? `@${str(from.username)}` : '', words: str(v.text) || FILE, at: moment(e.time), own: str(from.id) === account || (!!from.id && str(from.id) === str(from.self_ig_scoped_id ?? v.self_ig_scoped_id)) });
      }
    }
    for (const m of list(e.messaging)) {
      const msg = obj(m.message), id = str(msg.mid); if (!id) continue;
      const own = msg.is_echo === true, person = str(obj(own ? m.recipient : m.sender).id); if (!person || person === account) continue;
      out.push({ platform, account, kind: 'message', what: msg.is_deleted === true ? 'remove' : 'add', id, personId: person, personName: '', words: str(msg.text) || FILE, at: moment(m.timestamp), own });
    }
  }
  return out;
}

export type Reply = { id: string; kind: 'comment' | 'message' | 'review'; platform: 'facebook' | 'instagram' | 'google'; to: string; words: string; account: NonNullable<Work['account']> };
const label = (p: string) => (p === 'instagram' ? 'Instagram' : 'Facebook');
const auth = (token: string, json = false) => ({ Authorization: `Bearer ${token}`, 'Content-Type': json ? 'application/json' : 'application/x-www-form-urlencoded' });
/** Sends one reply. One call: a clear no is Refused, anything else means nobody knows. */
export async function sendReply(r: Reply, token: string, request: typeof fetch): Promise<string> {
  if (r.kind === 'review') return await answerReview(r.to, r.words, token, request);
  const name = label(r.platform);
  const a = r.kind === 'message'
    ? await call(request, `${GRAPH}/me/messages`, { method: 'POST', headers: auth(token, true), body: JSON.stringify({ recipient: { id: r.to }, ...(r.platform === 'facebook' ? { messaging_type: 'RESPONSE' } : {}), message: { text: r.words } }) }, name)
    : await call(request, `${GRAPH}/${encodeURIComponent(r.to)}/${r.platform === 'instagram' ? 'replies' : 'comments'}`, { method: 'POST', headers: auth(token), body: new URLSearchParams({ message: r.words }) }, name);
  const id = r.kind === 'message' ? a.body.message_id : a.body.id; if (typeof id !== 'string' || !id) throw Error(`${name} gave no answer we know.`); return id;
}
export async function hideComment(platform: string, id: string, on: boolean, token: string, request: typeof fetch): Promise<void> {
  await call(request, `${GRAPH}/${encodeURIComponent(id)}`, { method: 'POST', headers: auth(token), body: new URLSearchParams(platform === 'instagram' ? { hide: String(on) } : { is_hidden: String(on) }) }, label(platform));
}
/** Asks Facebook to tell us about new comments and messages of this page. */
export async function listen(page: string, token: string, request: typeof fetch): Promise<void> {
  await call(request, `${GRAPH}/${encodeURIComponent(page)}/subscribed_apps`, { method: 'POST', headers: auth(token), body: new URLSearchParams({ subscribed_fields: 'feed,messages,message_echoes' }) }, 'Facebook');
}
export async function personName(platform: string, id: string, token: string, request: typeof fetch): Promise<string> {
  const b = (await call(request, `${GRAPH}/${encodeURIComponent(id)}?fields=${platform === 'instagram' ? 'name,username' : 'first_name,last_name'}`, { headers: { Authorization: `Bearer ${token}` } }, label(platform), 8000)).body;
  return platform === 'instagram' ? str(b.name) || (b.username ? `@${str(b.username)}` : '') : [str(b.first_name), str(b.last_name)].filter(Boolean).join(' ');
}

export type InboxDeps = { rpc: Rpc; request: typeof fetch; tokenOf: (a: NonNullable<Work['account']>) => Promise<string> };
/** Takes one queued reply and sends it. After the send has started it is never sent again by itself. */
export async function runReply(id: string, d: InboxDeps): Promise<{ state: 'sent' | 'failed' | 'unknown' | 'already'; error?: string }> {
  const claimed = await d.rpc('social_inbox_claim', { p_message: id }); if (claimed.error) throw Error('queue_unavailable');
  const r = claimed.data as Reply | null; if (!r) return { state: 'already' };
  const done = (p_result: string, p_external: string | null, p_error: string | null) => d.rpc('social_inbox_sent', { p_message: id, p_result, p_external, p_error });
  let token: string;
  try { if (!r.account) throw new Refused('This account is not connected.'); token = await d.tokenOf(r.account); }
  catch (e) { const m = e instanceof Refused ? e.message : 'It did not go out. Try again.'; await done('failed', null, m); if (e instanceof Refused && e.reconnect) await d.rpc('social_account_problem', { p_account: r.account.id, p_error: m }); return { state: 'failed', error: m }; }
  try { await done('sent', await sendReply(r, token, d.request), null); return { state: 'sent' }; }
  catch (e) {
    const m = e instanceof Refused ? e.message : 'We could not tell if this went out. Look at the page first.', state = e instanceof Refused ? 'failed' as const : 'unknown' as const;
    await done(state, null, m); if (e instanceof Refused && e.reconnect) await d.rpc('social_account_problem', { p_account: r.account.id, p_error: m }); return { state, error: m };
  }
}
/** Fills in the names of people who wrote for the first time. A name that cannot be read stays empty. */
export async function fillNames(names: { thread: string; platform: string; person: string; account: NonNullable<Work['account']> | null }[], d: InboxDeps): Promise<void> {
  await Promise.all(names.filter((n) => n.account).map(async (n) => { try { const name = await personName(n.platform, n.person, await d.tokenOf(n.account!), d.request); if (name) await d.rpc('social_inbox_named', { p_thread: n.thread, p_name: name }); } catch { /* it shows as "Someone on Facebook" */ } }));
}

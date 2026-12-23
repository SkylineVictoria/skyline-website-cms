// SOCIAL (owner 2026-12-23): sign-in for the Social accounts, through the existing integrations system. App ids and secrets come only from
// Edge Function secrets (EF_SOCIAL_<NAME>_CLIENT_ID / _CLIENT_SECRET); tokens go only to the Vault. Official docs checked 2026-12-23.
import type { Config, OAuthEnv, OAuthToken } from './oauth.ts';
export const GRAPH = 'https://graph.facebook.com/v24.0';
type App = { authorize: string; token: string; scope: string; idParam?: string; basic?: boolean; pkce?: boolean; extra?: Record<string, string> };
export const socialApps: Record<string, App> = {
  social_meta: { authorize: 'https://www.facebook.com/v24.0/dialog/oauth', token: `${GRAPH}/oauth/access_token`,
    scope: 'pages_show_list,pages_read_engagement,pages_read_user_content,pages_manage_posts,pages_manage_engagement,pages_manage_metadata,pages_messaging,read_insights,business_management,instagram_basic,instagram_content_publish,instagram_manage_comments,instagram_manage_messages,instagram_manage_insights' },
  social_threads: { authorize: 'https://threads.net/oauth/authorize', token: 'https://graph.threads.net/oauth/access_token', scope: 'threads_basic,threads_content_publish,threads_manage_replies,threads_read_replies,threads_manage_insights' },
  social_linkedin: { authorize: 'https://www.linkedin.com/oauth/v2/authorization', token: 'https://www.linkedin.com/oauth/v2/accessToken', scope: 'rw_organization_admin w_organization_social r_organization_social' },
  social_google: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', extra: { access_type: 'offline', prompt: 'consent' },
    scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/business.manage' },
  social_tiktok: { authorize: 'https://www.tiktok.com/v2/auth/authorize/', token: 'https://open.tiktokapis.com/v2/oauth/token/', idParam: 'client_key', scope: 'user.info.basic,video.upload' },
  social_x: { authorize: 'https://x.com/i/oauth2/authorize', token: 'https://api.x.com/2/oauth2/token', basic: true, pkce: true, scope: 'tweet.read tweet.write users.read media.write offline.access' },
};
export const isSocial = (provider: string) => provider in socialApps;
const day = 86400000;

export function socialAuthorizeUrl(c: Config, state: string, challenge?: string): string {
  const app = socialApps[c.provider], u = new URL(app.authorize);
  u.search = new URLSearchParams({ response_type: 'code', [app.idParam ?? 'client_id']: c.clientId, redirect_uri: c.redirect, scope: c.scope, state, ...app.extra }).toString();
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  if (app.pkce) { if (!challenge) throw Error('pkce_required'); u.searchParams.set('code_challenge', challenge); u.searchParams.set('code_challenge_method', 'S256'); }
  return u.toString();
}
async function post(c: Config, fields: Record<string, string>, request: typeof fetch, failed: (status: number) => string): Promise<Record<string, unknown>> {
  const app = socialApps[c.provider], body = new URLSearchParams(fields), headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (app.basic) headers.Authorization = `Basic ${btoa(`${c.clientId}:${c.clientSecret}`)}`; else { body.set(app.idParam ?? 'client_id', c.clientId); body.set('client_secret', c.clientSecret); }
  const r = await request(app.token, { method: 'POST', headers, body, signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!r.ok) { await r.body?.cancel(); throw Error(failed(r.status)); }
  return await r.json();
}
const read = (t: Record<string, unknown>, previous: string | null, invalid: string): OAuthToken => {
  if (typeof t.access_token !== 'string' || !t.access_token) throw Error(invalid);
  return { access_token: t.access_token, refresh_token: typeof t.refresh_token === 'string' ? t.refresh_token : previous, expires_at: Date.now() + Number(t.expires_in ?? 3600) * 1000 };
};
/** Swaps a one-hour Meta or Threads token for the long one, on the server only. */
async function long(url: string, params: Record<string, string>, request: typeof fetch, invalid: string): Promise<string> {
  const r = await request(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  const t = r.ok ? await r.json() : (await r.body?.cancel(), null); if (typeof t?.access_token !== 'string') throw Error(invalid); return t.access_token;
}
export async function socialExchange(c: Config, code: string, verifier: string | undefined, request: typeof fetch): Promise<OAuthToken> {
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  const app = socialApps[c.provider], bad = 'oauth_exchange_failed'; if (app.pkce && !verifier) throw Error('pkce_required');
  const t = read(await post(c, { grant_type: 'authorization_code', code, redirect_uri: c.redirect, ...(app.pkce ? { code_verifier: verifier!, client_id: c.clientId } : {}) }, request, () => bad), null, bad);
  // A page's own token has no end date; whether it still works is found by Check connection, not by a clock.
  if (c.provider === 'social_meta') return { access_token: await long(`${GRAPH}/oauth/access_token`, { grant_type: 'fb_exchange_token', client_id: c.clientId, client_secret: c.clientSecret, fb_exchange_token: t.access_token }, request, bad), refresh_token: null, expires_at: Date.now() + 3650 * day };
  if (c.provider === 'social_threads') { const a = await long('https://graph.threads.net/access_token', { grant_type: 'th_exchange_token', client_secret: c.clientSecret, access_token: t.access_token }, request, bad); return { access_token: a, refresh_token: a, expires_at: Date.now() + 30 * day }; }
  return t;
}
export async function socialRefresh(c: Config, previous: OAuthToken, request: typeof fetch): Promise<OAuthToken> {
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  if (c.provider === 'social_threads') { const a = await long('https://graph.threads.net/refresh_access_token', { grant_type: 'th_refresh_token', access_token: previous.refresh_token! }, request, 'oauth_reconnect_required'); return { access_token: a, refresh_token: a, expires_at: Date.now() + 30 * day }; }
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  return read(await post(c, { grant_type: 'refresh_token', refresh_token: previous.refresh_token! }, request, (s) => s === 400 || s === 401 ? 'oauth_reconnect_required' : 'oauth_refresh_unavailable'), previous.refresh_token, 'oauth_refresh_invalid');
}
export async function socialRevoke(c: Config, t: OAuthToken, request: typeof fetch): Promise<'revoked' | 'revoke_failed' | 'revoke_not_supported'> {
  const o = { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000), redirect: 'error' as const };
  let r: Response;
  if (c.provider === 'social_meta') r = await request(`${GRAPH}/me/permissions`, { method: 'DELETE', headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(15000), redirect: 'error' });
  else if (c.provider === 'social_google') r = await request('https://oauth2.googleapis.com/revoke', { ...o, body: new URLSearchParams({ token: t.refresh_token ?? t.access_token }) });
  else if (c.provider === 'social_tiktok') r = await request('https://open.tiktokapis.com/v2/oauth/revoke/', { ...o, body: new URLSearchParams({ client_key: c.clientId, client_secret: c.clientSecret, token: t.access_token }) });
  else return 'revoke_not_supported';
  await r.body?.cancel(); return r.ok ? 'revoked' : 'revoke_failed';
}

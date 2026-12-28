// SOCIAL: the key for one account, read from the Vault on the server. A Page has its own key (Meta); the others use the sign-in's key.
import { accessToken } from '../integrations/credentials.ts';
import { readOAuthCredential, type OAuthCredential, type OAuthEnv } from '../integrations/oauth.ts';
import { Refused, type Rpc, type Work } from './work.ts';
type Stored = OAuthCredential & { pages?: Record<string, string> };
export async function accountToken(a: NonNullable<Work['account']>, rpc: Rpc, env: OAuthEnv, request: typeof fetch): Promise<string> {
  const again = 'This account needs you to connect again.';
  if (a.connector === 'social_meta') { const s = await readOAuthCredential(a.connection, rpc) as Stored; const t = s.pages?.[a.externalId]; if (!t) throw new Refused(again, true); return t; }
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  try { const t = (await accessToken({ id: a.connection, connector_id: a.connector, updated_at: a.version }, rpc, env, request)).token; if (t) return t; } catch (e) { if (!(e instanceof Error) || e.message !== 'oauth_reconnect_required') throw e; }
  throw new Refused(again, true);
}
/** Keeps each Page's key beside the sign-in's key, in the same Vault entry. */
export async function keepPageTokens(connection: string, pages: Record<string, string>, rpc: Rpc): Promise<void> {
  const s = await readOAuthCredential(connection, rpc) as Stored;
  const r = await rpc('integration_credential_write', { p_connection: connection, p_kind: 'api_key', p_secret: JSON.stringify({ version: 1, app: s.app, token: s.token, pages }) }); if (r.error) throw Error('credential_store_unavailable');
}

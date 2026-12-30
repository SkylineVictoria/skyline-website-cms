import { isSocial, socialApps, socialAuthorizeUrl, socialExchange, socialRefresh, socialRevoke } from './social-oauth.ts';
export const oauthProviders = ['docusign', 'microsoft365', 'xero', 'calendly', 'stripe', ...Object.keys(socialApps)];
const defaultCallback = 'https://skyline-website-cms.vercel.app/admin/integrations/credentials';
export type OAuthApp = { clientId: string; clientSecret: string; environment?: 'demo' | 'production' };
export type OAuthEnv = (name: string) => string | undefined;
export type OAuthRpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

export function oauthCallback(env: OAuthEnv) {
 const url = new URL(env('EF_INTEGRATIONS_OAUTH_REDIRECT_URI') || defaultCallback);
 // A made-up organisation on this computer (….localhost) has no certificate; every real address needs https.
 if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname.endsWith('.localhost'))) || url.username || url.password || url.search || url.hash || url.pathname !== '/admin/integrations/credentials') {
  throw Error('oauth_callback_invalid');
 }
 return url.href;
}

/** Stored per connection in Vault: the organisation's own app keys (INTEGRATION-OWN-KEYS), the sign-in, or both. Every write keeps `app`. */
export type OAuthCredential = { version: 1; app?: OAuthApp; token?: OAuthToken };
/** The providers an organisation can connect with its own app. Social sign-ins always use Skyline's. */
export const ownKeyProviders = ['docusign', 'microsoft365', 'xero', 'calendly', 'stripe'];
/** The connection's own app, only when it is complete: an ID is never paired with a secret from somewhere else. */
export function ownApp(provider: string, stored?: OAuthCredential | null): OAuthApp | undefined {
 const app = stored?.app;
 return ownKeyProviders.includes(provider) && typeof app?.clientId === 'string' && !!app.clientId && typeof app.clientSecret === 'string' && !!app.clientSecret ? app : undefined;
}
/** DocuSign's demo and live accounts are on different hosts: the saved choice for an own app, the server setting for Skyline's. */
export function docusignIsProduction(env: OAuthEnv, app?: OAuthApp) {
 // rule-policy: security integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): an own app uses the environment saved with it, else the server's; no configurable value.
 return (app ? app.environment : env('EF_DOCUSIGN_ENVIRONMENT')) === 'production';
}
export type AppKeysInput = { clientId?: unknown; clientSecret?: unknown; environment?: unknown };
/** Checks what an Admin typed. The message never repeats a value. */
export function checkAppKeys(input: AppKeysInput): { app: OAuthApp } | { error: string } {
 const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '', clientSecret = typeof input.clientSecret === 'string' ? input.clientSecret.trim() : '';
 if (!clientId) return { error: 'Enter the client ID.' };
 if (!clientSecret) return { error: 'Enter the client secret.' };
 if (/[\r\n]/.test(clientId)) return { error: 'The client ID must be on one line.' };
 if (/[\r\n]/.test(clientSecret)) return { error: 'The client secret must be on one line.' };
 if (clientId.length > 300) return { error: 'The client ID is too long (300 characters at most).' };
 if (clientSecret.length > 3000) return { error: 'The client secret is too long (3000 characters at most).' };
 // rule-policy: security integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): only the provider's two environments exist; no configurable value.
 if (input.environment !== 'demo' && input.environment !== 'production') return { error: 'Choose Demo or Live.' };
 return { app: { clientId, clientSecret, environment: input.environment } };
}
/** Enough of a client ID to recognise it, never the whole. */
export const maskClientId = (id: string) => '\u2022\u2022\u2022\u2022' + (id.length > 8 ? id.slice(-4) : '');
export function parseOAuthCredential(secret: string): OAuthCredential {
 const value = JSON.parse(secret);
 return value?.version === 1 ? value : { version: 1, token: value };
}

export async function readOAuthCredential(connectionId: string, rpc: OAuthRpc): Promise<OAuthCredential> {
 const result = await rpc('integration_credential_read', { p_connection: connectionId, p_kind: 'api_key' });
 if (result.error) throw Error('credential_store_unavailable');
 return typeof result.data === 'string' && result.data.startsWith('{') ? parseOAuthCredential(result.data) : { version: 1 };
}

export type Config = { provider:string; authorize:string; token:string; scope:string; clientId:string; clientSecret:string; redirect:string; basic:boolean };
/** The connection's own app when it has one, else Skyline's (Edge Function secrets EF_<PROVIDER>_CLIENT_ID / _CLIENT_SECRET). Both values
 *  always come from the same place. Callers with a connection pass its stored credential. */
export function oauthConfig(provider:string, env: OAuthEnv, stored?: OAuthCredential | null):Config {
 const own=ownApp(provider,stored);
 // rule-policy: security integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): the DocuSign host follows the app in use; no configurable value.
 const ds=docusignIsProduction(env,own)?'account.docusign.com':'account-d.docusign.com';
 const providers:Record<string,{authorize:string;token:string;scope:string;basic:boolean}>={
  stripe:{authorize:'https://connect.stripe.com/oauth/authorize',token:'https://connect.stripe.com/oauth/token',scope:env('EF_STRIPE_CONNECT_SCOPE')==='read_write'?'read_write':'read_only',basic:false},
  calendly:{authorize:'https://auth.calendly.com/oauth/authorize',token:'https://auth.calendly.com/oauth/token',scope:'users:read',basic:true},
  xero:{authorize:'https://login.xero.com/identity/connect/authorize',token:'https://identity.xero.com/connect/token',scope:'openid profile email offline_access accounting.settings.read payroll.employees payroll.settings payroll.timesheets payroll.payruns payroll.payslip.read',basic:true},
  microsoft365:{authorize:'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',scope:'openid offline_access https://graph.microsoft.com/User.Read',basic:false},
  docusign:{authorize:`https://${ds}/oauth/auth`,token:`https://${ds}/oauth/token`,scope:'signature extended',basic:true}
 };
 const p=isSocial(provider)?{basic:false,...socialApps[provider]}:providers[provider];if(!p)throw Error('oauth_not_supported');
 const prefix=`EF_${provider.toUpperCase()}`;
 const clientId=own?own.clientId:env(`${prefix}_CLIENT_ID`) ?? '';
 const clientSecret=own?own.clientSecret:env(`${prefix}_CLIENT_SECRET`) ?? '';
 const redirect=oauthCallback(env);
 if(!clientId||!clientSecret)throw Error('oauth_configuration_missing');
 return {authorize:p.authorize,token:p.token,scope:p.scope,basic:p.basic,provider,clientId,clientSecret,redirect};
}
export async function stateHash(state:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state)))).map(x=>x.toString(16).padStart(2,'0')).join('');}
export async function pkceChallenge(verifier:string) {
 const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
 return btoa(String.fromCharCode(...digest)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export function authorizeUrl(c:Config,state:string,challenge?:string){
 if(isSocial(c.provider))return socialAuthorizeUrl(c,state,challenge);
 const u=new URL(c.authorize);
 u.search=new URLSearchParams({response_type:'code',client_id:c.clientId,redirect_uri:c.redirect,scope:c.scope,state}).toString();
 if(c.provider==='calendly'){
  if(!challenge)throw Error('pkce_required');
  u.searchParams.set('code_challenge',challenge);u.searchParams.set('code_challenge_method','S256');
 }
 return u.toString();
}
export async function exchange(c:Config,code:string,verifier?:string,request:typeof fetch=fetch){
 if(isSocial(c.provider))return socialExchange(c,code,verifier,request);
 const body=new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:c.redirect});
 const headers:Record<string,string>={'Content-Type':'application/x-www-form-urlencoded'};
 if(c.basic)headers.Authorization=`Basic ${btoa(c.clientId+':'+c.clientSecret)}`;else{body.set('client_id',c.clientId);body.set('client_secret',c.clientSecret);}
 if(c.provider==='calendly'){if(!verifier)throw Error('pkce_required');body.set('code_verifier',verifier);body.set('client_id',c.clientId);}
 const response=await request(c.token,{method:'POST',headers,body,signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!response.ok)throw Error('oauth_exchange_failed');
 const token=await response.json();
 if(c.provider==='stripe'){
  if(typeof token.stripe_user_id!=='string'||!/^acct_[a-zA-Z0-9]+$/.test(token.stripe_user_id))throw Error('oauth_exchange_failed');
  return {access_token:'',refresh_token:null,expires_at:0,stripe_account:token.stripe_user_id};
 }
 if(typeof token.access_token!=='string')throw Error('oauth_exchange_failed');
 return {access_token:token.access_token,refresh_token:typeof token.refresh_token==='string'?token.refresh_token:null,expires_at:Date.now()+Number(token.expires_in??3600)*1000};
}

export type OAuthToken = { access_token:string; refresh_token:string|null; expires_at:number; stripe_account?:string };
export async function refreshToken(c:Config, previous:OAuthToken, request:typeof fetch=fetch):Promise<OAuthToken> {
 if(!previous.refresh_token)throw Error('oauth_reconnect_required');
 if(isSocial(c.provider))return socialRefresh(c,previous,request);
 const body=new URLSearchParams({grant_type:'refresh_token',refresh_token:previous.refresh_token});
 const headers:Record<string,string>={'Content-Type':'application/x-www-form-urlencoded'};
 if(c.basic)headers.Authorization=`Basic ${btoa(c.clientId+':'+c.clientSecret)}`;else{body.set('client_id',c.clientId);body.set('client_secret',c.clientSecret);}
 const response=await request(c.token,{method:'POST',headers,body,signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!response.ok){await response.body?.cancel();throw Error(response.status===400||response.status===401?'oauth_reconnect_required':'oauth_refresh_unavailable');}
 const token=await response.json();
 if(typeof token.access_token!=='string'||!token.access_token||!Number.isFinite(Number(token.expires_in))||Number(token.expires_in)<=0)throw Error('oauth_refresh_invalid');
 return {access_token:token.access_token,refresh_token:typeof token.refresh_token==='string'?token.refresh_token:previous.refresh_token,expires_at:Date.now()+Number(token.expires_in)*1000};
}

/** Best-effort revocation at the provider on Disconnect. Microsoft 365 and DocuSign offer no token revocation API. */
export async function revokeAtProvider(c:Config, t:OAuthToken, request:typeof fetch=fetch):Promise<'revoked'|'revoke_failed'|'revoke_not_supported'> {
 try{
  if(isSocial(c.provider))return await socialRevoke(c,t,request);
  let response:Response;
  if(c.provider==='xero'&&t.refresh_token){
   response=await request('https://identity.xero.com/connect/revocation',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Authorization:`Basic ${btoa(c.clientId+':'+c.clientSecret)}`},body:new URLSearchParams({token:t.refresh_token}),signal:AbortSignal.timeout(15000),redirect:'error'});
  }else if(c.provider==='calendly'&&t.access_token){
   response=await request('https://auth.calendly.com/oauth/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,token:t.refresh_token||t.access_token}),signal:AbortSignal.timeout(15000),redirect:'error'});
  }else if(c.provider==='stripe'&&t.stripe_account){
   response=await request('https://connect.stripe.com/oauth/deauthorize',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Authorization:`Bearer ${c.clientSecret}`},body:new URLSearchParams({client_id:c.clientId,stripe_user_id:t.stripe_account}),signal:AbortSignal.timeout(15000),redirect:'error'});
  }else return 'revoke_not_supported';
  await response.body?.cancel();
  return response.ok?'revoked':'revoke_failed';
 }catch{return 'revoke_failed';}
}

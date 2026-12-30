import { currentRto, currentTenant, forTenant } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { checkAppKeys, docusignIsProduction, maskClientId, ownApp, ownKeyProviders, pkceChallenge, oauthCallback, oauthConfig, oauthProviders, readOAuthCredential, stateHash, authorizeUrl, exchange, revokeAtProvider } from '../_shared/integrations/oauth.ts';
import { accessToken } from '../_shared/integrations/credentials.ts';
import { testProvider } from '../_shared/integrations/provider.ts';
import { microsoft365Status } from '../_shared/microsoft365.ts';
import { serverSecretStatus } from '../_shared/integrations/server-secrets.ts';
import { axcelerateClient, axcelerateFields } from '../_shared/integrations/axcelerate.ts';
import { functionUrl } from "../_shared/function-region.ts";
import { rtoEnv } from "../_shared/per-rto.ts";
import { consentUrl, consentWorks, organisationOf, signInUrl } from '../_shared/integrations/microsoft-consent.ts';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-tenant-domain','Access-Control-Allow-Methods':'POST, OPTIONS'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function check(error:unknown){if(error)throw new Error('database_operation_failed');}
Deno.serve(forTenant(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(req.method!=='POST')return json({error:'Method not allowed.'},405);
 try{
  const url=Deno.env.get('SUPABASE_URL')??'', key=Deno.env.get('SUPABASE_ANON_KEY')??'', service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'';
  const authorization=req.headers.get('Authorization')??'';
  if(!authorization.startsWith('Bearer '))return json({error:'Sign in required.'},401);
  const caller=createClient(url,key,{global:{headers:{Authorization:authorization,...(req.headers.get('x-tenant-domain')?{'x-tenant-domain':req.headers.get('x-tenant-domain')!}:{})}},auth:{persistSession:false}});
  const {data:user,error:userError}=await caller.auth.getUser();
  if(userError||!user.user)return json({error:'Sign in required.'},401);
  const raw=await req.text();if(raw.length>12000)return json({error:'Request too large.'},413);
  let body:Record<string,unknown>;try{body=JSON.parse(raw);}catch{return json({error:'Invalid JSON.'},400);}
  const tenant=currentTenant();
  const {data:allowed,error:accessError}=await caller.rpc('integration_can_manage',{p_tenant:tenant});
  if(accessError)return json({error:'Integration database setup is not complete.'},503);
  const isAdmin=allowed===true;
  const moduleAccess=await caller.rpc('integration_module_access');
  if(moduleAccess.error||moduleAccess.data!==true)return json({error:'Integration access is not granted for this organization.'},403);
  const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const action=String(body.action??'');
  if(!isAdmin&&!['snapshot','test','retry','event_recheck'].includes(action))return json({error:'Administrator access required.'},403);
  if(action==='snapshot'){
   const tables=['integration_definitions','integration_connections','integration_sync_jobs','integration_logs','integration_webhook_events','integration_settings','integration_webhook_registrations','integration_permissions','integration_event_attempts'];
   const results=await Promise.all(tables.map(t=>caller.from(t).select('*').limit(100).order(t==='integration_definitions'?'name':t==='integration_settings'?'updated_at':'created_at',{ascending:t==='integration_definitions'})));
   results.forEach(r=>check(r.error));
   const eligible=isAdmin?await caller.rpc('integration_eligible_users',{p_tenant:tenant}):{data:[],error:null};check(eligible.error);
   const connections=await Promise.all((results[1].data??[]).map(async(c)=>({...c,can_operate:isAdmin||(await caller.rpc('integration_access',{p_connection:c.id,p_operate:true})).data===true})));
   return json({isAdmin,eligibleUsers:eligible.data,permissions:results[7].data,eventAttempts:results[8].data,definitions:results[0].data,connections,jobs:results[2].data,logs:results[3].data,events:results[4].data,registrations:results[6].data,settings:results[5].data?.[0]??{timeout_seconds:10,max_retries:1,alerts_enabled:true},serverSecrets:isAdmin?serverSecretStatus():{}});
  }
  if(action==='add'){
   const {data:def,error}=await caller.from('integration_definitions').select('id').eq('id',body.connectorId).maybeSingle();check(error);
   if(!def)return json({error:'Unknown connector.'},400);
   const {error:insertError}=await admin.from('integration_connections').insert({tenant_id:tenant,connector_id:def.id});
   if(insertError?.code==='23505')return json({error:'This connection already exists.'},409);check(insertError);return json({ok:true});
  }
  if(action==='settings'){
   const s=body.settings as Record<string,unknown>;
   if(!s||!Number.isInteger(s.timeout_seconds)||Number(s.timeout_seconds)<3||Number(s.timeout_seconds)>30||!Number.isInteger(s.max_retries)||Number(s.max_retries)<0||Number(s.max_retries)>3||typeof s.alerts_enabled!=='boolean')return json({error:'Invalid settings.'},400);
   const {data:old,error}=await caller.from('integration_settings').select('id').maybeSingle();check(error);
   const values={timeout_seconds:s.timeout_seconds,max_retries:s.max_retries,alerts_enabled:s.alerts_enabled,updated_at:new Date().toISOString()};
   const result=old?await admin.from('integration_settings').update(values).eq('id',old.id):await admin.from('integration_settings').insert({...values,tenant_id:tenant});check(result.error);return json({ok:true});
  }
  let connectionId=body.connectionId;
  let selectedEvent: {id:string;connection_id:string;provider_event_id:string;event_type:string}|null=null;
  if(action==='event_recheck'){
   if(typeof body.eventId!=='string'||!uuid.test(body.eventId))return json({error:'Invalid event.'},400);
   const r=await caller.from('integration_webhook_events').select('id,connection_id,provider_event_id,event_type').eq('id',body.eventId).maybeSingle();check(r.error);selectedEvent=r.data;
   if(!selectedEvent)return json({error:'Event not found.'},404);connectionId=selectedEvent.connection_id;
  }
  if(action==='retry'){
   if(typeof body.jobId!=='string'||!uuid.test(body.jobId))return json({error:'Invalid job.'},400);
   const {data:job,error}=await caller.from('integration_sync_jobs').select('*').eq('id',body.jobId).maybeSingle();check(error);
   if(!job||job.status!=='failed'||job.operation!=='connection_test')return json({error:'Job cannot be retried.'},409);
   connectionId=job.connection_id;
  }
  if(typeof connectionId!=='string'||!uuid.test(connectionId))return json({error:'Select a connection.'},400);
  const {data:c,error:ce}=await caller.from('integration_connections').select('*').eq('id',connectionId).maybeSingle();check(ce);
  if(!c||c.tenant_id!==tenant)return json({error:'Connection not found.'},404);
  if(!isAdmin){const a=await caller.rpc('integration_access',{p_connection:c.id,p_operate:true});if(a.error||a.data!==true)return json({error:'Operator permission required.'},403);}
  const correlation=crypto.randomUUID();
  const log=async(code:string,severity='info')=>{const {error}=await admin.from('integration_logs').insert({connection_id:c.id,connector_id:c.connector_id,severity,code,correlation_id:correlation});check(error);};
  if(action==='permission'){
   if(typeof body.userId!=='string'||!uuid.test(body.userId)||!['viewer','operator','revoke'].includes(String(body.role)))return json({error:'Select an eligible user and permission.'},400);
   const r=await caller.rpc('integration_permission_set',{p_connection:c.id,p_user:body.userId,p_role:body.role});
   if(r.error)return json({error:'Permission could not be saved. The user must be an active member of this organization.'},409);return json({ok:true});
  }
  if(action==='event_recheck'&&selectedEvent){
   if(c.connector_id!=='stripe'||c.status==='disabled')return json({error:'Enable the Stripe connection first.'},409);
   const stored=await accessToken(c,(name,args)=>admin.rpc(name,args),n=>rtoEnv(n));
   if(!stored.token)return json({error:'Save and test a Stripe API credential first.'},409);
   let ok=false,code='provider_unreachable';
   try{
    const response=await fetch('https://api.stripe.com/v1/events/'+encodeURIComponent(selectedEvent.provider_event_id),{headers:{Authorization:`Bearer ${stored.token}`,...(stored.stripeAccount?{'Stripe-Account':stored.stripeAccount}:{})},signal:AbortSignal.timeout(10000),redirect:'error'});
    code=response.status===404?'event_not_available':response.ok?'event_verified':'provider_rejected';
    if(response.ok){const event=await response.json();ok=event.id===selectedEvent.provider_event_id&&event.type===selectedEvent.event_type;if(!ok)code='event_mismatch';}else{await response.body?.cancel();}
   }catch{/* persist a safe failure code */}
   const r=await admin.rpc('integration_event_recheck',{p_event:selectedEvent.id,p_ok:ok,p_code:code,p_correlation:correlation});check(r.error);await log(code,ok?'info':'error');
   return ok?json({ok:true}):json({error:'The provider event could not be verified. Check credentials or provider event retention, then retry.'},409);
  }
  if(action==='webhook_register'){
   if(c.connector_id!=='stripe'||c.status!=='connected')return json({error:'Verify a Stripe connection first.'},409);
   const existing=await caller.from('integration_webhook_registrations').select('id').eq('connection_id',c.id).maybeSingle();check(existing.error);
   if(existing.data)return json({error:'A registration already exists. Manage the endpoint in Stripe.'},409);
   const token=await accessToken(c,(name,args)=>admin.rpc(name,args),n=>rtoEnv(n));
   if(token.stripeAccount)return json({error:'This Stripe sign-in grants read-only access. Use a restricted API key with webhook permissions to register webhooks.'},409);
   if(!token.token)return json({error:'Stripe credential missing.'},409);
   const endpoint=functionUrl(url,`integrations-webhook?connection=${c.id}`);
   const events=['invoice.paid','invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted'];
   const payload=new URLSearchParams({url:endpoint});events.forEach(e=>payload.append('enabled_events[]',e));
   const response=await fetch('https://api.stripe.com/v1/webhook_endpoints',{method:'POST',headers:{Authorization:`Bearer ${token.token}`,'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':`crm-webhook-${c.id}`},body:payload,signal:AbortSignal.timeout(15000),redirect:'error'});
   if(!response.ok)return json({error:'Stripe could not register the endpoint. Verify API key permissions and retry.'},409);
   const registration=await response.json();
   if(typeof registration.id!=='string'||typeof registration.secret!=='string')return json({error:'Unexpected provider registration response.'},502);
   const stored=await admin.rpc('integration_credential_write',{p_connection:c.id,p_kind:'webhook_secret',p_secret:registration.secret});check(stored.error);
   const saved=await admin.from('integration_webhook_registrations').insert({connection_id:c.id,provider_id:registration.id,endpoint_url:endpoint,event_types:events});check(saved.error);
   await log('webhook_registered');return json({ok:true});
  }
  // MULTI-TENANT phase 5: an organisation's own Microsoft 365, through Skyline's app. The first organisation keeps its own app on the server.
  if(['microsoft_state','microsoft_start','microsoft_organisation','microsoft_approved','microsoft_disconnect'].includes(action)){
   if(c.connector_id!=='microsoft365'||currentRto()?.founding!==false)return json({error:'This organisation uses the Microsoft 365 settings kept on the server.'},409);
   const app={clientId:Deno.env.get('EF_PLATFORM_MICROSOFT_CLIENT_ID')??'',clientSecret:Deno.env.get('EF_PLATFORM_MICROSOFT_CLIENT_SECRET')??'',redirect:oauthCallback(n=>rtoEnv(n))};
   const ready=!!app.clientId&&!!app.clientSecret;
   const mine=await admin.rpc('integration_account_mine',{p_provider:'microsoft365'});check(mine.error);
   const account=mine.data as {account:string;confirmed:boolean;at:string|null}|null;
   if(action==='microsoft_state')return json({ready,redirect:app.redirect,organisation:account?maskClientId(account.account):null,confirmed:account?.confirmed===true,at:account?.at??null});
   if(action==='microsoft_disconnect'){
    const r=await admin.rpc('integration_account_drop',{p_provider:'microsoft365',p_actor:user.user.id});check(r.error);
    const off=await admin.from('integration_connections').update({credential_configured:false,status:c.status==='disabled'?'disabled':'not_connected',updated_at:new Date().toISOString()}).eq('id',c.id);check(off.error);
    await log('microsoft_disconnected');return json({ok:true});
   }
   if(c.status==='disabled')return json({error:'Enable the connection first.'},409);
   if(!ready)return json({error:'Skyline\'s Microsoft app is not set up yet. Ask the platform administrator.'},409);
   const newState=async(suffix='')=>{const state=crypto.randomUUID()+crypto.randomUUID()+suffix;const r=await admin.rpc('integration_oauth_state',{p_hash:await stateHash(state),p_connection:c.id,p_user:user.user.id,p_consume:false});check(r.error);if(!r.data)throw new Error('database_operation_failed');return state;};
   const usedState=async()=>{if(typeof body.state!=='string'||body.state.length>200)return false;const r=await admin.rpc('integration_oauth_state',{p_hash:await stateHash(body.state),p_connection:c.id,p_user:user.user.id,p_consume:true});check(r.error);return r.data===true;};
   if(action==='microsoft_start'){
    const verifier=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
    const state=await newState('.'+await stateHash(verifier));
    return json({url:signInUrl(app,state,await pkceChallenge(verifier)),state,verifier});
   }
   if(!await usedState())return json({error:'This sign-in expired, was already used, or belongs to a different session. Start again.'},409);
   if(action==='microsoft_organisation'){
    if(typeof body.code!=='string'||body.code.length>4000||typeof body.verifier!=='string'||!/^[a-zA-Z0-9_-]{43,128}$/.test(body.verifier)||!String(body.state).endsWith('.'+await stateHash(body.verifier)))return json({error:'The sign-in could not be checked. Start again.'},409);
    const found=await organisationOf(app,body.code,body.verifier);
    if('error' in found){await log('microsoft_sign_in_refused','warn');return json({error:found.error==='not_admin'?'Sign in with an administrator account of your Microsoft 365 organisation (Global or Application Administrator).':found.error==='personal'?'That is a personal Microsoft account. Sign in with your organisation\'s administrator account.':'Microsoft did not confirm the sign-in. Start again.'},409);}
    const set=await admin.rpc('integration_account_set',{p_provider:'microsoft365',p_account:found.organisation,p_confirmed:false,p_actor:user.user.id});
    if(set.error)return json({error:set.error.code==='23505'?set.error.message:'The organisation could not be saved. Start again.'},409);
    const state=await newState();await log('microsoft_organisation_known');
    return json({url:consentUrl(app,found.organisation,state),state});
   }
   // The address Microsoft sends back can be changed by anyone, so it only has to agree with what Microsoft confirmed at the sign-in.
   if(!account||String(body.organisation??'').toLowerCase()!==account.account)return json({error:'The approval is for a different Microsoft organisation than the one that signed in. Start again.'},409);
   if(!await consentWorks(app,account.account)){await log('microsoft_approval_failed','warn');return json({error:'Skyline cannot sign in to your Microsoft 365 yet. Approve the app as an administrator, wait a minute and start again.'},409);}
   const done=await admin.rpc('integration_account_set',{p_provider:'microsoft365',p_account:account.account,p_confirmed:true,p_actor:user.user.id});check(done.error);
   const now=new Date().toISOString(),on=await admin.from('integration_connections').update({credential_configured:true,status:'connected',last_success_at:now,updated_at:now}).eq('id',c.id);check(on.error);
   await log('microsoft_connected');return json({ok:true});
  }
  if(['oauth_setup','oauth_app_save','oauth_start','oauth_complete'].includes(action)){
   if(!oauthProviders.includes(c.connector_id))return json({error:'This application does not use sign-in authorization.'},400);
   const env=(name:string)=>rtoEnv(name);
   const callbackUrl=oauthCallback(env);
   // INTEGRATION-OWN-KEYS (owner 2026-12-28): each organisation can save its own app keys. They go to Vault only; no answer or log carries them.
   if(action==='oauth_app_save'){
   // rule-policy: security integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): Social sign-ins keep using Skyline's app; no configurable value.
    if(!ownKeyProviders.includes(c.connector_id))return json({error:'App keys for this application are managed by Skyline.'},409);
    if(c.status==='disabled')return json({error:'Enable the connection first.'},409);
    const keys=checkAppKeys(body);
    if('error' in keys)return json({error:keys.error},400);
    const current=await admin.rpc('integration_credential_read',{p_connection:c.id,p_kind:'api_key'});check(current.error);
   // rule-policy: security integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): a pasted Stripe API key takes payments, so app keys never replace it; no configurable value.
    if(c.connector_id==='stripe'&&typeof current.data==='string'&&current.data&&!current.data.startsWith('{'))return json({error:'Stripe is connected with an API key. Disconnect it before saving app keys.'},409);
    // New keys drop the earlier sign-in: a token belongs to the app that asked for it. The version stops a save over someone else's change.
    const saved=await admin.rpc('integration_credential_write',{p_connection:c.id,p_kind:'api_key',p_secret:JSON.stringify({version:1,app:keys.app}),p_version:c.updated_at});
    if(saved.error)return json({error:'The keys were not saved. The connection may have just changed. Enter the secret and try again.'},409);
    // Keys without a sign-in are not a working connection yet.
    const flag=await admin.from('integration_connections').update({credential_configured:false}).eq('id',c.id);check(flag.error);
    await log('app_keys_saved');return json({ok:true});
   }
   const stored=await readOAuthCredential(c.id,(name,args)=>admin.rpc(name,args)), own=ownApp(c.connector_id,stored);
   let config;
   try{config=oauthConfig(c.connector_id,env,stored);}catch{/* Report missing app keys below. */}
   if(action==='oauth_setup')return json({callbackUrl,configured:!!config,authorized:!!stored.token,environment:docusignIsProduction(env,own)?'production':'demo',keySource:own?'own':config?'skyline':'none',clientIdHint:own?maskClientId(own.clientId):null});
   if(c.status==='disabled')return json({error:'Enable the connection first.'},409);
   // rule-policy: security integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): says who must add the keys; no configurable value.
   if(!config)return json({error:ownKeyProviders.includes(c.connector_id)?'No app keys are saved yet. Enter your organisation\'s app keys first.':'Skyline is not yet registered with this provider. Ask the platform administrator to add the app registration.'},409);
   if(action==='oauth_start'){
    if(req.headers.get('origin') && req.headers.get('origin')!==new URL(callbackUrl).origin){
     return json({error:'Open the CRM at the domain shown in the redirect URL to sign in.'},409);
    }
    const verifier=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
    const state=crypto.randomUUID()+'.'+await stateHash(verifier);
    const r=await admin.rpc('integration_oauth_state',{p_hash:await stateHash(state),p_connection:c.id,p_user:user.user.id,p_consume:false});check(r.error);
    const latest=await caller.from('integration_connections').select('updated_at').eq('id',c.id).maybeSingle();check(latest.error);
    if(!r.data||latest.data?.updated_at!==c.updated_at)return json({error:'The connection has just changed. Try again.'},409);
    return json({url:authorizeUrl(config,state,await pkceChallenge(verifier)),state,verifier});
   }
   if(typeof body.state!=='string'||typeof body.code!=='string'||body.state.length>200||body.code.length>4000)return json({error:'Invalid authorization response.'},400);
   if(['calendly','social_x'].includes(c.connector_id) && (typeof body.verifier!=='string'||!/^[a-zA-Z0-9_-]{43,128}$/.test(body.verifier)||!body.state.endsWith('.'+await stateHash(body.verifier))))return json({error:'Sign-in session could not be verified. Reconnect.'},409);
   const r=await admin.rpc('integration_oauth_state',{p_hash:await stateHash(body.state),p_connection:c.id,p_user:user.user.id,p_consume:true});check(r.error);
   if(!r.data)return json({error:'Authorization expired, already used, or belongs to a different session. Reconnect.'},409);
   let token;try{token=await exchange(config,body.code,typeof body.verifier==='string'?body.verifier:undefined);}catch{return json({error:'Provider authorization failed. Start Reconnect again.'},409);}
   // Stripe itself named the account. One account belongs to one organisation; its messages find the organisation by it.
   if(token.stripe_account){const set=await admin.rpc('integration_account_set',{p_provider:'stripe',p_account:token.stripe_account,p_confirmed:true,p_actor:user.user.id});if(set.error)return json({error:set.error.code==='23505'?'That Stripe account is already connected to another organisation.':'The Stripe account could not be saved. Start again.'},409);}
   const saved=await admin.rpc('integration_credential_write',{p_connection:c.id,p_kind:'api_key',p_secret:JSON.stringify({version:1,app:own,token}),p_version:c.updated_at});check(saved.error);
   if(token.stripe_account&&!own&&currentRto()?.founding===false&&Deno.env.get('EF_PLATFORM_STRIPE_WEBHOOK_SECRET')){const hook=await admin.from('integration_connections').update({webhook_configured:true}).eq('id',c.id);check(hook.error);}
   await log('oauth_authorized');return json({ok:true});
  }
  if(action==='disable'||action==='enable'){
   const {error}=await admin.from('integration_connections').update({status:action==='disable'?'disabled':'not_connected',updated_at:new Date().toISOString()}).eq('id',c.id);check(error);await log(action==='disable'?'connection_disabled':'connection_enabled');return json({ok:true});
  }
  if(action==='credential'||action==='revoke'||action==='oauth_app_remove'){
   // Disconnect ('revoke') removes the sign-in and keeps the organisation's own app keys; 'oauth_app_remove' removes both.
   const clearing=action!=='credential';
   if(action==='credential'&&c.connector_id!=='stripe')return json({error:'Use Connect to sign in to this provider.'},409);
   const kind=String(body.kind??'api_key'),secret=clearing?'':String(body.secret??'').trim();
   if(action==='credential'&&(!['api_key','webhook_secret'].includes(kind)||secret.length<20||secret.length>8000||/[\r\n]/.test(secret)))return json({error:'Invalid credential format.'},400);
   if(c.connector_id==='stripe'&&action==='credential'&&!(kind==='webhook_secret'?/^whsec_/.test(secret):/^(sk|rk)_(test|live)_/.test(secret)))return json({error:'Enter a Stripe secret/restricted API key or webhook signing secret.'},400);
   // Revoke the access at the provider first (best effort), then delete the stored token.
   let revokeCode='',kept='',own;
   if(oauthProviders.includes(c.connector_id)){
    let stored;
    try{stored=await readOAuthCredential(c.id,(name,args)=>admin.rpc(name,args));}
    // A store that does not answer stops here, so keys that could not be read are never wiped; an unreadable old value is cleared as before.
    catch(e){if(e instanceof Error&&e.message==='credential_store_unavailable')throw e;}
    own=ownApp(c.connector_id,stored);
    if(action==='credential'&&kind==='api_key'&&own)return json({error:'Remove the saved app keys before saving an API key.'},409);
    if(action==='oauth_app_remove'&&!own)return json({error:'No app keys of your own are saved.'},409);
    if(clearing&&stored?.token){try{revokeCode=await revokeAtProvider(oauthConfig(c.connector_id,n=>rtoEnv(n),stored),stored.token);}catch{revokeCode='revoke_failed';}}
    if(action==='revoke'&&own)kept=JSON.stringify({version:1,app:own});
   }else if(action==='oauth_app_remove')return json({error:'This application does not use sign-in authorization.'},400);
   if(c.connector_id==='calendly'){
    // The booking token saved on its own screen goes with Disconnect, as before; removing the app keys leaves it alone.
    if(action==='revoke'){const r=await caller.rpc('cms_integration_secret_set',{p_provider:'calendly',p_tenant:tenant,p_secret:''});check(r.error);}
    const cleared=await admin.rpc('integration_credential_write',{p_connection:c.id,p_kind:'api_key',p_secret:kept});check(cleared.error);
   }else{
    if(c.connector_id==='stripe'&&(clearing||kind==='api_key')){const gone=await admin.rpc('integration_account_drop',{p_provider:'stripe',p_actor:user.user.id});check(gone.error);}
    for(const k of clearing?['api_key','webhook_secret']:[kind]){const {error}=await admin.rpc('integration_credential_write',{p_connection:c.id,p_kind:k,p_secret:clearing&&k==='api_key'?kept:secret});check(error);}}
   if(clearing){
    const r2=await admin.from('integration_connections').update({credential_configured:false,status:c.status==='disabled'?'disabled':'not_connected',updated_at:new Date().toISOString()}).eq('id',c.id);check(r2.error);
    if(revokeCode)await log(revokeCode,revokeCode==='revoke_failed'?'warn':'info');
   }
   await log(action==='oauth_app_remove'?'app_keys_removed':action==='revoke'?'credentials_revoked':'credential_rotated');
   // rule-policy: security integration-own-keys 2026-12-28 owner (INTEGRATION-OWN-KEYS): the same wording after Disconnect and after Remove app keys; no configurable value.
   if(clearing&&revokeCode==='revoke_not_supported')return json({ok:true,providerRevoked:false,message:'Disconnected in Skyline. This provider has no revoke API: remove Skyline from the account\'s connected apps there if required.'});
   if(clearing&&revokeCode==='revoke_failed')return json({ok:true,providerRevoked:false,message:'Disconnected in Skyline, but the provider did not confirm revocation. Remove Skyline from the account\'s connected apps there.'});
   return json({ok:true,...(clearing?{providerRevoked:revokeCode==='revoked'}:{})});
  }
  // AXCELERATE (2026-11-28): Check connection only (GET /courses displayLength=1) through axcelerateClient (GET only, read-only
  // allow-list). The free API caller is gone (owner: no screen runs a custom request in aXcelerate); reading for imports is done by the
  // axcelerate-import function. Tokens never leave this function. axcelerate_call is refused and recorded as a security event.
  if(c.connector_id==='axcelerate'&&action==='axcelerate_call'){
   const ip=(req.headers.get('x-forwarded-for')??'').split(',')[0].trim()||null;
   const ev=await admin.rpc('axcelerate_security_event',{p_connection:c.id,p_user:user.user.id,p_method:String(body.method??'GET').slice(0,10),p_path:String(body.path??'').slice(0,200),p_reason:'custom_request',p_ip:ip});check(ev.error);
   return json({error:'Custom aXcelerate requests are not allowed. Use the Import centre.'},403);
  }
  if(c.connector_id==='axcelerate'&&(action==='test'||action==='retry')){
   if(c.status==='disabled')return json({error:'Enable this connection first.'},409);
   const cred=await admin.rpc('integration_credential_read',{p_connection:c.id,p_kind:'api_key'});check(cred.error);
   const fields=axcelerateFields(cred.data as string|null);
   if(!fields)return json({error:'Save the aXcelerate subdomain, API token and web service token first.'},409);
   const client=axcelerateClient(fields,{timeoutMs:15000,onCall:async(path,status)=>{const rec=await admin.from('axcelerate_api_calls').insert({connection_id:c.id,user_id:user.user.id,method:'GET',path,http_status:status});check(rec.error);}});
   let answer;
   try{answer=await client.get('/courses',{displayLength:'1'});}catch{answer=null;}
   const ok=!!answer&&answer.status>=200&&answer.status<300;
   const rejected=answer?.status===401||answer?.status===403;
   const now=new Date().toISOString();
   const cr=await admin.from('integration_connections').update({status:ok?'connected':'error',...(ok?{last_success_at:now}:{}),updated_at:now}).eq('id',c.id).neq('status','disabled');check(cr.error);
   await log(!answer?'provider_unreachable':ok?'connection_verified':rejected?'credentials_rejected':answer.status===429?'rate_limited':'provider_rejected',ok?'info':'error');
   if(!answer)return json({error:'aXcelerate could not be reached. Check the subdomain and Live / Staging, then try again.'},502);
   if(ok)return json({ok:true});
   return json({error:rejected?'aXcelerate refused the tokens. Check the API token and the web service token (and that the web service user may read courses).':answer.status===429?'aXcelerate rate limit reached (200 requests a minute). Try again shortly.':`aXcelerate answered HTTP ${answer.status}.`},409);
  }
  if((action==='test'||action==='retry')&&c.connector_id==='microsoft365'){
   // 2026-11-20: Microsoft 365 is checked app-only (Email Management's status: connection, consent, domain, licence), one status in both places.
   if(c.status==='disabled')return json({error:'Enable this connection before testing.'},409);
   const s=await microsoft365Status(n=>rtoEnv(n));
   const now=new Date().toISOString();
   const cr=await admin.from('integration_connections').update({status:s.ready?'connected':s.configured?'error':'not_connected',...(s.ready?{last_success_at:now}:{}),updated_at:now}).eq('id',c.id).neq('status','disabled');check(cr.error);
   await log(s.ready?'connection_verified':'microsoft365_not_ready',s.ready?'info':'error');
   return s.ready?json({ok:true,microsoft365:s}):json({error:`Microsoft 365 is not ready: ${s.problems[0]??'check the setup.'}`,microsoft365:s},409);
  }
  if(action==='test'||action==='retry'){
   if(c.status==='disabled')return json({error:'Enable this connection before testing.'},409);
   const {data:settings,error:se}=await caller.from('integration_settings').select('*').maybeSingle();check(se);
   let secret='';
   let docusignProduction=false;
   let stripeAccount:string|undefined;
   const calendlyOAuth=c.connector_id==='calendly' ? await readOAuthCredential(c.id,(name,args)=>admin.rpc(name,args)) : undefined;
   if(c.connector_id==='calendly'&&!calendlyOAuth?.token){
    let q=admin.from('cms_integration_secrets').select('secret').eq('provider','calendly');const r=await q.maybeSingle();check(r.error);secret=r.data?.secret??'';
   }else{
    try{const credential=await accessToken(c,(name,args)=>admin.rpc(name,args),n=>rtoEnv(n));secret=credential.token;c.updated_at=credential.version;docusignProduction=credential.docusignProduction??false;stripeAccount=credential.stripeAccount;}
    catch(e){const code=e instanceof Error?e.message:'';await log('credential_refresh_failed','error');return json({error:code==='oauth_reconnect_required'?'Provider authorization expired or was revoked. Use Reconnect.':code==='oauth_refresh_busy'?'Another authorization refresh is running. Retry shortly.':'Authorization could not be renewed. Check OAuth app settings or reconnect.'},409);}
   }
   const {data:job,error:je}=await admin.from('integration_sync_jobs').insert({connection_id:c.id,operation:'connection_test',status:'running',correlation_id:correlation}).select('id').single();check(je);
   const result=await testProvider(c.connector_id,secret,settings?.timeout_seconds??10,settings?.max_retries??1,fetch,docusignProduction,stripeAccount);
   const now=new Date().toISOString();
   const jr=await admin.from('integration_sync_jobs').update({status:result.ok?'succeeded':'failed',completed_at:now,attempts:result.attempts}).eq('id',job!.id);check(jr.error);
   // Fence stale results against credential rotation / disable / concurrent edits.
   const cr=await admin.from('integration_connections').update({status:result.ok?'connected':secret?'error':'not_connected',...(result.ok?{last_success_at:now}:{}),updated_at:now}).eq('id',c.id).eq('updated_at',c.updated_at).neq('status','disabled');check(cr.error);
   await log(result.code,result.ok?'info':'error');
   const messages:Record<string,string>={credentials_missing:'Not connected yet. Click Connect to sign in.',credentials_rejected:'Provider rejected the authorization. Use Reconnect.',adapter_not_available:'This provider requires its approved authorization adapter before testing.',provider_unavailable:'Provider is temporarily unavailable. Retry later.',provider_unreachable:'Provider could not be reached within the timeout.'};
   return result.ok?json({ok:true}):json({error:messages[result.code]??'Connection test failed.',correlationId:correlation},409);
  }
  return json({error:'Unknown action.'},400);
 }catch{return json({error:'Integration operation could not be completed. Check backend configuration and retry.'},500);}
}));

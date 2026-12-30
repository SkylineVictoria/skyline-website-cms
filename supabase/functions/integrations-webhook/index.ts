import { currentTenant, forTenant } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
// Public provider endpoint; HMAC authentication (Stripe) or a link key (ClickSend delivery reports) replaces user JWT. Stores event metadata, and applies payment events to public.payments
// (payment_apply_stripe: idempotent, so Stripe's retries leave a settled payment as it is). The signature check is inlined so the
// function deploys as one file; it is the same check as ../_shared/integrations/signature.ts.
const PAYMENT_EVENTS=['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired','payment_intent.succeeded','payment_intent.payment_failed','charge.succeeded','charge.updated','charge.refunded'];
async function verifyStripeSignature(raw:string, header:string, secret:string, now=Date.now()):Promise<boolean>{
 const entries=header.split(',').map(x=>x.split('='));const timestamps=entries.filter(([k])=>k==='t');
 if(timestamps.length!==1||!/^\d+$/.test(timestamps[0][1]??''))return false;
 const timestamp=Number(timestamps[0][1]);if(Math.abs(now/1000-timestamp)>300)return false;
 const signatures=entries.filter(([k,v])=>k==='v1'&&/^[a-f0-9]{64}$/i.test(v)).map(([,v])=>Uint8Array.from(v.match(/../g)!.map(b=>parseInt(b,16))));
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 for(const signature of signatures)if(await crypto.subtle.verify('HMAC',key,signature,new TextEncoder().encode(`${timestamp}.${raw}`)))return true;
 return false;
}
// The connection in the address says which RTO; the provider's signature is then checked with that RTO's own secret.
// MULTI-TENANT phase 5: payment news of connected Stripe accounts arrives at one address (?source=stripe-connect), signed for Skyline's app. The signature is checked
// first; then the account Stripe named decides the organisation. An organisation id in the message is never read.
const isConnect=(req:Request)=>new URL(req.url).searchParams.get('source')==='stripe-connect';
async function readBody(req:Request):Promise<string|null>{
 if(Number(req.headers.get('content-length')??0)>1048576)return null;
 const reader=req.body?.getReader();if(!reader)return '';const chunks:Uint8Array[]=[];let length=0;
 while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>1048576){await reader.cancel();return null;}chunks.push(value);}
 const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return new TextDecoder().decode(bytes);
}
async function connectAccount(req:Request):Promise<string|null>{
 const secret=Deno.env.get('EF_PLATFORM_STRIPE_WEBHOOK_SECRET')??'',raw=await readBody(req);
 if(!secret||!raw||!await verifyStripeSignature(raw,req.headers.get('stripe-signature')??'',secret))return null;
 try{const account=JSON.parse(raw).account;return typeof account==='string'&&/^acct_[A-Za-z0-9]+$/.test(account)?account:'none';}catch{return null;}
}
const ofConnection=async(req:Request):Promise<[string,string]|null>=>{if(isConnect(req)){const account=await connectAccount(req);return account?['stripe_account',account]:null;}const id=new URL(req.url).searchParams.get('connection')??'';return /^[0-9a-f-]{36}$/i.test(id)?['connection',id]:null;};
Deno.serve(forTenant(async(req:Request)=>{
 const answer=(status:number)=>new Response(JSON.stringify({received:status===200}),{status,headers:{'Content-Type':'application/json'}});
 if(req.method!=='POST')return answer(405);
 const connect=isConnect(req);
 // A signed message about an account no organisation has connected is acknowledged and dropped; an unsigned one is refused.
 if(!currentTenant())return connect?answer(await connectAccount(req)?200:401):answer(new URL(req.url).searchParams.get('connection')?401:400);
 try{
  let id=new URL(req.url).searchParams.get('connection')??'';
  if(!connect&&! /^[0-9a-f-]{36}$/i.test(id))return answer(400);
  if(!connect&&!req.body)return answer(400);
  const raw=await readBody(req);if(raw===null)return answer(413);
  const db=createClient(Deno.env.get('SUPABASE_URL')??'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{auth:{persistSession:false}});
  // The client reads this organisation's rows only, so the Stripe connection found for a connected account is its own.
  const wanted=db.from('integration_connections').select('id,status,connector_id,webhook_configured');
  const {data:c,error}=await (connect?wanted.eq('connector_id','stripe').eq('tenant_id',currentTenant()!):wanted.eq('id',id)).maybeSingle();
  if(connect)id=c?.id??'';
  // SMS-DELIVERY-REPORTS (2026-11-26): ClickSend delivery reports (form-encoded or JSON, one report or a list). ClickSend does not sign
  // them: the link carries a key (sms_receipt_key_rotate) checked by sms_receipt_apply against its stored SHA-256.
  if(!error&&c&&c.connector_id==='clicksend'){
   const key=new URL(req.url).searchParams.get('key')??'';if(!/^[0-9a-f]{48}$/.test(key))return answer(401);
   let reports:Record<string,unknown>[]=[];
   try{const j=JSON.parse(raw);reports=Array.isArray(j)?j:Array.isArray(j?.data)?j.data:Array.isArray(j?.messages)?j.messages:[j];}
   catch{reports=[Object.fromEntries(new URLSearchParams(raw))];}
   const text=(v:unknown)=>typeof v==='string'||typeof v==='number'?String(v).slice(0,200):'';
   for(const r of reports.slice(0,100)){
    if(!r||typeof r!=='object')continue;
    const mid=text(r.message_id??r.messageid);if(!/^[A-Za-z0-9-]{8,64}$/.test(mid))continue;
    const applied=await db.rpc('sms_receipt_apply',{p_key:key,p_message_id:mid,p_status:text(r.status),p_code:text(r.status_code),p_text:text(r.status_text??r.error_text)});
    if(applied.error)return answer(503);
    if(applied.data==='refused')return answer(401);
   }
   return answer(200);
  }
  if(error||!c||c.connector_id!=='stripe'||c.status==='disabled'||(!connect&&!c.webhook_configured))return answer(401);
  const secret=connect?{error:null,data:Deno.env.get('EF_PLATFORM_STRIPE_WEBHOOK_SECRET')??''}:await db.rpc('integration_credential_read',{p_connection:id,p_kind:'webhook_secret'});
  if(secret.error||!secret.data||!await verifyStripeSignature(raw,req.headers.get('stripe-signature')??'',secret.data))return answer(401);
  const event=JSON.parse(raw);
  if(typeof event.id!=='string'||!/^evt_[A-Za-z0-9]+$/.test(event.id)||typeof event.type!=='string'||! /^[a-z0-9_.]{1,120}$/.test(event.type))return answer(400);
  const saved=await db.rpc('integration_receive_event',{p_connection:id,p_id:event.id,p_type:event.type});
  if(saved.error&&saved.error.code!=='23505')return answer(503);
  // PAYMENT-CHARTS (chart 04, 2026-12-09): a repeated delivery of an event already processed is acknowledged and not applied again.
  const seen=await db.from('integration_webhook_events').select('status').eq('connection_id',id).eq('provider_event_id',event.id).maybeSingle();
  if(!seen.error&&seen.data?.status==='processed')return answer(200);
  if(PAYMENT_EVENTS.includes(event.type)&&event.data?.object&&typeof event.data.object==='object'){
   // Idempotent: applying the same event twice leaves the payment as it is. A failure makes Stripe retry.
   const applied=await db.rpc('payment_apply_stripe',{p_connection:id,p_type:event.type,p_object:event.data.object});
   if(applied.error)return answer(503);
   await db.from('integration_webhook_events').update({status:'processed',verified_at:new Date().toISOString()}).eq('connection_id',id).eq('provider_event_id',event.id);
  }
  // COMMISSION-RUNS (owner 2026-12-18): a Stripe payout paid into the bank (or failed) goes to payments payout_apply, which lists the payout's
  // balance transactions and matches their card payments with the bank on the payout date (or undoes that match), no Accountant needed.
  if((event.type==='payout.paid'||event.type==='payout.failed')&&typeof event.data?.object?.id==='string'){
   const kicked=await db.rpc('payment_payout_dispatch',{p_connection:id,p_payout:event.data.object.id,p_event:event.type});
   if(kicked.error)return answer(503);
   await db.from('integration_webhook_events').update({status:'processed',verified_at:new Date().toISOString()}).eq('connection_id',id).eq('provider_event_id',event.id);
  }
  return answer(200);
 }catch{return answer(500);}
}, { find: ofConnection, allowNone: () => true }));

// payments: Stripe Checkout for things people pay for in Skyline (signing requests today, the offer letter's initial deposit among them).
// Saved into the repo 2026-11-16 from the hosted v1 (deployed by the payments backend session) with the receipt URL additions.
// OFFER-PAY-GATE (2026-11-16): status / confirm / checkout also answer `offer` (offer_signing_state): signed, deposit verified, accepted.
// verify_jwt = true. A link holder (signer, no account) calls with the anon key plus the token of their emailed signing link, exactly like
// document-signing. Administrators call with their session.
// Actions
//   status   {token}                 what is owed on this signing request (link holder)
//   checkout {token, returnUrl}      a Stripe Checkout URL for it (link holder)
//   confirm  {token}                 after the redirect back: re-reads the session from Stripe and records it (link holder)
//   refresh  {paymentId}             same as confirm, for an administrator
//   webhook_sync {tenantId}          creates or updates the Stripe webhook endpoint with the payment events (integration administrator)
//   invoice_checkout {invoiceId, returnUrl}  PAYMENT-PLANS: a Stripe Checkout URL for the full balance of the signed-in student's plan invoice
//   invoice_confirm {paymentId}      after the redirect back: re-reads that payment from Stripe and records it (the student who owns it)
// PAYMENT-CHARTS (2026-12-09, charts 01 / 04 / 05D)
//   link_status   {token}             the permanent pay link (no account): what is overdue now, as one combined request
//   link_checkout {token, returnUrl}  a Stripe Checkout URL for the current request (stale sessions of replaced requests are expired first)
//   link_confirm  {token, paymentId}  after the redirect back: re-reads that payment from Stripe and records it
//   (INITIAL-FEES, owner 2026-12-11: an application's initial-fees link uses the same actions; link_checkout then takes {amountCents},
//    the first part or more up to the balance, and the Checkout is created only now, never before the click)
//   (OFFER-SIGN-PAY, client 2026-12-16: the amount is the one due now, worked out by the database (initial_fee_link_payment); amountCents is
//    optional and refused when it differs. link_status expires the Stripe sessions of any other amount first.)
//   initial_expire {applicationId}   an administrator, right after splitting the initial payment: expires the open Stripe sessions of the old amount
//   instalment_checkout {instalmentId, returnUrl}  the signed-in student pays one upcoming instalment early, its full amount only
//   refund_execute {refundId, paymentId, amountCents}  the Accountant pays an approved refund back to the card (Stripe refund)
//   settlement_sync {}                the daily cron (service caller): Stripe fee, net and payout of card payments; pending card refunds
//   payout_apply {connectionId, payoutId} a Stripe payout event (service caller, via payment_payout_dispatch): match or unmatch its payments
// Secrets come from Vault through integration_credential_read and never leave this function. Amounts come only from public.payments.
import { currentRto, currentTenant, forTenant, ownAddress } from "../_shared/tenant.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { isServiceCaller } from "../_shared/service-role.ts";
import { functionUrl } from "../_shared/function-region.ts";
import { ownApp, parseOAuthCredential, type OAuthCredential } from "../_shared/integrations/oauth.ts";
import { rtoEnv, rtoZone } from "../_shared/per-rto.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-tenant-domain",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^(?:[a-f0-9]{64}|[A-Za-z0-9_-]{43})$/;
const LINK_INVALID = "This signing link is invalid or expired.";
const PAY_LINK_INVALID = "This payment link is not valid. Use the link in your latest email, or sign in to Fees & payments.";
const PAY_TOKEN = /^[a-f0-9]{48}$/;
const melbourneDay = (seconds: number) => new Intl.DateTimeFormat("en-CA", { timeZone: rtoZone() }).format(new Date(seconds * 1000));
const PAYABLE = ["pending", "open", "failed"];
// charge.succeeded / charge.updated carry the receipt URL of a paid deposit (OFFER-DEPOSIT).
export const WEBHOOK_EVENTS = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed",
  "checkout.session.expired", "payment_intent.succeeded", "payment_intent.payment_failed", "charge.succeeded", "charge.updated", "charge.refunded",
  "invoice.paid", "invoice.payment_failed", "customer.subscription.updated", "customer.subscription.deleted",
  // COMMISSION-RUNS (2026-12-18): payout events match card payments with the bank (integrations-webhook -> payout_apply).
  "payout.paid", "payout.failed"];

class Fail extends Error { constructor(message: string, readonly status = 400) { super(message); } }
const sha256Hex = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

type Payment = { id: string; tenant_id: string | null; connection_id: string | null; subject_type: string; subject_id: string; description: string; amount_cents: number;
  currency: string; timing: string; status: string; payer_email: string | null; stripe_checkout_session_id: string | null; checkout_url: string | null;
  checkout_expires_at: string | null; checkout_count: number; paid_at: string | null; failure_reason: string | null; amount_paid_cents: number | null; livemode: boolean | null; receipt_url?: string | null };

/** Where Stripe may send the payer back to: the CMS, any slit.edu.au site, local development, plus EF_PAYMENT_RETURN_ORIGINS (comma separated). */
function returnUrlAllowed(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 2000) return null;
  let u: URL; try { u = new URL(raw); } catch { return null; }
  if (u.username || u.password) return null;
  const extra = (rtoEnv("EF_PAYMENT_RETURN_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (ownAddress(raw) && (u.protocol === "https:" || u.hostname.endsWith(".localhost") || u.hostname === "127.0.0.1")) return u;
  if (!currentRto()?.founding) return null;
  const allowed = new Set(["https://skyline-website-cms.vercel.app", ...extra]);
  if (allowed.has(u.origin)) return u;
  if (u.protocol === "https:" && (u.hostname === "slit.edu.au" || u.hostname.endsWith(".slit.edu.au"))) return u;
  if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return u;
  return null;
}

Deno.serve(forTenant(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL") ?? "", anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "", serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const authorization = req.headers.get("Authorization") ?? "";
  const caller = createClient(url, anon, { global: { headers: { Authorization: authorization,
    ...(req.headers.get("x-tenant-domain") ? { "x-tenant-domain": req.headers.get("x-tenant-domain")! } : {}) } }, auth: { persistSession: false } });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 64) || null;

  // ---------------------------------------------------------------- shared helpers
  const stripeKey = async (connectionId: string) => {
    const r = await db.rpc("integration_credential_read", { p_connection: connectionId, p_kind: "api_key" });
    if (r.error || typeof r.data !== "string" || !r.data) throw new Fail("Online payment is not set up yet. Please contact us.", 503);
    const raw = r.data as string;
    if (!raw.startsWith("{")) return { key: raw, account: undefined as string | undefined };
    // Signed in with Stripe (Connect): the platform key acting on the connected account. INTEGRATION-OWN-KEYS: the platform is the organisation's own app when it has one, else Skyline's.
    let stored: OAuthCredential;
    try { stored = parseOAuthCredential(raw); } catch { throw new Fail("Online payment is not set up correctly. Please contact us.", 503); }
    const account = stored?.token?.stripe_account, platform = ownApp("stripe", stored)?.clientSecret ?? rtoEnv("EF_STRIPE_CLIENT_SECRET") ?? "";
    if (!account || !/^acct_[A-Za-z0-9]+$/.test(account) || !platform) throw new Fail("Online payment is not set up correctly. Please contact us.", 503);
    return { key: platform, account };
  };
  const stripe = async (connectionId: string, method: "GET" | "POST", path: string, form?: URLSearchParams, idempotency?: string) => {
    const { key, account } = await stripeKey(connectionId);
    const response = await fetch(`https://api.stripe.com/v1/${path}`, { method, body: form,
      headers: { Authorization: `Bearer ${key}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(account ? { "Stripe-Account": account } : {}),
        ...(idempotency ? { "Idempotency-Key": idempotency } : {}), "Stripe-Version": "2024-06-20" },
      signal: AbortSignal.timeout(15000), redirect: "error" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = body?.error?.code ?? body?.error?.type ?? response.status;
      await db.from("integration_logs").insert({ connection_id: connectionId, connector_id: "stripe", severity: "error", code: `payments_${String(code).slice(0, 60)}`,
        correlation_id: crypto.randomUUID() });
      throw new Fail(response.status === 401 || response.status === 403 ? "Online payment is not available right now. Please contact us." : "Stripe could not process this request. Please try again.", 502);
    }
    return body;
  };
  const stripeConnection = async (tenant: string | null) => {
    if (tenant && tenant !== currentTenant()) return null; // always the RTO of this request, never another one's account
    const { data, error } = await db.from("integration_connections").select("id,status,tenant_id").eq("connector_id", "stripe").maybeSingle();
    if (error) throw new Fail("Online payment is not available right now.", 503);
    return data && data.status === "connected" ? data as { id: string; status: string; tenant_id: string | null } : null;
  };
  const loadPayment = async (column: "id" | "subject_id", value: string) => {
    let q = db.from("payments").select("*").eq(column, value);
    if (column === "subject_id") q = q.eq("subject_type", "sign_request");
    const { data, error } = await q.maybeSingle();
    if (error) throw new Fail("The payment could not be loaded.", 500);
    return data as Payment | null;
  };
  // OFFER-PAY-GATE: what the signing page may know about an offer letter's own state (signed, deposit verified, accepted) and the
  // institution's name and logo. Service-role RPC; the link holder proved the signing token first. Null when the database has not got it yet.
  const offerState = async (requestId: string) => {
    const r = await db.rpc("offer_signing_state", { p_request: requestId });
    return r.error || !r.data || typeof r.data !== "object" ? null : r.data as Record<string, unknown>;
  };
  const view = (p: Payment | null, ready: boolean, signState?: string, offer: Record<string, unknown> | null = null) => {
    if (!p || p.status === "canceled") return { required: false, payment: null, offer };
    const paid = p.status === "paid";
    return { required: true, stripeReady: ready, offer,
      mustPayBeforeSigning: p.timing === "before_sign" && !paid,
      canPay: ready && PAYABLE.includes(p.status) && (signState === undefined || ["sent", "viewed", "partial", "signed"].includes(signState)),
      payment: { id: p.id, description: p.description, amountCents: p.amount_cents, currency: p.currency.toUpperCase(), timing: p.timing, status: p.status,
        paidAt: p.paid_at, amountPaidCents: p.amount_paid_cents, failureReason: p.failure_reason, testMode: p.livemode === false, receiptUrl: p.receipt_url ?? null } };
  };
  const syncFromStripe = async (p: Payment) => {
    if (!p.stripe_checkout_session_id || !p.connection_id || p.status === "paid") return p;
    // The intent and its latest charge come with the session, so the receipt URL is recorded even when no webhook is set up yet.
    const session = await stripe(p.connection_id, "GET", `checkout/sessions/${encodeURIComponent(p.stripe_checkout_session_id)}?expand[]=payment_intent.latest_charge`);
    const r = await db.rpc("payment_apply_stripe", { p_connection: p.connection_id, p_type: "checkout.session.retrieved", p_object: session });
    if (r.error) throw new Fail("The payment could not be recorded. Please try again.", 500);
    return (await loadPayment("id", p.id)) ?? p;
  };

  // A Stripe Checkout session for a payment (reused while it is still open on the same connection). Concurrent first clicks share the
  // idempotency key (checkout_count), so two tabs get the same session.
  const openCheckout = async (p: Payment, connectionId: string, back: URL, email: string | null, successParams: Record<string, string> = {}) => {
    if (p.status === "open" && p.checkout_url && p.connection_id === connectionId && p.checkout_expires_at && Date.parse(p.checkout_expires_at) > Date.now() + 120000) {
      return p.checkout_url;
    }
    const success = new URL(back.href); success.searchParams.set("payment", "success");
    for (const [k, v] of Object.entries(successParams)) success.searchParams.set(k, v);
    const cancel = new URL(back.href); cancel.searchParams.set("payment", "cancelled");
    const form = new URLSearchParams({
      mode: "payment",
      "adaptive_pricing[enabled]": "false", // STRIPE-AUD-ONLY (2026-12-18): charge in the payment's currency (AUD), never converted to the payer's local currency
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": p.currency,
      "line_items[0][price_data][unit_amount]": String(p.amount_cents),
      "line_items[0][price_data][product_data][name]": p.description.slice(0, 250),
      client_reference_id: p.id,
      "metadata[payment_id]": p.id,
      "metadata[subject_type]": p.subject_type,
      "metadata[subject_id]": p.subject_id,
      "payment_intent_data[metadata][payment_id]": p.id,
      "payment_intent_data[metadata][subject_id]": p.subject_id,
      "payment_intent_data[description]": p.description.slice(0, 500),
      success_url: success.href,
      cancel_url: cancel.href,
      expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
    });
    if (email) form.set("customer_email", email);
    const attempt = p.checkout_count + 1;
    const session = await stripe(connectionId, "POST", "checkout/sessions", form, `skyline-checkout-${p.id}-${attempt}-${p.amount_cents}-${p.currency}`);
    if (typeof session.url !== "string" || typeof session.id !== "string") throw new Fail("Stripe returned an unexpected response. Please try again.", 502);
    const { data: claimed, error: ue } = await db.from("payments").update({ status: "open", connection_id: connectionId, stripe_checkout_session_id: session.id,
      checkout_url: session.url, checkout_expires_at: new Date(Number(session.expires_at) * 1000).toISOString(), checkout_count: attempt,
      livemode: session.livemode === true, failure_reason: null, updated_at: new Date().toISOString() })
      .eq("id", p.id).eq("checkout_count", p.checkout_count).neq("status", "paid").select("id");
    if (ue) throw new Fail("The payment could not be started. Please try again.", 500);
    if (!claimed?.length) {
      const latest = await loadPayment("id", p.id);
      if (latest?.checkout_url) return latest.checkout_url;
      throw new Fail("The payment changed. Please reload the page.", 409);
    }
    return session.url as string;
  };
  const connectionFor = async (p: Payment) => (await stripeConnection(p.tenant_id)) ?? (p.tenant_id ? await stripeConnection(null) : null);
  const rate = async (key: string, limit: number) => {
    const r = await db.rpc("signing_service", { p_action: "rate", p_hash: null, p_id: null, p_data: { key, limit, seconds: 600 } });
    return r.data === false;
  };
  // A refund transaction's Stripe refund, by its id or the metadata the refund was made with.
  const refundStatus = (status: unknown) => status === "succeeded" ? "succeeded" : status === "failed" || status === "canceled" ? "failed" : "pending";

  try {
    const raw = await req.text(); if (raw.length > 8000) return json({ error: "Request too large." }, 413);
    let body: Record<string, unknown>; try { body = JSON.parse(raw); } catch { return json({ error: "Invalid JSON." }, 400); }
    const action = String(body.action ?? "");

    // ---------------------------------------------------------------- link holders
    if (["status", "checkout", "confirm"].includes(action)) {
      const token = String(body.token ?? "");
      if (ip && await rate(`pay:${ip.replace(/[^A-Za-z0-9.:_-]/g, "").slice(0, 60) || "unknown"}`, 60)) throw new Fail("Too many requests. Please wait a few minutes and try again.", 429);
      if (!TOKEN.test(token)) throw new Fail(LINK_INVALID, 403);
      const hash = await sha256Hex(token);
      // The signing service validates the link (live token, open or completed request, not expired) the same way the signing page does.
      const opened = await db.rpc("signing_service", { p_action: "open", p_hash: hash, p_id: null, p_data: { ip } });
      if (opened.error) throw new Fail(/invalid or expired/.test(opened.error.message) ? LINK_INVALID : opened.error.message, 403);
      const record = opened.data as { id: string; state: string; title: string; recipient: { email: string } };
      let p = await loadPayment("subject_id", record.id);
      const connection = p ? await stripeConnection(p.tenant_id) : null;

      if (action === "status") return json(view(p, !!connection, record.state, await offerState(record.id)));
      if (!p || p.status === "canceled") throw new Fail("There is nothing to pay for this document.", 404);

      if (action === "confirm") {
        // Reading the session back applies it through payment_apply_stripe, so a verified deposit accepts the signed offer here too.
        p = await syncFromStripe(p);
        return json(view(p, !!connection, record.state, await offerState(record.id)));
      }

      // checkout
      if (p.status === "paid") return json({ ...view(p, !!connection, record.state, await offerState(record.id)), alreadyPaid: true });
      if (p.status === "processing") throw new Fail("Your payment is being processed. Check back shortly.", 409);
      if (!connection) throw new Fail("Online payment is not set up yet. Please contact us.", 503);
      if (!["sent", "viewed", "partial", "signed"].includes(record.state)) throw new Fail("This document is not open for payment.", 409);
      const back = returnUrlAllowed(body.returnUrl);
      if (!back) throw new Fail("Invalid return address.", 400);
      // Reuse a session that is still open on the same connection.
      if (p.status === "open" && p.checkout_url && p.connection_id === connection.id && p.checkout_expires_at && Date.parse(p.checkout_expires_at) > Date.now() + 120000) {
        return json({ url: p.checkout_url });
      }
      const success = new URL(back.href); success.searchParams.set("payment", "success");
      const cancel = new URL(back.href); cancel.searchParams.set("payment", "cancelled");
      const form = new URLSearchParams({
        mode: "payment",
        "adaptive_pricing[enabled]": "false", // STRIPE-AUD-ONLY (2026-12-18): charge in the payment's currency (AUD), never converted to the payer's local currency
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": p.currency,
        "line_items[0][price_data][unit_amount]": String(p.amount_cents),
        "line_items[0][price_data][product_data][name]": p.description.slice(0, 250),
        client_reference_id: p.id,
        "metadata[payment_id]": p.id,
        "metadata[subject_type]": p.subject_type,
        "metadata[subject_id]": p.subject_id,
        "payment_intent_data[metadata][payment_id]": p.id,
        "payment_intent_data[metadata][subject_id]": p.subject_id,
        "payment_intent_data[description]": `${p.description} (${record.title})`.slice(0, 500),
        success_url: success.href,
        cancel_url: cancel.href,
        expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
      });
      const email = p.payer_email || record.recipient?.email;
      if (email) form.set("customer_email", email);
      const attempt = p.checkout_count + 1;
      const session = await stripe(connection.id, "POST", "checkout/sessions", form, `skyline-checkout-${p.id}-${attempt}-${p.amount_cents}-${p.currency}`);
      if (typeof session.url !== "string" || typeof session.id !== "string") throw new Fail("Stripe returned an unexpected response. Please try again.", 502);
      const { data: claimed, error: ue } = await db.from("payments").update({ status: "open", connection_id: connection.id, stripe_checkout_session_id: session.id,
        checkout_url: session.url, checkout_expires_at: new Date(Number(session.expires_at) * 1000).toISOString(), checkout_count: attempt,
        livemode: session.livemode === true, failure_reason: null, updated_at: new Date().toISOString() })
        .eq("id", p.id).eq("checkout_count", p.checkout_count).neq("status", "paid").select("id");
      if (ue) throw new Fail("The payment could not be started. Please try again.", 500);
      if (!claimed?.length) {
        const latest = await loadPayment("id", p.id);
        if (latest?.checkout_url) return json({ url: latest.checkout_url });
        throw new Fail("The payment changed. Please reload the page.", 409);
      }
      return json({ url: session.url });
    }

    // ---------------------------------------------------------------- the permanent pay link (chart 04): no account, the emailed token
    if (["link_status", "link_checkout", "link_confirm"].includes(action)) {
      const token = String(body.token ?? "");
      if (ip && await rate(`paylink:${ip.replace(/[^A-Za-z0-9.:_-]/g, "").slice(0, 60) || "unknown"}`, 60)) throw new Fail("Too many requests. Please wait a few minutes and try again.", 429);
      if (!PAY_TOKEN.test(token)) throw new Fail(PAY_LINK_INVALID, 403);
      const { data: initialLink } = await db.from("initial_fee_links").select("application_id").eq("token", token).maybeSingle();
      const initial = !!initialLink;
      const status = async () => {
        const r = await db.rpc(initial ? "initial_fee_link_status" : "payment_link_status", { p_token: token });
        if (r.error) throw new Fail(r.error.code === "P0002" ? PAY_LINK_INVALID : "The payment details could not be loaded. Please try again.", r.error.code === "P0002" ? 403 : 500);
        return r.data as Record<string, unknown>;
      };
      const expireStale = async () => {
        if (!initial) return;
        const stale = await db.rpc("initial_fee_link_stale_sessions", { p_token: token, p_amount: null });
        for (const x of (Array.isArray(stale.data) ? stale.data : []) as { connectionId: string; sessionId: string }[]) {
          try { await stripe(x.connectionId, "POST", `checkout/sessions/${encodeURIComponent(x.sessionId)}/expire`, new URLSearchParams()); } catch { /* already expired or completed */ }
        }
      };
      if (action === "link_status") { await expireStale(); return json(await status()); }
      if (action === "link_confirm") {
        if (typeof body.paymentId !== "string" || !UUID.test(body.paymentId)) throw new Fail("Select a payment.");
        let own: { id: string } | null = null;
        if (initial) {
          ({ data: own } = await db.from("payments").select("id").eq("id", body.paymentId).eq("application_id", initialLink.application_id).maybeSingle());
        } else {
          const { data: link } = await db.from("payment_links").select("enrolment_id").eq("token", token).maybeSingle();
          if (!link) throw new Fail(PAY_LINK_INVALID, 403);
          ({ data: own } = await db.from("payments").select("id").eq("id", body.paymentId).eq("intake_enrolment_id", link.enrolment_id).maybeSingle());
        }
        if (!own) throw new Fail("Payment not found.", 404);
        const p = await loadPayment("id", body.paymentId);
        const after = p ? await syncFromStripe(p) : null;
        return json({ ...(await status()), payment: after ? { id: after.id, status: after.status, receiptUrl: after.receipt_url ?? null } : null });
      }
      // link_checkout: sessions of replaced requests are expired first, so an old amount cannot be paid any more.
      const back = returnUrlAllowed(body.returnUrl);
      if (!back) throw new Fail("Invalid return address.", 400);
      // OFFER-SIGN-PAY: the database works out the amount due now; a number sent from the page is only checked against it.
      const amountCents = body.amountCents == null ? null : Number(body.amountCents);
      if (initial && amountCents != null && (!Number.isInteger(amountCents) || amountCents < 50)) throw new Fail("The amount is not valid.");
      const stale = initial
        ? await db.rpc("initial_fee_link_stale_sessions", { p_token: token, p_amount: amountCents })
        : await db.rpc("payment_link_stale_sessions", { p_token: token });
      for (const x of (Array.isArray(stale.data) ? stale.data : []) as { connectionId: string; sessionId: string }[]) {
        try { await stripe(x.connectionId, "POST", `checkout/sessions/${encodeURIComponent(x.sessionId)}/expire`, new URLSearchParams()); } catch { /* already expired or completed */ }
      }
      const prepared = initial
        ? await db.rpc("initial_fee_link_payment", { p_token: token, p_amount: amountCents })
        : await db.rpc("payment_link_payment", { p_token: token });
      if (prepared.error || typeof prepared.data !== "string") {
        throw new Fail(prepared.error?.code === "P0002" ? PAY_LINK_INVALID : prepared.error?.message ?? "The payment could not be started.", prepared.error?.code === "P0002" ? 403 : 409);
      }
      const p = await loadPayment("id", prepared.data);
      if (!p) throw new Fail("The payment could not be started.", 500);
      const connection = await connectionFor(p);
      if (!connection) throw new Fail("Online payment is not set up yet. Please contact us.", 503);
      return json({ url: await openCheckout(p, connection.id, back, p.payer_email, { paymentId: p.id }) });
    }

    // ---------------------------------------------------------------- the daily settlement cron (service caller, no user)
    if (action === "settlement_sync") {
      if (!isServiceCaller(authorization, serviceKey, url)) throw new Fail("Service caller required.", 403);
      const pending = await db.rpc("payment_settlement_pending");
      const rows = (Array.isArray(pending.data) ? pending.data : []) as { id: string; connectionId: string; intentId: string; txn: string | null; needPayout: boolean }[];
      const payouts = new Map<string, Map<string, { payout: string; on: string }>>();
      const payoutMap = async (connectionId: string) => {
        if (payouts.has(connectionId)) return payouts.get(connectionId)!;
        const map = new Map<string, { payout: string; on: string }>();
        const list = await stripe(connectionId, "GET", "payouts?limit=10&status=paid");
        for (const po of (Array.isArray(list?.data) ? list.data : []).slice(0, 10)) {
          const txns = await stripe(connectionId, "GET", `balance_transactions?payout=${encodeURIComponent(po.id)}&limit=100`);
          for (const t of Array.isArray(txns?.data) ? txns.data : []) if (typeof t.id === "string") map.set(t.id, { payout: po.id, on: melbourneDay(Number(po.arrival_date)) });
        }
        payouts.set(connectionId, map);
        return map;
      };
      let recorded = 0, refunds = 0;
      for (const row of rows.slice(0, 50)) {
        try {
          let txn = row.txn, fee: number | null = null, net: number | null = null;
          if (!txn) {
            const pi = await stripe(row.connectionId, "GET", `payment_intents/${encodeURIComponent(row.intentId)}?expand[]=latest_charge.balance_transaction`);
            const bt = pi?.latest_charge?.balance_transaction;
            if (bt && typeof bt === "object" && typeof bt.id === "string") { txn = bt.id; fee = Number(bt.fee); net = Number(bt.net); }
          }
          if (!txn) continue;
          const hit = row.needPayout ? (await payoutMap(row.connectionId)).get(txn) : undefined;
          const r = await db.rpc("payment_settlement_record", { p_payment: row.id, p_fee: fee, p_net: net, p_txn: txn, p_payout: hit?.payout ?? null, p_settled: hit?.on ?? null });
          if (!r.error) recorded++;
        } catch { /* the next run tries again */ }
      }
      // Card refunds Stripe had not finished (or a call that timed out): found by the transaction id in the refund's metadata.
      const { data: open } = await db.from("finance_refund_transactions").select("id,payment_id,stripe_refund_id").eq("status", "pending").eq("method", "stripe").limit(20);
      for (const t of open ?? []) {
        try {
          const { data: y } = await db.from("payments").select("connection_id,stripe_payment_intent_id").eq("id", t.payment_id).maybeSingle();
          if (!y?.connection_id || !y.stripe_payment_intent_id) continue;
          const list = await stripe(y.connection_id, "GET", `refunds?payment_intent=${encodeURIComponent(y.stripe_payment_intent_id)}&limit=100`);
          const hit = (Array.isArray(list?.data) ? list.data : []).find((x: { id: string; metadata?: Record<string, string> }) => x.id === t.stripe_refund_id || x.metadata?.refund_tx === t.id);
          if (!hit) continue;
          const st = refundStatus(hit.status);
          if (st === "pending") continue;
          const r = await db.rpc("finance_refund_tx_result", { p_tx: t.id, p_status: st, p_stripe_id: hit.id, p_failure: st === "failed" ? String(hit.failure_reason ?? hit.status).slice(0, 200) : null });
          if (!r.error) refunds++;
        } catch { /* the next run tries again */ }
      }
      return json({ ok: true, payments: rows.length, recorded, refunds });
    }

    // COMMISSION-RUNS (owner 2026-12-18): one Stripe payout event (integrations-webhook -> payment_payout_dispatch), service caller only.
    // payout.paid: the payout's balance transactions (every page) are matched to their payments with the payout's arrival date (Melbourne),
    // which matches them with the bank; a charge the database does not know is looked up for its payment intent. payout.failed / canceled:
    // the match is undone (payment_payout_failed). Stripe is read, never written.
    if (action === "payout_apply") {
      if (!isServiceCaller(authorization, serviceKey, url)) throw new Fail("Service caller required.", 403);
      const connectionId = String(body.connectionId ?? ""), payoutId = String(body.payoutId ?? "");
      if (!UUID.test(connectionId) || !/^po_[A-Za-z0-9]{6,80}$/.test(payoutId)) throw new Fail("A Stripe payout is needed.");
      const po = await stripe(connectionId, "GET", `payouts/${encodeURIComponent(payoutId)}`);
      if (po?.status === "failed" || po?.status === "canceled") {
        const failed = await db.rpc("payment_payout_failed", { p_connection: connectionId, p_payout: payoutId,
          p_reason: String(po.failure_message ?? po.failure_code ?? po.status).slice(0, 300) });
        if (failed.error) throw new Fail("The failed payout could not be recorded.", 500);
        return json({ ok: true, payout: payoutId, failed: failed.data });
      }
      if (po?.status !== "paid") return json({ ok: true, payout: payoutId, waiting: String(po?.status ?? "unknown") });
      const arrival = melbourneDay(Number(po.arrival_date));
      type Txn = { id: string; type: string; source: string; intent?: string };
      const txns: Txn[] = [];
      let after = "";
      for (let page = 0; page < 20; page++) {
        const list = await stripe(connectionId, "GET", `balance_transactions?payout=${encodeURIComponent(payoutId)}&limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ""}`);
        const data = (Array.isArray(list?.data) ? list.data : []) as { id?: unknown; type?: unknown; source?: unknown }[];
        for (const t of data) {
          if (typeof t.id !== "string") continue;
          const source = typeof t.source === "string" ? t.source : String((t.source as { id?: unknown } | null)?.id ?? "");
          txns.push({ id: t.id, type: String(t.type ?? ""), source });
        }
        if (!list?.has_more || !data.length) break;
        after = String(data[data.length - 1].id);
      }
      const first = await db.rpc("payment_payout_record", { p_connection: connectionId, p_payout: payoutId, p_arrival: arrival, p_txns: txns });
      if (first.error) throw new Fail("The payout could not be recorded.", 500);
      const unknown = ((first.data?.unknown ?? []) as Txn[]).filter((t) => /^ch_[A-Za-z0-9]+$/.test(t.source)).slice(0, 50);
      const more: Txn[] = [];
      for (const t of unknown) {
        try {
          const charge = await stripe(connectionId, "GET", `charges/${encodeURIComponent(t.source)}`);
          if (typeof charge?.payment_intent === "string") more.push({ ...t, intent: charge.payment_intent });
        } catch { /* left for the daily settlement check */ }
      }
      let second: unknown = null;
      if (more.length) {
        const again = await db.rpc("payment_payout_record", { p_connection: connectionId, p_payout: payoutId, p_arrival: arrival, p_txns: more });
        if (!again.error) second = again.data;
      }
      return json({ ok: true, payout: payoutId, arrival, transactions: txns.length, matched: first.data?.matched ?? 0, carriedBack: first.data?.carriedBack ?? 0,
        byIntent: (second as { matched?: number } | null)?.matched ?? 0 });
    }

    // ---------------------------------------------------------------- administrators
    if (!authorization.startsWith("Bearer ")) throw new Fail("Sign in required.", 401);
    const { data: user, error: userError } = await caller.auth.getUser();
    if (userError || !user.user) throw new Fail("Sign in required.", 401);

    // PAYMENT-PLANS (owner 2026-12-07): the signed-in student pays a payment plan invoice by card, the full balance only.
    if (action === "invoice_checkout" || action === "invoice_confirm") {
      if (action === "invoice_confirm") {
        if (typeof body.paymentId !== "string" || !UUID.test(body.paymentId)) throw new Fail("Select a payment.");
        const owns = await caller.rpc("portal_owns_payment", { p_payment: body.paymentId });
        if (owns.error || owns.data !== true) throw new Fail("Payment not found.", 404);
        const p = await loadPayment("id", body.paymentId);
        if (!p) throw new Fail("Payment not found.", 404);
        const after = await syncFromStripe(p);
        return json({ status: after.status, receiptUrl: after.receipt_url ?? null });
      }
      if (typeof body.invoiceId !== "string" || !UUID.test(body.invoiceId)) throw new Fail("Select an invoice.");
      const back = returnUrlAllowed(body.returnUrl);
      if (!back) throw new Fail("Invalid return address.", 400);
      // The database checks the invoice is the student's, open and part of a plan, and gives the payment for its full balance.
      const prepared = await caller.rpc("portal_invoice_payment", { p_invoice: body.invoiceId });
      if (prepared.error || typeof prepared.data !== "string") throw new Fail(prepared.error?.message ?? "The payment could not be started.", 409);
      const p = await loadPayment("id", prepared.data);
      if (!p) throw new Fail("The payment could not be started.", 500);
      const connection = (await stripeConnection(p.tenant_id)) ?? (p.tenant_id ? await stripeConnection(null) : null);
      if (!connection) throw new Fail("Online payment is not set up yet. Please contact us.", 503);
      if (p.status === "open" && p.checkout_url && p.connection_id === connection.id && p.checkout_expires_at && Date.parse(p.checkout_expires_at) > Date.now() + 120000) {
        return json({ url: p.checkout_url });
      }
      const success = new URL(back.href); success.searchParams.set("payment", "success"); success.searchParams.set("paymentId", p.id);
      const cancel = new URL(back.href); cancel.searchParams.set("payment", "cancelled");
      const form = new URLSearchParams({
        mode: "payment",
        "adaptive_pricing[enabled]": "false", // STRIPE-AUD-ONLY (2026-12-18): charge in the payment's currency (AUD), never converted to the payer's local currency
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": p.currency,
        "line_items[0][price_data][unit_amount]": String(p.amount_cents),
        "line_items[0][price_data][product_data][name]": p.description.slice(0, 250),
        client_reference_id: p.id,
        "metadata[payment_id]": p.id,
        "metadata[subject_type]": p.subject_type,
        "metadata[subject_id]": p.subject_id,
        "payment_intent_data[metadata][payment_id]": p.id,
        "payment_intent_data[metadata][subject_id]": p.subject_id,
        "payment_intent_data[description]": p.description.slice(0, 500),
        success_url: success.href,
        cancel_url: cancel.href,
        expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
      });
      if (p.payer_email) form.set("customer_email", p.payer_email);
      const attempt = p.checkout_count + 1;
      const session = await stripe(connection.id, "POST", "checkout/sessions", form, `skyline-checkout-${p.id}-${attempt}-${p.amount_cents}-${p.currency}`);
      if (typeof session.url !== "string" || typeof session.id !== "string") throw new Fail("Stripe returned an unexpected response. Please try again.", 502);
      const { data: claimed, error: ue } = await db.from("payments").update({ status: "open", connection_id: connection.id, stripe_checkout_session_id: session.id,
        checkout_url: session.url, checkout_expires_at: new Date(Number(session.expires_at) * 1000).toISOString(), checkout_count: attempt,
        livemode: session.livemode === true, failure_reason: null, updated_at: new Date().toISOString() })
        .eq("id", p.id).eq("checkout_count", p.checkout_count).neq("status", "paid").select("id");
      if (ue) throw new Fail("The payment could not be started. Please try again.", 500);
      if (!claimed?.length) {
        const latest = await loadPayment("id", p.id);
        if (latest?.checkout_url) return json({ url: latest.checkout_url });
        throw new Fail("The payment changed. Please reload the page.", 409);
      }
      return json({ url: session.url });
    }

    // PAYMENT-CHARTS (clarification 3): one upcoming instalment paid early, exactly its amount. The database refuses a paid, overdue or
    // paused instalment and reuses the instalment's pending payment, so a second tab gets the same Checkout session.
    if (action === "instalment_checkout") {
      if (typeof body.instalmentId !== "string" || !UUID.test(body.instalmentId)) throw new Fail("Select an instalment.");
      const back = returnUrlAllowed(body.returnUrl);
      if (!back) throw new Fail("Invalid return address.", 400);
      const prepared = await caller.rpc("portal_instalment_pay", { p_instalment: body.instalmentId });
      if (prepared.error || typeof prepared.data !== "string") throw new Fail(prepared.error?.message ?? "The payment could not be started.", 409);
      const p = await loadPayment("id", prepared.data);
      if (!p) throw new Fail("The payment could not be started.", 500);
      if (p.status === "paid") throw new Fail("This instalment is already paid.", 409);
      if (p.status === "processing") throw new Fail("Your payment is being processed. Check back shortly.", 409);
      const connection = await connectionFor(p);
      if (!connection) throw new Fail("Online payment is not set up yet. Please contact us.", 503);
      return json({ url: await openCheckout(p, connection.id, back, p.payer_email, { paymentId: p.id }) });
    }

    // PAYMENT-CHARTS (chart 05D): the Accountant pays an approved refund back to the card it came from. The database checks the role
    // (never in Switch view), the approval, the amount left and the payment; the Stripe call is idempotent on the transaction id.
    if (action === "refund_execute") {
      if (typeof body.refundId !== "string" || !UUID.test(body.refundId) || typeof body.paymentId !== "string" || !UUID.test(body.paymentId)) throw new Fail("Select the refund and the payment.");
      const amount = Number(body.amountCents);
      if (!Number.isInteger(amount) || amount <= 0) throw new Fail("Enter the amount.");
      const prep = await caller.rpc("finance_refund_prepare", { p_refund: body.refundId, p_payment: body.paymentId, p_amount: amount });
      if (prep.error || !prep.data) throw new Fail(prep.error?.message ?? "The refund could not be started.", prep.error?.code === "42501" ? 403 : 409);
      const tx = prep.data as { txId: string; connectionId: string; paymentIntent: string; amountCents: number; number: string };
      let refund: Record<string, unknown>;
      try {
        refund = await stripe(tx.connectionId, "POST", "refunds", new URLSearchParams({ payment_intent: tx.paymentIntent, amount: String(tx.amountCents),
          "metadata[refund_tx]": tx.txId, "metadata[refund_number]": tx.number, reason: "requested_by_customer" }), `skyline-refund-${tx.txId}`);
      } catch (error) {
        // Stripe refused it: the transaction fails and the Accountant can try again. A timeout stays pending for the daily check.
        if (error instanceof Fail) await db.rpc("finance_refund_tx_result", { p_tx: tx.txId, p_status: "failed", p_stripe_id: null, p_failure: error.message.slice(0, 200) });
        throw error;
      }
      const st = refundStatus(refund.status);
      const r = await db.rpc("finance_refund_tx_result", { p_tx: tx.txId, p_status: st, p_stripe_id: typeof refund.id === "string" ? refund.id : null,
        p_failure: st === "failed" ? String(refund.failure_reason ?? refund.status).slice(0, 200) : null });
      if (r.error) throw new Fail("Stripe made the refund, but it could not be recorded. It will be picked up by the daily check.", 500);
      return json({ status: st, result: r.data });
    }

    if (action === "initial_expire") {
      const admin = await caller.rpc("cms_is_admin");
      if (admin.data !== true) throw new Fail("Administrator access required.", 403);
      if (typeof body.applicationId !== "string" || !UUID.test(body.applicationId)) throw new Fail("Select an application.");
      const { data: link } = await db.from("initial_fee_links").select("token").eq("application_id", body.applicationId).maybeSingle();
      if (!link) return json({ expired: 0 });
      const stale = await db.rpc("initial_fee_link_stale_sessions", { p_token: link.token, p_amount: null });
      let expired = 0;
      for (const x of (Array.isArray(stale.data) ? stale.data : []) as { connectionId: string; sessionId: string }[]) {
        try { await stripe(x.connectionId, "POST", `checkout/sessions/${encodeURIComponent(x.sessionId)}/expire`, new URLSearchParams()); expired++; } catch { /* already expired or completed */ }
      }
      return json({ expired });
    }

    if (action === "refresh") {
      const admin = await caller.rpc("cms_is_admin");
      if (admin.data !== true) throw new Fail("Administrator access required.", 403);
      if (typeof body.paymentId !== "string" || !UUID.test(body.paymentId)) throw new Fail("Select a payment.");
      const p = await loadPayment("id", body.paymentId);
      if (!p) throw new Fail("Payment not found.", 404);
      const after = await syncFromStripe(p);
      return json(view(after, true));
    }

    if (action === "webhook_sync") {
      const tenant = currentTenant();
      const allowed = await caller.rpc("integration_can_manage", { p_tenant: tenant });
      if (allowed.data !== true) throw new Fail("Administrator access required.", 403);
      const connection = await stripeConnection(tenant);
      if (!connection) throw new Fail("Connect and test Stripe first.", 409);
      const { key, account } = await stripeKey(connection.id);
      // MULTI-TENANT: payment news of a connected account arrives at Skyline's one Stripe address, signed; there is nothing to register per organisation.
      if (account && !currentRto()?.founding) {
        if (!Deno.env.get("EF_PLATFORM_STRIPE_WEBHOOK_SECRET")) throw new Fail("Skyline's Stripe address for connected accounts is not set up yet. Ask the platform administrator.", 409);
        return json({ ok: true, updated: true, events: WEBHOOK_EVENTS });
      }
      if (account || !key) throw new Fail("Webhooks need a Stripe secret or restricted API key on this connection.", 409);
      const endpoint = functionUrl(url, `integrations-webhook?connection=${connection.id}`);
      const { data: existing } = await db.from("integration_webhook_registrations").select("id,provider_id").eq("connection_id", connection.id).maybeSingle();
      const events = new URLSearchParams(); WEBHOOK_EVENTS.forEach((e) => events.append("enabled_events[]", e));
      if (existing?.provider_id) {
        try {
          // AU-REGION: registering again also moves the endpoint to its Sydney address.
          const update = new URLSearchParams(events); update.set("url", endpoint);
          await stripe(connection.id, "POST", `webhook_endpoints/${encodeURIComponent(existing.provider_id)}`, update);
          await db.from("integration_webhook_registrations").update({ event_types: WEBHOOK_EVENTS, endpoint_url: endpoint }).eq("id", existing.id);
          await db.from("integration_logs").insert({ connection_id: connection.id, connector_id: "stripe", severity: "info", code: "webhook_events_updated", correlation_id: crypto.randomUUID() });
          return json({ ok: true, updated: true, events: WEBHOOK_EVENTS });
        } catch { await db.from("integration_webhook_registrations").delete().eq("id", existing.id); /* endpoint gone at Stripe: create a new one below */ }
      }
      const form = new URLSearchParams(events); form.set("url", endpoint); form.set("description", "Skyline payments and signing");
      const created = await stripe(connection.id, "POST", "webhook_endpoints", form, `skyline-webhook-${connection.id}-${Date.now().toString().slice(0, -5)}`);
      if (typeof created.id !== "string" || typeof created.secret !== "string") throw new Fail("Unexpected response from Stripe.", 502);
      const stored = await db.rpc("integration_credential_write", { p_connection: connection.id, p_kind: "webhook_secret", p_secret: created.secret });
      if (stored.error) throw new Fail("The webhook secret could not be stored.", 500);
      await db.from("integration_webhook_registrations").insert({ connection_id: connection.id, provider_id: created.id, endpoint_url: endpoint, event_types: WEBHOOK_EVENTS });
      await db.from("integration_logs").insert({ connection_id: connection.id, connector_id: "stripe", severity: "info", code: "webhook_registered", correlation_id: crypto.randomUUID() });
      return json({ ok: true, created: true, events: WEBHOOK_EVENTS });
    }

    throw new Fail("Unknown action.");
  } catch (error) {
    if (error instanceof Fail) return json({ error: error.message }, error.status);
    return json({ error: "The payment request could not be completed. Please try again." }, 500);
  }
}));

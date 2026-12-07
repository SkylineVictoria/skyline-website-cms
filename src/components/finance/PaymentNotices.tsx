// PAYMENT-PLANS (owner, 2026-12-07: "in place of emails use the portal dashboard"; "payment: use our Stripe and Sign modules").
// PaymentNoticeBanner: the most urgent open payment notice on every page of the student portal. MyPaymentPlan (My fees): the open plan
// invoices with "Pay by card" (Stripe Checkout, the full balance only), every notice with "I have read this", and the plan's schedule.
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { formatMoney } from "@/lib/signingApi";
import { NOTICE_LABEL, STAGE, confirmInvoicePayment, markNoticeRead, payInvoice, portalPayments, type PortalNotice, type PortalPayments } from "@/lib/paymentPlans";

const money = (cents: number) => formatMoney(cents, "AUD");
const day = (value: string | null | undefined) => (value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "—");
const when = (value: string) => new Date(value).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" });
const URGENCY = ["final", "warning_2", "warning_1", "reminder_1d", "reminder_3d", "invoice"];

/** The open notice to show first: the most serious stage of an invoice that is still owing. */
function topNotice(data: PortalPayments): PortalNotice | null {
  const open = data.notices.filter((n) => !n.closed && n.kind !== "paid");
  return open.sort((a, b) => URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind) || b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

export function PaymentNoticeBanner() {
  const [data, setData] = useState<PortalPayments | null>(null);
  const { pathname } = useLocation();
  useEffect(() => { let live = true; portalPayments().then((d) => { if (live) setData(d); }).catch(() => undefined); return () => { live = false; }; }, [pathname]);
  if (!data || pathname.startsWith("/agency/fees")) return null;
  const n = topNotice(data);
  if (!n) return null;
  const serious = n.kind === "final" || n.kind === "warning_1" || n.kind === "warning_2";
  return <div role={serious ? "alert" : "status"} data-testid="payment-notice-banner"
    className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm ${n.kind === "final" ? "border-red-400 bg-red-50 text-red-900" : serious ? "border-amber-400 bg-amber-50 text-amber-950" : "border-primary-200 bg-primary-50 text-foreground-900"}`}>
    <span><strong>{n.title}.</strong> {n.kind === "final" ? "Please read this notice now." : "Open My fees to see the invoice and pay."}</span>
    <Link to="/agency/fees" className="rounded-md bg-primary-600 px-3 py-2 font-semibold text-white hover:bg-primary-700">View and pay</Link>
  </div>;
}

export function MyPaymentPlan() {
  const [data, setData] = useState<PortalPayments | null>(null);
  const [error, setError] = useState(""); const [info, setInfo] = useState(""); const [busy, setBusy] = useState<string | null>(null);
  const location = useLocation(); const navigate = useNavigate();
  const load = useCallback(() => portalPayments().then((d) => { setData(d); setError(""); }).catch((e) => setError(e instanceof Error ? e.message : "Your payments could not be loaded.")), []);
  useEffect(() => { void load(); }, [load]);
  // Back from Stripe: record the payment, then show the result.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const outcome = params.get("payment"), paymentId = params.get("paymentId");
    if (!outcome) return;
    navigate({ pathname: location.pathname }, { replace: true });
    if (outcome === "cancelled") { setInfo("The card payment was cancelled. Nothing was charged."); return; }
    if (outcome === "success" && paymentId) {
      setInfo("Checking your payment…");
      confirmInvoicePayment(paymentId).then((r) => setInfo(r?.status === "paid" ? "Thank you: your payment is received and the invoice is paid." : "Your payment is being processed. This page updates once it is confirmed."))
        .catch(() => setInfo("Your payment is being processed. This page updates once it is confirmed.")).finally(() => void load());
    }
  }, [location.search, location.pathname, navigate, load]);
  const pay = async (invoiceId: string) => {
    setBusy(invoiceId); setError("");
    try { window.location.assign(await payInvoice(invoiceId)); } catch (e) { setError(e instanceof Error ? e.message : "The card payment could not start."); setBusy(null); }
  };
  const read = async (id: string) => { try { await markNoticeRead(id); await load(); } catch { /* the notice stays unread */ } };
  if (!data && !error) return null;
  if (data && !data.notices.length && !data.plans.length) return null;
  const n = data ? topNotice(data) : null;
  return <div className="space-y-4" data-testid="my-payment-plan">
    {info ? <p role="status" className="rounded-lg border border-primary-200 bg-primary-50 p-3 text-sm">{info}</p> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-300 p-3 text-sm text-red-700">{error}</p> : null}
    {n ? <section className={`rounded-xl border-2 p-4 ${n.kind === "final" ? "border-red-500" : "border-amber-400"} bg-white`} data-testid="payment-notice-current">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className={`text-lg font-semibold ${n.kind === "final" ? "text-red-800" : "text-foreground-900"}`}>{n.title}</h2>
        <span className="text-xs text-foreground-600">{when(n.createdAt)}</span></div>
      <p className="mt-2 text-sm leading-relaxed">{n.body}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {!n.readAt ? <button type="button" onClick={() => void read(n.id)} className="rounded-md border border-background-300 px-3 py-2 text-sm font-medium hover:bg-background-100">I have read this notice</button>
          : <span className="self-center text-xs text-foreground-600">Read {when(n.readAt)}</span>}
      </div>
    </section> : null}
    {data?.open.map((o) => <section key={o.invoiceId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-background-200 bg-white p-4">
      <div><div className="font-semibold">Invoice {o.number}</div><div className="text-sm text-foreground-600">{STAGE[o.stage]?.label} · pay by {day(o.dueDate)}. Part payments are not accepted.</div></div>
      <div className="flex items-center gap-3"><span className="text-xl font-bold">{money(o.balanceCents)}</span>
        <button type="button" disabled={busy === o.invoiceId} onClick={() => void pay(o.invoiceId)} data-testid="pay-invoice"
          className="rounded-md bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60">{busy === o.invoiceId ? "Opening…" : "Pay by card"}</button></div>
    </section>)}
    {data?.plans.map((p, k) => <section key={k} className="rounded-xl border border-background-200 bg-white p-4 text-sm">
      <h2 className="font-semibold">My payment plan · {p.planName}{p.courseCode ? ` · ${p.courseCode}` : ""}</h2>
      <p className="text-foreground-600">{p.status === "awaiting_signature" ? "Please sign your payment plan agreement (My documents). Invoices start once it is signed." : p.signedAt ? `Agreement signed ${when(p.signedAt)}.` : ""}</p>
      <ul className="mt-2 space-y-0.5">{(p.instalments ?? []).map((i) => <li key={i.seq}>Instalment {i.seq}: {money(i.amountCents)} · due {day(i.dueDate)} · {STAGE[i.stage]?.label}</li>)}</ul>
    </section>)}
    {data && data.notices.length > 1 ? <section className="rounded-xl border border-background-200 bg-white p-4 text-sm">
      <h2 className="mb-2 font-semibold">Payment notices</h2>
      <ul className="space-y-2">{data.notices.map((x) => <li key={x.id}>
        <details><summary className="cursor-pointer">{NOTICE_LABEL[x.kind]} · {when(x.createdAt)} · {x.readAt ? "read" : "not read"}</summary><p className="mt-1 leading-relaxed text-foreground-700">{x.body}</p>
          {!x.readAt ? <button type="button" onClick={() => void read(x.id)} className="mt-1 text-xs font-semibold text-primary-700 hover:underline">I have read this</button> : null}</details></li>)}</ul>
    </section> : null}
  </div>;
}

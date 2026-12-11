// PAYMENT-CHARTS (2026-12-09): Student portal › Fees & payments, per Qualification (public.portal_my_payments): the plan and its
// instalments, invoices and receipts, credit notes, fees charged and the initial fees (non-tuition). Overdue tuition and late fees are ONE
// combined payment request, paid with the Qualification's permanent pay link (payments link_checkout); an upcoming instalment can be paid
// early, exactly its amount (instalment_checkout). A new plan version after a variation asks for an acknowledgement. "Request help" opens
// the Fees & payments request form in a drawer. Bank details only when staff allowed a bank transfer; otherwise card only.
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { PortalModal } from "@/pages/agency/components/PortalUI";
import FeeRequestForm from "@/components/support/FeeRequestForm";
import { openQualificationDocument } from "@/lib/qualification";
import PortalPlanCard, { InvoiceRows, type PlanHandlers } from "@/components/finance/PortalPlanCard";
import FeeSummaryCard from "@/components/finance/FeeSummaryCard";
import { myFeeSummary, type FeeSummary } from "@/lib/feeSummary";
import {
  STAGE_LABEL, acknowledgePlan, earlyAmount, confirmMyPayment, ddmmyyyy, downloadInvoice, downloadReceipt, isInitialFees, linkCheckout, linkConfirm, money, myInvoices, myNotices,
  myPayments, needsAcknowledgement, overdueStage, payInstalmentEarly, payInvoiceNow, payLinkToken, tsDay,
  type MyPaymentsData, type PortalInstalment, type PortalInvoice, type PortalNotice, type PortalPlan, type PortalRequest,
} from "@/lib/portalPayments";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const btn = "rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60";

/** Overdue tuition and late fees of one Qualification: the amount, what it is made of, the stage and Pay now. */
function OverdueRequest({ request, stage, busy, onPay }: { request: PortalRequest; stage: PortalNotice | null; busy: boolean; onPay: () => void }) {
  // The case (stage, its deadline) from portal_my_payments; the latest warning notice only when the case is not given.
  const k = request.case ?? null;
  const stageKind = k?.stage ?? stage?.kind ?? null;
  const final = stageKind === "final" || stageKind === "urgent_review";
  const firstDue = request.items.map((x) => x.dueDate).filter(Boolean).sort()[0] ?? null;
  const stageText = k ? [STAGE_LABEL[k.stage] ?? k.stage, k.paused ? "paused" : k.stageDueOn && k.stage !== "urgent_review" ? `pay by ${ddmmyyyy(k.stageDueOn)}` : "",
    k.lateFeesCents > 0 ? `late fees so far ${money(k.lateFeesCents)}` : ""].filter(Boolean).join(" · ")
    : stage ? `${STAGE_LABEL[stage.kind] ?? stage.title} sent ${tsDay(stage.createdAt)}` : "Overdue";
  return <div className={`mt-3 rounded-lg border-2 p-3 ${final ? "border-red-500 bg-red-50" : "border-amber-400 bg-amber-50"}`} role="alert" data-testid="overdue-request">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className={`text-base font-semibold ${final ? "text-red-900" : "text-amber-950"}`}>Overdue: {money(request.amountCents)} to pay now</p>
        <p className="text-xs text-foreground-700">{stageText}{firstDue ? ` · overdue since ${ddmmyyyy(firstDue)}` : ""}</p>
      </div>
      <button type="button" className={btn} disabled={busy} onClick={onPay} data-testid="pay-overdue">{busy ? "Opening…" : `Pay now ${money(request.amountCents)}`}</button>
    </div>
    <ul className="mt-2 divide-y divide-amber-200 text-sm">{request.items.map((x) => <li key={x.invoiceId} className="flex justify-between gap-2 py-1">
      <span>{x.kind === "late_fee" ? "Late payment fee" : x.description || "Tuition"}{x.invoiceNumber ? <span className="ml-1 font-mono text-xs text-foreground-500">{x.invoiceNumber}</span> : null}
        {x.dueDate ? <span className="ml-1 text-xs text-foreground-600">due {ddmmyyyy(x.dueDate)}</span> : null}</span><span>{money(x.amountCents)}</span></li>)}</ul>
    <p className="mt-2 text-xs text-foreground-700">This is one payment for everything overdue in this course. If you cannot pay, use Request help (payment extension or hardship).</p>
  </div>;
}

function AcknowledgeBanner({ plan, busy, onAck }: { plan: PortalPlan; busy: boolean; onAck: () => void }) {
  const v = plan.versions.find((x) => x.version === plan.version);
  return <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary-300 bg-primary-50 p-3" data-testid="plan-acknowledge">
    <span><strong>Your payment plan changed</strong> (version {plan.version}{v ? `, ${tsDay(v.at)}` : ""}).{v?.reason ? ` ${v.reason}.` : ""} Check the new instalments below, then confirm you have seen them.</span>
    <button type="button" className={btn} disabled={busy} onClick={onAck}>{busy ? "Saving…" : "I have reviewed my new plan"}</button>
  </div>;
}

export default function MyPayments() {
  const [data, setData] = useState<MyPaymentsData | null>(null);
  const [invoices, setInvoices] = useState<PortalInvoice[]>([]);
  const [notices, setNotices] = useState<PortalNotice[]>([]);
  const [summary, setSummary] = useState<FeeSummary | null>(null);
  const [error, setError] = useState(""); const [info, setInfo] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [early, setEarly] = useState<PortalInstalment | null>(null);
  const [help, setHelp] = useState<string | null>(null); // the enrolment the request is about ("" = choose)
  const location = useLocation(); const navigate = useNavigate();
  const load = useCallback(async () => {
    try {
      const [d, v, n, fs] = await Promise.all([myPayments(), myInvoices().catch(() => [] as PortalInvoice[]), myNotices().catch(() => [] as PortalNotice[]),
        myFeeSummary().catch(() => null)]);
      setData(d); setInvoices(v); setNotices(n); setSummary(fs); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Your payments could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  // Back from Stripe: re-read the payment (the webhook may take a moment), show the result, refresh.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const outcome = params.get("payment"), paymentId = params.get("paymentId"), token = params.get("paylink");
    if (!outcome) return;
    navigate({ pathname: location.pathname }, { replace: true });
    if (outcome === "cancelled") { setInfo("The card payment was cancelled. Nothing was charged."); return; }
    if (outcome !== "success" || !paymentId) return;
    setInfo("Checking your payment…");
    void (async () => {
      let status = "";
      try {
        for (let attempt = 0; attempt < 6; attempt++) {
          status = token ? (await linkConfirm(token, paymentId)).payment?.status ?? "" : (await confirmMyPayment(paymentId)).status;
          if (!["open", "processing", "pending"].includes(status)) break;
          await wait(2500);
        }
      } catch { /* shown below as processing */ }
      setInfo(status === "paid" ? "Thank you: your payment is received. Your receipt is under Payments and receipts."
        : status === "failed" || status === "canceled" ? "The payment was not completed. You can try again." : "Your payment is being processed. This page shows it as paid once it is confirmed.");
      await load();
    })();
  }, [location.search, location.pathname, navigate, load]);

  const back = (extra: Record<string, string> = {}) => { const u = new URL(`${window.location.origin}${location.pathname}`); for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v); return u.href; };
  const start = async (key: string, run: () => Promise<string>) => {
    if (busy) return;
    setBusy(key); setError(""); setInfo("");
    try { window.location.assign(await run()); } catch (e) { setError(e instanceof Error ? e.message : "The card payment could not start."); setBusy(null); }
  };
  const payOverdue = (r: PortalRequest) => { const token = payLinkToken(r.payUrl); void start(`req-${r.id}`, () => linkCheckout(token, back({ paylink: token }))); };
  const payEarly = (i: PortalInstalment) => { setEarly(null); void start(`early-${i.id}`, () => payInstalmentEarly(i.id, back())); };
  // INITIAL-FEES part 2: a charged library or custom fee, its invoice's full balance (the database gives the amount).
  const payFee = (invoiceId: string) => void start(`fee-${invoiceId}`, () => payInvoiceNow(invoiceId, back()));
  const pdf = async (key: string, run: () => Promise<void>) => { setBusy(key); setError(""); try { await run(); } catch (e) { setError(e instanceof Error ? e.message : "The PDF could not be made."); } finally { setBusy(null); } };
  const ack = async (p: PortalPlan) => { setBusy(`ack-${p.id}`); setError(""); try { await acknowledgePlan(p.id, p.version); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); } finally { setBusy(null); } };
  const h: PlanHandlers = { busy, onPayEarly: setEarly, onInvoice: (id) => void pdf(`inv-${id}`, () => downloadInvoice(id)), onReceipt: (id) => void pdf(`rec-${id}`, () => downloadReceipt(id)),
    onDocument: (id) => void pdf(`doc-${id}`, () => openQualificationDocument(id)), onPayFee: payFee };

  if (!data && !error) return <p className="text-sm text-foreground-600">Loading your payments…</p>;
  const plans = data?.plans ?? [];
  // Invoices outside the schedule and the fees charged, placed under their Qualification by the plan's own invoice list (kind from the
  // database); by course code only when a plan has no invoice list.
  const chargeInvoices = new Set(plans.flatMap((p) => p.charges.map((c) => c.invoiceId)).filter(Boolean));
  const loose = invoices.filter((v) => v.status !== "void" && !v.planInstalmentId && !chargeInvoices.has(v.id));
  const kindOf = new Map(plans.flatMap((p) => (p.invoices ?? []).map((x) => [x.id, x.kind] as const)));
  const ofPlan = (p: PortalPlan, v: PortalInvoice) => (p.invoices ? p.invoices.some((x) => x.id === v.id) : v.courseCode === p.courseCode);
  const unmatched = loose.filter((v) => !plans.some((p) => ofPlan(p, v)));
  const initial = (v: PortalInvoice) => isInitialFees(v, kindOf.get(v.id));
  const enrolments = plans.map((p) => ({ id: p.enrolmentId, label: [p.courseCode, p.courseTitle].filter(Boolean).join(" ") || "Course" }));
  return <div className="space-y-4" data-testid="my-payments">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-background-200 bg-white p-4 text-sm">
      <span>{data?.bank ? <><strong>Pay by card</strong> (Pay now / Pay early) <strong>or bank transfer:</strong> {data.bank.accountName} · BSB {data.bank.bsb} · Account {data.bank.accountNumber}. Use the invoice number as the reference.</>
        : <>Payments are made online by card with <strong>Pay now</strong> or <strong>Pay early</strong>. Card details go to Stripe, never to us.</>}</span>
      <button type="button" onClick={() => setHelp(plans.length === 1 ? plans[0].enrolmentId : "")} className="rounded-md border border-background-300 px-3 py-2 font-semibold hover:bg-background-100" data-testid="fees-request-help">
        <i className="ri-question-answer-line mr-1" aria-hidden="true" />Request help</button>
    </div>
    {info ? <p role="status" className="rounded-lg border border-primary-200 bg-primary-50 p-3 text-sm" data-testid="payment-result">{info}</p> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-300 p-3 text-sm text-red-700">{error}</p> : null}
    {summary ? <FeeSummaryCard summary={summary} busy={busy} onPay={(d) => payFee(d.invoiceId)} testId="my-fee-summary" /> : null}
    {plans.map((p) => {
      const request = data?.requests.find((r) => r.enrolmentId === p.enrolmentId);
      const mine = loose.filter((v) => ofPlan(p, v));
      return <PortalPlanCard key={p.id} plan={p} h={h} initialFees={mine.filter(initial)} otherInvoices={mine.filter((v) => !initial(v))}
        top={<>{needsAcknowledgement(p) ? <AcknowledgeBanner plan={p} busy={busy === `ack-${p.id}`} onAck={() => void ack(p)} /> : null}
          {request ? <OverdueRequest request={request} stage={overdueStage(notices, plans.length > 1 ? p.courseCode : null)} busy={busy === `req-${request.id}`} onPay={() => payOverdue(request)} /> : null}</>} />;
    })}
    {/* An open request of a Qualification without a visible plan (e.g. a completed plan with a late fee). */}
    {(data?.requests ?? []).filter((r) => !plans.some((p) => p.enrolmentId === r.enrolmentId)).map((r) => <section key={r.id} className="rounded-xl border border-background-200 bg-white p-4 text-sm">
      <h2 className="text-base font-semibold">{r.courseCode ?? "Course"}</h2>
      <OverdueRequest request={r} stage={overdueStage(notices, r.courseCode)} busy={busy === `req-${r.id}`} onPay={() => payOverdue(r)} /></section>)}
    {unmatched.length ? <section className="rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid="my-unplanned-invoices">
      <h2 className="text-base font-semibold">{plans.length ? "Other invoices" : "Your invoices"}</h2>
      <InvoiceRows invoices={unmatched} h={h} /></section> : null}
    {data && !plans.length && !unmatched.length && !data.requests.length ? <p className="rounded-xl border border-background-200 bg-white p-4 text-sm text-foreground-600">You have no payment plan or invoices yet.</p> : null}

    <PortalModal open={!!early} title="Pay an instalment early" onClose={() => setEarly(null)}
      footer={early ? <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => setEarly(null)} className="rounded-md border border-background-300 px-4 py-2 text-sm font-semibold">Cancel</button>
        <button type="button" className={btn} disabled={!!busy} onClick={() => payEarly(early)} data-testid="pay-early-confirm">Pay {money(earlyAmount(early))} by card</button></div> : null}>
      {early ? <p className="text-sm">You are paying <strong>{money(earlyAmount(early))}</strong> for instalment {early.n}, due {ddmmyyyy(early.payBy)}. This is the full amount of the instalment;
        it cannot be split or changed. You go to Stripe to pay by card and then come back here.</p> : null}
    </PortalModal>
    {help !== null ? <Drawer title="Request help: Fees & payments" width="narrow" onClose={() => setHelp(null)} testId="fees-help-drawer">
      <FeeRequestForm title="What do you need?" enrolments={enrolments} enrolmentId={help} onCancel={() => setHelp(null)}
        onCreated={(_id, ref) => { setHelp(null); setInfo(`Your request ${ref} is sent. Student Services replies under Support tickets.`); }} />
    </Drawer> : null}
  </div>;
}

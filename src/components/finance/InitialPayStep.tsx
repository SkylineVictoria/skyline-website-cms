// OFFER-SIGN-PAY (client 2026-12-16): "Pay your initial fees", step 2 of the offer signing page and the whole of an application's pay link
// (/pay/<token>). The amount is the one due now, worked out by the database (the full initial fees, or an Admin's split first part, then the
// rest); the student cannot change it. Pay opens a Stripe Checkout created at that moment for that amount; "Pay later" closes the page.
// Back from Stripe (?payment=success&paymentId=…) the payment is confirmed and the page shows Initial payment done, or what is still to pay.
// rule-policy: technical offer-sign-pay 2026-12-16 owner (OFFER-SIGN-PAY): amounts come from the database (initial_fee_totals); layout only.
import { useCallback, useEffect, useRef, useState } from "react";
import { BrandLoader } from "@/components/ui/LoadingState";
import { ddmmyyyy, linkCheckout, linkConfirm, linkStatus, money, type LinkStatus } from "@/lib/portalPayments";

const card = "rounded-xl border border-background-200 bg-white p-4 sm:p-5";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** ?payment=success|cancelled&paymentId=… from a Stripe return to this page; removed from the address once read. */
function takeReturn(): { outcome: string | null; paymentId: string | null } {
  const u = new URL(window.location.href);
  const out = { outcome: u.searchParams.get("payment"), paymentId: u.searchParams.get("paymentId") };
  if (out.paymentId) { u.searchParams.delete("payment"); u.searchParams.delete("paymentId"); window.history.replaceState(null, "", u.href); }
  return out;
}
/** Where Stripe sends the student back: this page without any earlier return parameters (the signing link keeps its #t=…). */
const returnUrl = () => { const u = new URL(window.location.href); u.searchParams.delete("payment"); u.searchParams.delete("paymentId"); return u.href; };

export default function InitialPayStep({ token, showPayLater = false, onChanged }: { token: string; showPayLater?: boolean; onChanged?: (s: LinkStatus) => void }) {
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState<{ tone: "ok" | "warn"; text: string; receiptUrl?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [later, setLater] = useState(false);
  const [ret] = useState(takeReturn);

  // The parent's callback is kept in a ref: a new function on each parent render must not load the status again (that looped).
  const changed = useRef(onChanged);
  useEffect(() => { changed.current = onChanged; }, [onChanged]);
  const apply = useCallback((s: LinkStatus) => { setStatus(s); changed.current?.(s); }, []);
  const load = useCallback(async () => {
    try { apply(await linkStatus(token)); setProblem(""); } catch (e) { setProblem(e instanceof Error ? e.message : "The payment details could not be loaded."); }
  }, [token, apply]);

  useEffect(() => {
    if (!ret.paymentId) { void load(); return; }
    if (ret.outcome !== "success") { setNote({ tone: "warn", text: "The card payment was cancelled. Nothing was charged." }); void load(); return; }
    const paymentId = ret.paymentId;
    void (async () => {
      setChecking(true);
      try {
        let r = await linkConfirm(token, paymentId);
        for (let attempt = 0; attempt < 8 && ["open", "processing", "pending"].includes(r.payment?.status ?? ""); attempt++) { await wait(2500); r = await linkConfirm(token, paymentId); }
        apply(r);
        const s = r.payment?.status;
        setNote(s === "paid" ? { tone: "ok", text: "Payment received. Thank you.", receiptUrl: r.payment?.receiptUrl }
          : s === "open" || s === "processing" || s === "pending" ? { tone: "warn", text: "Your payment is still being confirmed. It shows here as soon as Stripe confirms it." }
          : { tone: "warn", text: "The payment was not completed. You can try again." });
      } catch (e) { setProblem(e instanceof Error ? e.message : "The payment could not be confirmed."); }
      finally { setChecking(false); }
    })();
  }, [ret, token, load, apply]);

  const pay = async () => {
    if (busy) return;
    setBusy(true); setNote(null);
    // no amount is sent: the server charges what is due now
    try { window.location.assign(await linkCheckout(token, returnUrl())); }
    catch (e) { setNote({ tone: "warn", text: e instanceof Error ? e.message : "The payment page could not be opened." }); setBusy(false); void load(); }
  };
  const payLater = () => { setLater(true); window.close(); };

  if (problem) return <section className={card} data-testid="pay-step-problem"><p className="text-sm text-foreground-800">{problem}</p></section>;
  if (checking) return <section className={card}><BrandLoader label="Confirming your payment" note="Please stay on this page; it takes a few seconds." /></section>;
  if (!status) return <section className={card}><BrandLoader label="Loading your initial fees" /></section>;
  const fees = status.fees ?? null;
  const done = !!fees && fees.billedCents > 0 && fees.balanceCents <= 0;
  const dueNow = fees?.dueNowCents ?? 0;
  const after = fees?.pendingAfterCents ?? 0;

  return <section className={card} data-testid="pay-step" data-state={fees?.state ?? "none"} aria-labelledby="pay-step-heading">
    <h2 id="pay-step-heading" className="font-heading text-lg font-semibold text-foreground-950">{done ? "Initial payment done" : "Pay your initial fees"}</h2>
    {note ? <p role={note.tone === "warn" ? "alert" : "status"} data-testid="pay-step-note"
      className={`mt-3 rounded-lg px-3 py-2 text-sm font-medium ${note.tone === "ok" ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-950"}`}>
      {note.text}{note.receiptUrl ? <a className="ml-2 inline-flex items-center gap-1 text-primary-700 underline underline-offset-2" href={note.receiptUrl} target="_blank" rel="noreferrer" data-testid="pay-step-receipt">
        <i className="ri-receipt-line" aria-hidden="true" />View your receipt</a> : null}</p> : null}
    {status.cancelled ? <p className="mt-2 text-sm text-foreground-700" data-testid="pay-step-closed">This application is closed: nothing is due.</p>
      : !fees || fees.billedCents <= 0 ? <p className="mt-2 text-sm text-foreground-700">There are no initial fees to pay.</p>
      : done ? <div className="mt-2" data-testid="pay-step-done">
        <p className="flex items-center gap-2 text-sm font-medium text-emerald-900"><i className="ri-checkbox-circle-fill text-lg text-emerald-600" aria-hidden="true" />
          Offer signed · Initial payment done ({money(fees.paidCents)}).</p>
        {status.lastPayment?.receiptNumber ? <p className="mt-1 text-xs text-foreground-600">Last receipt {status.lastPayment.receiptNumber}.</p> : null}
      </div> : <>
        <ul className="mt-2 divide-y divide-background-100 text-sm">{fees.invoices.flatMap((v) => v.items.map((x, k) => <li key={`${v.id}-${k}`} className="flex justify-between gap-3 py-2">
          <span>{x.description}{v.courseCode ? <span className="ml-1 text-xs text-foreground-500">{v.courseCode}</span> : null}</span><span className="tabular-nums">{money(x.totalCents)}</span></li>))}</ul>
        {fees.paidCents > 0 ? <p className="mt-1 border-t border-background-200 pt-2 text-sm text-foreground-700" data-testid="pay-step-paid">Paid so far: {money(fees.paidCents)} of {money(fees.billedCents)}</p> : null}
        <dl className={`mt-3 grid gap-2 text-sm ${after > 0 ? "grid-cols-2" : "grid-cols-1"}`}>
          <div className="rounded-lg bg-primary-50 p-3"><dt className="text-xs text-foreground-700">Pay now</dt>
            <dd className="text-lg font-semibold tabular-nums text-foreground-950" data-testid="pay-step-now">{money(dueNow)}</dd></div>
          {after > 0 ? <div className="rounded-lg bg-background-100 p-3"><dt className="text-xs text-foreground-700">Pending after this{fees.restDueDate ? <> (by {ddmmyyyy(fees.restDueDate)})</> : null}</dt>
            <dd className="text-lg font-semibold tabular-nums" data-testid="pay-step-after">{money(after)}</dd></div> : null}
        </dl>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <button type="button" disabled={busy || dueNow <= 0} onClick={() => void pay()} data-testid="pay-step-pay"
            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 text-base font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
            <i className="ri-secure-payment-line" aria-hidden="true" />{busy ? "Please wait…" : `Pay ${money(dueNow)}`}</button>
          {showPayLater ? <button type="button" onClick={payLater} data-testid="pay-step-later"
            className="inline-flex h-12 items-center justify-center rounded-lg border border-background-300 bg-white px-4 text-sm font-medium text-foreground-800 hover:bg-background-100">Pay later</button> : null}
        </div>
        {later ? <p role="status" className="mt-2 text-sm text-foreground-700" data-testid="pay-step-later-note">You can close this page. Open the link in your email again whenever you are ready to pay.</p> : null}
        <p className="mt-2 flex items-center justify-center gap-1 text-center text-xs text-foreground-500"><i className="ri-lock-line" aria-hidden="true" />Card payments are taken securely by Stripe. Your card details never reach us.</p>
      </>}
  </section>;
}

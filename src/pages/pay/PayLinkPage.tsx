// PAYMENT-CHARTS (2026-12-09, chart 04): the permanent pay link of a Qualification (/pay/<token>, no sign-in, emailed with every overdue
// notice). It shows what is overdue now as ONE request (overdue tuition and late fees), Pay now (a fresh Stripe Checkout for the current
// amount: payments link_checkout) and, back from Stripe, the result and the receipt (link_confirm). The anon key plus the token, like /sign.
// INITIAL-FEES (owner 2026-12-11) + INITIAL-PAYMENT-CHOICE (owner 2026-12-15): an application's initial-fees link. Mobile first, the brand
// from the Website settings and the brand loader of the CMS lists. The student picks the amount: the full initial fees (preselected) or a
// part from the minimum (Business Rules, from the database) up to the balance; the page shows what is paid now and what is left for later
// (due by the course start). Checkout is created only when Pay now is pressed; back from Stripe a success screen says Full or Partial.
// rule-policy: technical initial-payment-choice 2026-12-15 owner (INITIAL-PAYMENT-CHOICE): amounts and limits come from the database; layout only.
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import LoadingState, { BrandLoader } from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { safeLogo } from "@/lib/brandCache";
import { ddmmyyyy, linkCheckout, linkConfirm, linkStatus, money, tsDay, type LinkStatus } from "@/lib/portalPayments";
import { dollarsToCents } from "@/lib/initialFees";

const DEFAULT_INSTITUTION = "Skyline Institute of Technology";
const card = "rounded-xl border border-background-200 bg-white p-4 sm:p-5";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Result = { tone: "ok" | "warn"; text: string; receiptUrl?: string | null; paidCents?: number | null; leftCents?: number; leftBy?: string | null };

function readReturn(): { outcome: string | null; paymentId: string | null } {
  const p = new URLSearchParams(window.location.search);
  return { outcome: p.get("payment"), paymentId: p.get("paymentId") };
}
const cleanUrl = () => { const u = new URL(window.location.href); u.search = ""; return u.href; };

export default function PayLinkPage() {
  const { token = "" } = useParams();
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [problem, setProblem] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false); const [checking, setChecking] = useState(false);
  const [ret] = useState(readReturn);
  const [institution, setInstitution] = useState<{ name: string; logo: string }>({ name: DEFAULT_INSTITUTION, logo: "" });
  const [amountText, setAmountText] = useState("");
  const [choice, setChoice] = useState<"full" | "part">("full");

  const load = useCallback(async () => {
    try { setStatus(await linkStatus(token)); setProblem(""); } catch (e) { setProblem(e instanceof Error ? e.message : "This payment link is not valid."); }
  }, [token]);
  useEffect(() => {
    let live = true;
    void supabase.from("cms_settings").select("name, logo").order("id", { ascending: true }).limit(1).then(({ data }) => {
      const row = Array.isArray(data) ? data[0] as { name?: string | null; logo?: string | null } | undefined : undefined;
      if (live && row) setInstitution({ name: String(row.name ?? "").trim() || DEFAULT_INSTITUTION, logo: safeLogo(row.logo) });
    }, () => undefined);
    return () => { live = false; };
  }, []);

  // First load, or back from Stripe: confirm the payment (it can take a moment to settle), then show what is owed now.
  useEffect(() => {
    if (!ret.outcome) { void load(); return; }
    window.history.replaceState(null, "", cleanUrl());
    if (ret.outcome !== "success" || !ret.paymentId) {
      setResult({ tone: "warn", text: "The card payment was cancelled. Nothing was charged." });
      void load(); return;
    }
    const paymentId = ret.paymentId;
    void (async () => {
      setChecking(true);
      try {
        let r = await linkConfirm(token, paymentId);
        for (let attempt = 0; attempt < 8 && ["open", "processing", "pending"].includes(r.payment?.status ?? ""); attempt++) { await wait(2500); r = await linkConfirm(token, paymentId); }
        setStatus(r);
        const s = r.payment?.status;
        setResult(s === "paid" ? { tone: "ok", text: "Payment received. Thank you.", receiptUrl: r.payment?.receiptUrl, paidCents: r.lastPayment?.amountCents ?? null,
            leftCents: r.fees?.balanceCents ?? 0, leftBy: r.fees?.restDueDate ?? null }
          : s === "open" || s === "processing" || s === "pending" ? { tone: "warn", text: "Your payment is still being confirmed. Refresh this page in a moment." }
          : { tone: "warn", text: "The payment was not completed. You can try again." });
      } catch (e) { setProblem(e instanceof Error ? e.message : "The payment could not be confirmed."); }
      finally { setChecking(false); }
    })();
  }, [ret, token, load]);

  const fees = status?.kind === "initial_fees" ? status.fees ?? null : null;
  const partAllowed = !!fees && fees.minPayCents < fees.maxPayCents;
  const chosen = fees ? (choice === "full" || !partAllowed ? fees.maxPayCents : dollarsToCents(amountText)) : null;
  const chosenOk = !fees || (chosen != null && chosen >= fees.minPayCents && chosen <= fees.maxPayCents);
  const pay = async () => {
    if (busy) return;
    if (fees && !chosenOk) { setResult({ tone: "warn", text: `Choose an amount from ${money(fees.minPayCents)} to ${money(fees.maxPayCents)}.` }); return; }
    setBusy(true); setResult(null);
    try { window.location.assign(await linkCheckout(token, cleanUrl(), fees ? chosen ?? undefined : undefined)); }
    catch (e) { setResult({ tone: "warn", text: e instanceof Error ? e.message : "The payment page could not be opened." }); setBusy(false); void load(); }
  };

  const monogram = institution.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "S";
  const req = status?.request ?? null;
  return <main className="min-h-screen bg-background-100 pb-12 font-body text-foreground-900" data-testid="pay-link-page">
    <header className="border-b border-background-200 bg-white">
      <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
        {institution.logo ? <img src={institution.logo} alt="" className="h-9 w-auto max-w-[140px] object-contain" />
          : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-500 font-heading text-sm font-bold text-white" aria-hidden="true">{monogram}</span>}
        <div className="min-w-0">
          <p className="truncate font-heading text-sm font-semibold text-foreground-900">{institution.name}</p>
          <p className="text-xs text-foreground-500">Fees & payments</p>
        </div>
        <span className="ml-auto hidden items-center gap-1 text-xs text-foreground-500 sm:flex"><i className="ri-lock-line" aria-hidden="true" />Secure payment</span>
      </div>
    </header>
    <div className="mx-auto max-w-2xl space-y-4 px-4 pt-6">
      {problem ? <section className={card} data-testid="pay-link-problem">
        <div className="flex items-start gap-3"><i className="ri-link-unlink-m mt-0.5 text-xl text-foreground-500" aria-hidden="true" />
          <p className="text-sm text-foreground-800">{problem}</p></div>
      </section> : checking ? <section className={card}><BrandLoader label="Confirming your payment" note="Please stay on this page; it takes a few seconds." /></section>
        : !status ? <LoadingState variant="panel" rows={4} label="Loading your fees" /> : <>
        <section className={card}>
          <h1 className="font-heading text-lg font-semibold">Hello {status.firstName}</h1>
          <p className="text-sm text-foreground-600">{status.kind === "initial_fees" ? `Initial fees · application ${status.reference ?? ""}` : [status.courseCode, status.courseTitle].filter(Boolean).join(" ")}</p>
        </section>
        {result && result.tone === "ok" && status.kind === "initial_fees" ? <section role="status" data-testid="pay-link-result" data-kind={result.leftCents ? "partial" : "full"}
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center sm:p-6">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-3xl text-white"><i className="ri-check-line" aria-hidden="true" /></span>
          <h2 className="mt-3 font-heading text-xl font-semibold text-emerald-950">Payment received{result.paidCents ? `: ${money(result.paidCents)}` : ""}</h2>
          <p className="mt-1 text-sm text-emerald-900" data-testid="pay-link-result-kind">{result.leftCents
            ? <>Partial payment. {money(result.leftCents)} is still to pay{result.leftBy ? <>, due by {ddmmyyyy(result.leftBy)}</> : null}; we will remind you before then.</>
            : "Your initial fees are paid in full. Thank you."}</p>
          {result.receiptUrl ? <a className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary-700 underline underline-offset-2" href={result.receiptUrl} target="_blank" rel="noreferrer" data-testid="pay-link-receipt">
            <i className="ri-receipt-line" aria-hidden="true" />View your receipt</a> : null}
        </section> : result ? <section role={result.tone === "warn" ? "alert" : "status"} data-testid="pay-link-result"
          className={`rounded-xl border p-4 text-sm font-medium ${result.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-300 bg-amber-50 text-amber-950"}`}>
          {result.text}
          {result.receiptUrl ? <a className="ml-2 inline-flex items-center gap-1 text-primary-700 underline underline-offset-2" href={result.receiptUrl} target="_blank" rel="noreferrer" data-testid="pay-link-receipt">
            <i className="ri-receipt-line" aria-hidden="true" />View your receipt</a> : null}
        </section> : null}
        {status.kind === "initial_fees" ? (fees && fees.balanceCents > 0 && !status.cancelled ? <section className={card} data-testid="pay-link-initial-fees">
          <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Initial fees</p>
          <ul className="mt-1 divide-y divide-background-100 text-sm">{fees.invoices.flatMap((v) => v.items.map((x, k) => <li key={`${v.id}-${k}`} className="flex justify-between gap-3 py-2">
            <span>{x.description}{v.courseCode ? <span className="ml-1 text-xs text-foreground-500">{v.courseCode}</span> : null}</span><span className="tabular-nums">{money(x.totalCents)}</span></li>))}</ul>
          <div className="mt-1 flex justify-between border-t border-background-200 pt-2 text-sm">
            <span className="text-foreground-600">{fees.paidCents > 0 ? <>Paid {money(fees.paidCents)} of {money(fees.billedCents)}</> : "Total"}</span>
            <span className="font-semibold tabular-nums">To pay <span data-testid="pay-link-balance">{money(fees.balanceCents)}</span></span></div>

          <fieldset className="mt-5" data-testid="pay-link-choice">
            <legend className="font-heading text-base font-semibold">How much would you like to pay now?</legend>
            <label className={`mt-2 flex cursor-pointer items-center gap-3 rounded-lg border p-3 ${choice === "full" || !partAllowed ? "border-primary-500 bg-primary-50" : "border-background-300"}`}>
              <input type="radio" name="amount" className="h-4 w-4 accent-primary-600" checked={choice === "full" || !partAllowed} onChange={() => setChoice("full")} data-testid="pay-link-full" />
              <span className="flex-1 text-sm"><span className="block font-medium">Pay in full</span><span className="text-xs text-foreground-600">Nothing left to pay afterwards</span></span>
              <span className="text-sm font-semibold tabular-nums">{money(fees.maxPayCents)}</span></label>
            {partAllowed ? <label className={`mt-2 flex cursor-pointer flex-wrap items-center gap-3 rounded-lg border p-3 ${choice === "part" ? "border-primary-500 bg-primary-50" : "border-background-300"}`}>
              <input type="radio" name="amount" className="h-4 w-4 accent-primary-600" checked={choice === "part"} onChange={() => setChoice("part")} data-testid="pay-link-part" />
              <span className="flex-1 text-sm"><span className="block font-medium">Pay part now</span><span className="text-xs text-foreground-600">From {money(fees.minPayCents)} up to {money(fees.maxPayCents)}</span></span>
              {choice === "part" ? <span className="flex w-full items-center gap-1 sm:w-auto"><span className="text-sm text-foreground-600">$</span>
                <input inputMode="decimal" autoFocus value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder={(fees.minPayCents / 100).toFixed(2)} data-testid="pay-link-amount-input"
                  aria-label="Amount to pay now" className="h-10 w-full rounded-md border border-background-300 px-3 text-right text-sm tabular-nums sm:w-36" /></span> : null}</label> : null}
          </fieldset>

          <dl className="mt-4 grid grid-cols-2 gap-2 text-sm" data-testid="pay-link-split">
            <div className="rounded-lg bg-background-100 p-3"><dt className="text-xs text-foreground-600">Now</dt>
              <dd className="font-semibold tabular-nums" data-testid="pay-link-now">{chosenOk && chosen != null ? money(chosen) : "—"}</dd></div>
            <div className="rounded-lg bg-background-100 p-3"><dt className="text-xs text-foreground-600">Later{fees.restDueDate ? <> (by {ddmmyyyy(fees.restDueDate)})</> : null}</dt>
              <dd className="font-semibold tabular-nums" data-testid="pay-link-later">{chosenOk && chosen != null ? money(Math.max(fees.balanceCents - chosen, 0)) : "—"}</dd></div>
          </dl>
          {!chosenOk && choice === "part" && amountText.trim() ? <p role="alert" className="mt-2 text-xs font-medium text-amber-900">Choose an amount from {money(fees.minPayCents)} to {money(fees.maxPayCents)}.</p> : null}

          <button type="button" disabled={busy || !chosenOk} onClick={() => void pay()} data-testid="pay-link-pay"
            className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 text-base font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
            <i className="ri-secure-payment-line" aria-hidden="true" />{busy ? "Please wait…" : `Pay now ${chosenOk && chosen != null ? money(chosen) : ""}`}</button>
          <p className="mt-2 flex items-center justify-center gap-1 text-center text-xs text-foreground-500"><i className="ri-lock-line" aria-hidden="true" />Card payments are taken securely by Stripe. Your card details never reach us.</p>
        </section> : <section className={card} data-testid="pay-link-nothing">
          <p className="font-semibold">{status.cancelled ? "This application is closed: nothing is due." : "Your initial fees are paid. Thank you."}</p>
          {status.lastPayment ? <p className="mt-1 text-sm text-foreground-700">Your last payment: {money(status.lastPayment.amountCents)} on {tsDay(status.lastPayment.paidAt)}
            {status.lastPayment.receiptNumber ? ` (receipt ${status.lastPayment.receiptNumber})` : ""}.</p> : null}
        </section>) : req ? <section className={card} data-testid="pay-link-request">
          <h2 className="font-heading text-base font-semibold">Overdue now: <span data-testid="pay-link-amount">{money(req.amountCents)}</span></h2>
          <ul className="mt-2 divide-y divide-background-100 text-sm">{req.items.map((x) => <li key={x.invoiceId} className="flex justify-between gap-3 py-1.5">
            <span>{x.kind === "late_fee" ? "Late payment fee" : x.description || "Tuition"}{x.invoiceNumber ? <span className="ml-1 font-mono text-xs text-foreground-500">{x.invoiceNumber}</span> : null}
              {x.dueDate ? <span className="block text-xs text-foreground-600">due {ddmmyyyy(x.dueDate)}</span> : null}</span>
            <span>{money(x.amountCents)}</span></li>)}</ul>
          <div className="mt-2 flex justify-between border-t border-background-200 pt-2 text-sm font-semibold"><span>Total</span><span>{money(req.amountCents)}</span></div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" disabled={busy} onClick={() => void pay()} data-testid="pay-link-pay"
              className="inline-flex items-center gap-2 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
              <i className="ri-secure-payment-line" aria-hidden="true" />{busy ? "Please wait…" : `Pay now ${money(req.amountCents)}`}</button>
            <span className="flex items-center gap-1 text-xs text-foreground-500"><i className="ri-lock-line" aria-hidden="true" />Card payments are taken securely by Stripe. Your card details never reach us.</span>
          </div>
          <p className="mt-3 text-xs text-foreground-600">If you cannot pay, sign in to the Student portal and use Fees & payments › Request help (payment extension or hardship).</p>
        </section> : <section className={card} data-testid="pay-link-nothing">
          <p className="font-semibold">Nothing is overdue right now.</p>
          {status.lastPayment ? <p className="mt-1 text-sm text-foreground-700">Your last payment: {money(status.lastPayment.amountCents)} on {tsDay(status.lastPayment.paidAt)}
            {status.lastPayment.receiptNumber ? ` (receipt ${status.lastPayment.receiptNumber})` : ""}.</p> : null}
          <p className="mt-1 text-sm text-foreground-600">Your plan, invoices and receipts are in the Student portal under Fees & payments.</p>
        </section>}
      </>}
    </div>
  </main>;
}

// PAYMENT-CHARTS (2026-12-09, chart 04): the permanent pay link of a Qualification (/pay/<token>, no sign-in, emailed with every overdue
// notice). It shows what is overdue now as ONE request (overdue tuition and late fees), Pay now (a fresh Stripe Checkout for the current
// amount: payments link_checkout) and, back from Stripe, the result and the receipt (link_confirm). The anon key plus the token, like /sign.
// INITIAL-FEES (owner 2026-12-11) + OFFER-SIGN-PAY (client 2026-12-16): an application's initial-fees link shows the same "Pay your initial
// fees" step as the signing page (InitialPayStep): the amount due now from the database, no choice of amount. Mobile first, the brand from
// the Website settings.
// rule-policy: technical offer-sign-pay 2026-12-16 owner (OFFER-SIGN-PAY): amounts come from the database; layout only.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import LoadingState, { BrandLoader } from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { safeLogo } from "@/lib/brandCache";
import { ddmmyyyy, linkCheckout, linkConfirm, linkStatus, money, tsDay, type LinkStatus } from "@/lib/portalPayments";
import InitialPayStep from "@/components/finance/InitialPayStep";

const DEFAULT_INSTITUTION = brandText("Skyline Institute of Technology");
const card = "rounded-xl border border-background-200 bg-white p-4 sm:p-5";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Result = { tone: "ok" | "warn"; text: string; receiptUrl?: string | null };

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

  // First load: what the link is. Back from Stripe on a Qualification link: confirm the payment (it can take a moment), then show what is owed
  // now. An initial-fees link hands everything (and the Stripe return) to InitialPayStep.
  useEffect(() => {
    let live = true;
    void (async () => {
      let first: LinkStatus;
      try { first = await linkStatus(token); } catch (e) { if (live) setProblem(e instanceof Error ? e.message : "This payment link is not valid."); return; }
      if (!live) return;
      setStatus(first);
      if (first.kind === "initial_fees" || !ret.outcome) return;
      window.history.replaceState(null, "", cleanUrl());
      if (ret.outcome !== "success" || !ret.paymentId) { setResult({ tone: "warn", text: "The card payment was cancelled. Nothing was charged." }); return; }
      setChecking(true);
      try {
        let r = await linkConfirm(token, ret.paymentId);
        for (let attempt = 0; attempt < 8 && ["open", "processing", "pending"].includes(r.payment?.status ?? ""); attempt++) { await wait(2500); r = await linkConfirm(token, ret.paymentId); }
        if (!live) return;
        setStatus(r);
        const s = r.payment?.status;
        setResult(s === "paid" ? { tone: "ok", text: "Payment received. Thank you.", receiptUrl: r.payment?.receiptUrl }
          : s === "open" || s === "processing" || s === "pending" ? { tone: "warn", text: "Your payment is still being confirmed. It shows here in a moment." }
          : { tone: "warn", text: "The payment was not completed. You can try again." });
      } catch (e) { if (live) setProblem(e instanceof Error ? e.message : "The payment could not be confirmed."); }
      finally { if (live) setChecking(false); }
    })();
    return () => { live = false; };
  }, [ret, token]);

  const pay = async () => {
    if (busy) return;
    setBusy(true); setResult(null);
    try { window.location.assign(await linkCheckout(token, cleanUrl())); }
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
        {status.kind === "initial_fees" ? null : result ? <section role={result.tone === "warn" ? "alert" : "status"} data-testid="pay-link-result"
          className={`rounded-xl border p-4 text-sm font-medium ${result.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-300 bg-amber-50 text-amber-950"}`}>
          {result.text}
          {result.receiptUrl ? <a className="ml-2 inline-flex items-center gap-1 text-primary-700 underline underline-offset-2" href={result.receiptUrl} target="_blank" rel="noreferrer" data-testid="pay-link-receipt">
            <i className="ri-receipt-line" aria-hidden="true" />View your receipt</a> : null}
        </section> : null}
        {status.kind === "initial_fees" ? <InitialPayStep token={token} onChanged={setStatus} /> : req ? <section className={card} data-testid="pay-link-request">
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

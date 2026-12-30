// INITIAL-FEES (owner 2026-12-11) + OFFER-SIGN-PAY (client 2026-12-16): one line on the application, "Initial payment: Offer signed · payment
// pending / Part-paid · $X pending / Done". The student pays the amount due now on the signing page (never chooses it). Details opens a drawer
// with the invoice(s), payments and receipts, the pay link, the history (staff), for Admin / RTO Manager Record a payment received and Email
// the link again, and for an Admin only "Split the initial payment" (first part now, the rest pending; reason logged; no email; only before
// any payment). ?focus=fees (Issue CoE / VoE › Open the fees) scrolls here.
// rule-policy: technical initial-fees 2026-12-16 owner (OFFER-SIGN-PAY): amounts and limits come from the database (Business Rules); fixed layout.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { ddmmyyyy, downloadInvoice, downloadReceipt, money, tsDay, METHOD_LABEL } from "@/lib/portalPayments";
import { INITIAL_FEES_METHODS, INITIAL_PAYMENT_TONE, dollarsToCents, initialFees, initialFeesAction, initialPaymentWord, type InitialFees } from "@/lib/initialFees";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

const melbourneToday = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });
const input = "mt-1 h-9 w-full rounded-lg border border-background-300 bg-background-50 px-2.5 text-sm";
const button = "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-background-300 bg-background-50 px-2.5 text-xs font-medium text-foreground-800 hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50";

export default function InitialFeesCard({ applicationId, refreshKey }: { applicationId: string; refreshKey?: unknown }) {
  const [fees, setFees] = useState<InitialFees | null>(null);
  const [problem, setProblem] = useState("");
  const [open, setOpen] = useState(false);
  const [params] = useSearchParams();
  const ref = useRef<HTMLElement>(null);
  const load = useCallback(async () => {
    try { setFees(await initialFees(applicationId)); setProblem(""); } catch (e) { setProblem(e instanceof Error ? e.message : "The initial payment could not be loaded."); }
  }, [applicationId]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useDataChanged(load);
  const focus = params.get("focus") === "fees";
  useEffect(() => { if (focus && fees) ref.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [focus, fees]);

  if (problem) return <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-testid="initial-fees-error">{problem}</p>;
  if (!fees || (fees.state === "none" && !fees.invoices.length)) return null;
  const word = initialPaymentWord(fees.state, fees.paidCents, fees.billedCents);

  return (
    <section ref={ref} id="initial-fees" className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-background-200 bg-background-50 px-4 py-3"
      data-testid="initial-fees-card" data-state={fees.state}>
      <i className="ri-bank-card-line text-lg leading-none text-primary-700" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-sm text-foreground-900" data-testid="initial-fees-line">
        <span className="font-semibold">Initial payment:</span>{" "}
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${INITIAL_PAYMENT_TONE[fees.state]}`} data-testid="initial-fees-state">{word}</span>
      </p>
      <button type="button" className={button} onClick={() => setOpen(true)} data-testid="initial-fees-details"><i className="ri-file-list-3-line" aria-hidden="true" />Details</button>
      {open ? <InitialFeesDrawer fees={fees} onClose={() => setOpen(false)} onChanged={setFees} /> : null}
    </section>
  );
}

function InitialFeesDrawer({ fees, onClose, onChanged }: { fees: InitialFees; onClose: () => void; onChanged: (f: InitialFees) => void }) {
  const [recording, setRecording] = useState(false);
  const [splitting, setSplitting] = useState<"set" | "cancel" | null>(null);
  const [note, setNote] = useState("");
  const splitBlocked = fees.paidCents > 0 ? "A payment has been received: the split can only change before the first payment" : fees.balanceCents <= 0 ? "Nothing is left to pay" : "";
  const resend = async () => {
    try { onChanged(await initialFeesAction(fees.applicationId, { action: "resend" })); setNote("The initial payment email was sent again."); }
    catch (e) { setNote(e instanceof Error ? e.message : "Not sent."); }
  };
  return (
    <Drawer title="Initial payment" onClose={onClose} width="narrow" testId="initial-fees-drawer">
      <div className="space-y-4 text-sm">
        <div className="rounded-lg bg-background-100 px-3 py-2" data-testid="initial-fees-summary">
          <p className="font-medium text-foreground-950">Initial payment: {initialPaymentWord(fees.state, fees.paidCents, fees.billedCents)}</p>
          <p className="mt-0.5 text-xs text-foreground-700">Initial fees {money(fees.billedCents)} &middot; paid {money(fees.paidCents)}
            {fees.creditedCents > 0 ? <> &middot; cancelled {money(fees.creditedCents)}</> : null}
            {fees.balanceCents > 0 ? <> &middot; to pay {money(fees.balanceCents)}</> : null}</p>
          {fees.balanceCents > 0 ? <p className="mt-0.5 text-xs text-foreground-700" data-testid="initial-fees-due-now">Pay now: {money(fees.dueNowCents)}
            {fees.pendingAfterCents > 0 ? <> &middot; pending after this: {money(fees.pendingAfterCents)} (by {ddmmyyyy(fees.restDueDate)})</> : null}</p> : null}
          {fees.split ? <p className="mt-0.5 text-xs text-foreground-700" data-testid="initial-fees-split">Split by {fees.split.by ?? "an Admin"} on {tsDay(fees.split.at)}: first part {money(fees.split.firstPartCents)} &middot; {fees.split.reason}</p> : null}
          <p className="mt-1 text-xs text-foreground-600" data-testid="initial-fees-gate"><i className={`mr-1 ${fees.gate.ok ? "ri-checkbox-circle-line text-emerald-700" : "ri-lock-line text-amber-700"}`} aria-hidden="true" />
            Issue CoE / VoE: {fees.gate.ok ? "allowed" : "not yet"} &middot; {fees.gate.detail}</p>
        </div>
        {note ? <p role="status" className="text-xs font-medium text-emerald-800" data-testid="initial-fees-note">{note}</p> : null}
        <div className="flex flex-wrap gap-1.5">
          {fees.payLink && fees.balanceCents > 0 ? (
            <a href={fees.payLink} target="_blank" rel="noreferrer" data-testid="initial-fees-pay"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-xs font-medium text-background-50 hover:bg-primary-600">
              <i className="ri-external-link-line" aria-hidden="true" />Open the pay link</a>
          ) : null}
          {fees.canManage ? <>
            <button type="button" className={button} disabled={fees.balanceCents <= 0} title={fees.balanceCents <= 0 ? "Nothing is left to pay" : undefined}
              onClick={() => setRecording(true)} data-testid="initial-fees-record-open"><i className="ri-hand-coin-line" aria-hidden="true" />Record a payment received</button>
            <button type="button" className={button} disabled={fees.balanceCents <= 0} title={fees.balanceCents <= 0 ? "Nothing is left to pay" : undefined}
              onClick={() => void resend()} data-testid="initial-fees-resend"><i className="ri-mail-send-line" aria-hidden="true" />Email the pay link again</button>
          </> : null}
          {fees.canSplit ? <>
            <button type="button" className={button} disabled={!!splitBlocked} title={splitBlocked || undefined} onClick={() => setSplitting("set")} data-testid="initial-fees-split-open">
              <i className="ri-scissors-cut-line" aria-hidden="true" />{fees.split ? "Change the split" : "Split the initial payment"}</button>
            {fees.split ? <button type="button" className={button} disabled={!!splitBlocked} title={splitBlocked || undefined} onClick={() => setSplitting("cancel")} data-testid="initial-fees-split-remove">
              <i className="ri-close-circle-line" aria-hidden="true" />Remove the split</button> : null}
          </> : null}
        </div>
        <div className="space-y-2">
          {fees.invoices.map((v) => (
            <div key={v.id} className="rounded-lg border border-background-200 px-3 py-2 text-xs" data-testid="initial-fees-invoice">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground-900">Invoice {v.number ?? ""}{v.courseCode ? <> &middot; {v.courseCode}</> : null}{v.void ? " (void)" : ""}</span>
                <span className="text-foreground-600">{money(v.totalCents)} &middot; paid {money(v.paidCents)}{v.creditedCents > 0 ? <> &middot; cancelled {money(v.creditedCents)}</> : null}
                  <button type="button" className="ml-2 cursor-pointer font-medium text-primary-700 underline" onClick={() => void downloadInvoice(v.id)}>PDF</button></span>
              </div>
              <ul className="mt-1 text-foreground-600">{v.items.map((i, k) => <li key={k}>{i.description}: {money(i.totalCents)}</li>)}</ul>
            </div>
          ))}
          {fees.payments.length ? (
            <ul className="space-y-1 text-xs text-foreground-700" data-testid="initial-fees-payments">
              {fees.payments.map((p) => (
                <li key={p.id}><i className="ri-checkbox-circle-line mr-1 text-emerald-700" aria-hidden="true" />{tsDay(p.paidAt)} &middot; {money(p.amountCents)} &middot; {METHOD_LABEL[p.method ?? ""] ?? p.method ?? "card"}
                  {p.reference ? <> &middot; ref {p.reference}</> : null}{p.recordedBy ? <> &middot; recorded by {p.recordedBy}</> : null}
                  {p.refundedCents > 0 ? <> &middot; refunded {money(p.refundedCents)}</> : null}
                  {p.receiptNumber ? <> &middot; <button type="button" className="cursor-pointer font-medium text-primary-700 underline" onClick={() => void downloadReceipt(p.id)}>Receipt {p.receiptNumber}</button></> : null}</li>
              ))}
            </ul>
          ) : <p className="text-xs text-foreground-600">No payment yet.</p>}
          {fees.refunds.length ? <p className="text-xs text-foreground-700" data-testid="initial-fees-refunds">Refund {fees.refunds.map((r) => `${r.number} (${r.status.replace(/_/g, " ")}, ${money(r.approvedCents ?? r.requestedCents)})`).join(", ")}</p> : null}
        </div>
        {fees.log ? (
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">History</p>
            <ol className="mt-1 space-y-1 border-l border-background-200 pl-3 text-xs text-foreground-700" data-testid="initial-fees-log">
              {fees.log.map((e, k) => <li key={k}><span className="text-foreground-500">{tsDay(e.at)}{e.by ? ` · ${e.by}` : ""}</span> &middot; {e.summary}</li>)}
            </ol>
          </div>
        ) : null}
      </div>
      {splitting ? <SplitPayment fees={fees} mode={splitting} onClose={() => setSplitting(null)}
        onDone={(f) => { onChanged(f); setSplitting(null); setNote(splitting === "set" ? "Split saved. The student's link now asks for the first part; no email was sent." : "Split removed. The full amount is due now."); }} /> : null}
      {recording ? <RecordPayment fees={fees} onClose={() => setRecording(false)} onDone={(f, cents) => { onChanged(f); setRecording(false); setNote(`Payment of ${money(cents)} recorded.`); }} /> : null}
    </Drawer>
  );
}

function RecordPayment({ fees, onClose, onDone }: { fees: InitialFees; onClose: () => void; onDone: (f: InitialFees, cents: number) => void }) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(melbourneToday());
  const [method, setMethod] = useState("bank_transfer");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setError("");
    const cents = dollarsToCents(amount);
    if (cents == null) { setError("Enter the amount received."); return; }
    setBusy(true);
    try { onDone(await initialFeesAction(fees.applicationId, { action: "record_received", amountCents: cents, method, reference, receivedOn: date }), cents); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); } finally { setBusy(false); }
  };
  return (
    <Drawer title="Record a payment received" onClose={onClose} width="narrow" testId="initial-fees-record">
      <div className="space-y-3 text-sm">
        <p className="rounded-lg bg-background-100 px-3 py-2 text-xs text-foreground-700">Initial fees {money(fees.billedCents)} &middot; paid {money(fees.paidCents)} &middot; to pay {money(fees.balanceCents)}</p>
        <label className="block text-xs font-medium text-foreground-800">Amount received ($)
          <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="initial-fees-amount" placeholder={(fees.balanceCents / 100).toFixed(2)} /></label>
        <label className="block text-xs font-medium text-foreground-800">How it was paid
          <SearchableSelect className={input} value={method} onChange={(e) => setMethod(e.target.value)} data-testid="initial-fees-method">
            {INITIAL_FEES_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</SearchableSelect></label>
        <label className="block text-xs font-medium text-foreground-800">Reference (bank / EFTPOS receipt)
          <input className={input} value={reference} onChange={(e) => setReference(e.target.value)} data-testid="initial-fees-reference" /></label>
        <label className="block text-xs font-medium text-foreground-800">Received on
          <DatePicker type="date" className={input} max={melbourneToday()} value={date} onChange={(e) => setDate(e.target.value)} data-testid="initial-fees-date" /></label>
        <p className="text-xs text-foreground-600">A receipt is numbered and emailed to the student. Issue CoE / VoE opens once at least {money(fees.neededCents)} is received.</p>
        {error ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700" data-testid="initial-fees-error">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={button} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" onClick={() => void save()} disabled={busy} data-testid="initial-fees-save"
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-xs font-medium text-background-50 hover:bg-primary-600 disabled:opacity-60">
            {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : null}Save</button>
        </div>
      </div>
    </Drawer>
  );
}
function SplitPayment({ fees, mode, onClose, onDone }: { fees: InitialFees; mode: "set" | "cancel"; onClose: () => void; onDone: (f: InitialFees) => void }) {
  const [amount, setAmount] = useState(fees.split ? (fees.split.firstPartCents / 100).toFixed(2) : "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cents = dollarsToCents(amount);
  const save = async () => {
    setError("");
    if (!reason.trim()) { setError(mode === "set" ? "Give the reason for the split." : "Give the reason for removing the split."); return; }
    if (mode === "set" && cents == null) { setError("Enter the first part."); return; }
    setBusy(true);
    try { onDone(await initialFeesAction(fees.applicationId, mode === "set" ? { action: "split_set", firstPartCents: cents!, reason } : { action: "split_cancel", reason })); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); } finally { setBusy(false); }
  };
  return (
    <Drawer title={mode === "set" ? "Split the initial payment" : "Remove the split"} onClose={onClose} width="narrow" testId="initial-fees-split-drawer">
      <div className="space-y-3 text-sm">
        <p className="rounded-lg bg-background-100 px-3 py-2 text-xs text-foreground-700">Initial fees {money(fees.billedCents)}. {mode === "set"
          ? <>The student pays the first part now and the rest later (by {ddmmyyyy(fees.restDueDate)}). No email is sent: the student's link shows the new amounts.</>
          : <>The student's link asks for the full {money(fees.billedCents)} again. No email is sent.</>}</p>
        {mode === "set" ? <label className="block text-xs font-medium text-foreground-800">First part ($), at least {money(fees.minFirstPartCents)}
          <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="initial-fees-split-amount" placeholder={(fees.minFirstPartCents / 100).toFixed(2)} /></label> : null}
        {mode === "set" && cents != null && cents < fees.billedCents ? <p className="text-xs text-foreground-700" data-testid="initial-fees-split-preview">Pay now: {money(cents)} &middot; pending after this: {money(fees.billedCents - cents)}</p> : null}
        <label className="block text-xs font-medium text-foreground-800">Reason (kept in the history)
          <textarea className={`${input} h-20 py-2`} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="initial-fees-split-reason" /></label>
        {error ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700" data-testid="initial-fees-split-error">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={button} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" onClick={() => void save()} disabled={busy} data-testid="initial-fees-split-save"
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-xs font-medium text-background-50 hover:bg-primary-600 disabled:opacity-60">
            {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : null}Save</button>
        </div>
      </div>
    </Drawer>
  );
}

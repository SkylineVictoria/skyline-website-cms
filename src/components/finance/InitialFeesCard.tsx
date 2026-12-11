// INITIAL-FEES (owner 2026-12-11): the application's initial fees next to the offer letter. Everyone who can open the application sees the
// amounts, the state, the invoice(s), payments and receipts and the Pay now link; Admin / RTO Manager also see the log and act in a drawer:
// split (first part, due date for the rest, reason), cancel the split, record a payment received (bank transfer / EFTPOS ...), email the
// fees again, override the Issue CoE / VoE gate (only when nothing was received). ?focus=fees (Issue CoE / VoE › Open the fees) scrolls here.
// rule-policy: technical initial-fees 2026-12-11 owner (INITIAL-FEES): amounts and limits come from the database (Business Rules); fixed layout.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { ddmmyyyy, downloadInvoice, downloadReceipt, money, tsDay, METHOD_LABEL } from "@/lib/portalPayments";
import { INITIAL_FEES_METHODS, INITIAL_FEES_STATE, dollarsToCents, initialFees, initialFeesAction, type InitialFees, type InitialFeesAction } from "@/lib/initialFees";

type Panel = "split" | "split_cancel" | "record" | "override" | null;
const melbourneToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
const input = "mt-1 h-9 w-full rounded-lg border border-background-300 bg-background-50 px-2.5 text-sm";
const button = "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-background-300 bg-background-50 px-2.5 text-xs font-medium text-foreground-800 hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50";

export default function InitialFeesCard({ applicationId, refreshKey }: { applicationId: string; refreshKey?: unknown }) {
  const [fees, setFees] = useState<InitialFees | null>(null);
  const [problem, setProblem] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [showLog, setShowLog] = useState(false);
  const [note, setNote] = useState("");
  const [params] = useSearchParams();
  const ref = useRef<HTMLElement>(null);
  const load = useCallback(async () => {
    try { setFees(await initialFees(applicationId)); setProblem(""); } catch (e) { setProblem(e instanceof Error ? e.message : "The initial fees could not be loaded."); }
  }, [applicationId]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useDataChanged(load);
  const focus = params.get("focus") === "fees";
  useEffect(() => { if (focus && fees) ref.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [focus, fees]);

  if (problem) return <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-testid="initial-fees-error">{problem}</p>;
  if (!fees || (fees.state === "none" && !fees.invoices.length)) return null;
  const state = INITIAL_FEES_STATE[fees.state];
  const nothingReceived = fees.paidCents <= 0;
  const done = async (input: InitialFeesAction, message: string) => {
    const out = await initialFeesAction(applicationId, input);
    setFees(out); setPanel(null); setNote(message);
  };

  return (
    <section ref={ref} id="initial-fees" className="mt-4 rounded-xl border border-background-200 bg-background-50 p-4" data-testid="initial-fees-card" data-state={fees.state}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground-950">
            <i className="ri-bank-card-line text-lg leading-none text-primary-700" aria-hidden="true" />Initial fees
            <span className={`rounded-full px-2 py-0.5 text-2xs font-medium ${state.cls}`} data-testid="initial-fees-state">{state.label}</span>
          </p>
          <p className="mt-1 text-sm text-foreground-700" data-testid="initial-fees-summary">
            Billed {money(fees.billedCents)} &middot; Paid {money(fees.paidCents)}
            {fees.creditedCents > 0 ? <> &middot; Cancelled {money(fees.creditedCents)}</> : null}
            {fees.balanceCents > 0 ? <> &middot; <span className="font-medium text-foreground-950">To pay {money(fees.balanceCents)}</span></> : null}
          </p>
          {fees.state === "due" ? <p className="mt-0.5 text-xs text-foreground-600">Due {ddmmyyyy(fees.dueDate)}</p> : null}
          {fees.split ? (
            <p className="mt-0.5 text-xs text-foreground-600" data-testid="initial-fees-split">
              {fees.state === "split_waiting" ? <>Waiting for the first payment of {money(fees.dueNowCents)}; </> : <>First part received; </>}
              the rest ({money(fees.split.remainderCents)}) is due {ddmmyyyy(fees.split.remainderDueDate)}{fees.split.setBy ? <> &middot; split by {fees.split.setBy}</> : null}
            </p>
          ) : null}
          {fees.gate.override ? <p className="mt-0.5 text-xs text-amber-800" data-testid="initial-fees-override">CoE / VoE override by {fees.gate.override.by ?? "staff"}: {fees.gate.override.reason}</p> : null}
          {note ? <p role="status" className="mt-1 text-xs font-medium text-emerald-800" data-testid="initial-fees-note">{note}</p> : null}
        </div>
        {fees.payLink && fees.balanceCents > 0 ? (
          <a href={fees.payLink} target="_blank" rel="noreferrer" data-testid="initial-fees-pay"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-medium text-background-50 hover:bg-primary-600">
            <i className="ri-secure-payment-line" aria-hidden="true" />Pay now</a>
        ) : null}
      </div>

      {fees.canManage ? (
        <div className="mt-3 flex flex-wrap gap-1.5" data-testid="initial-fees-actions">
          {fees.split ? (
            <button type="button" className={button} onClick={() => setPanel("split_cancel")} data-testid="initial-fees-split-cancel"><i className="ri-close-line" aria-hidden="true" />Cancel the split</button>
          ) : (
            <button type="button" className={button} disabled={fees.state !== "due"} title={fees.state !== "due" ? "Only unpaid initial fees can be split" : undefined}
              onClick={() => setPanel("split")} data-testid="initial-fees-split-open"><i className="ri-scissors-cut-line" aria-hidden="true" />Split initial fees</button>
          )}
          <button type="button" className={button} disabled={fees.balanceCents <= 0} onClick={() => setPanel("record")} data-testid="initial-fees-record-open">
            <i className="ri-hand-coin-line" aria-hidden="true" />Record a payment received</button>
          <button type="button" className={button} onClick={() => void done({ action: "resend" }, "Initial fees emailed again.").catch((e) => setNote(e instanceof Error ? e.message : "Not sent."))}
            data-testid="initial-fees-resend"><i className="ri-mail-send-line" aria-hidden="true" />Email them again</button>
          {!fees.gate.ok ? (
            <button type="button" className={button} disabled={!nothingReceived} title={!nothingReceived ? "A payment was received: split the fees so its first part counts" : undefined}
              onClick={() => setPanel("override")} data-testid="initial-fees-override-open"><i className="ri-shield-check-line" aria-hidden="true" />Override for CoE / VoE</button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 space-y-2">
        {fees.invoices.map((v) => (
          <div key={v.id} className="rounded-lg border border-background-200 px-3 py-2 text-xs" data-testid="initial-fees-invoice">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground-900">Invoice {v.number ?? ""}{v.courseCode ? <> &middot; {v.courseCode}</> : null}{v.void ? " (void)" : ""}</span>
              <span className="text-foreground-600">{money(v.totalCents)} &middot; paid {money(v.paidCents)}{v.creditedCents > 0 ? <> &middot; cancelled {money(v.creditedCents)}</> : null}
                {v.balanceCents > 0 ? <> &middot; due {ddmmyyyy(v.dueDate)}</> : null}
                <button type="button" className="ml-2 cursor-pointer font-medium text-primary-700 underline" onClick={() => void downloadInvoice(v.id)}>PDF</button></span>
            </div>
            <ul className="mt-1 text-foreground-600">{v.items.map((i, k) => <li key={k}>{i.description}: {money(i.totalCents)}</li>)}</ul>
          </div>
        ))}
        {fees.payments.length ? (
          <ul className="space-y-1 text-xs text-foreground-700" data-testid="initial-fees-payments">
            {fees.payments.map((p) => (
              <li key={p.id}><i className="ri-checkbox-circle-line mr-1 text-emerald-700" aria-hidden="true" />{tsDay(p.paidAt)} &middot; {money(p.amountCents)} &middot; {METHOD_LABEL[p.method ?? ""] ?? (p.method === "eftpos" ? "EFTPOS" : p.method ?? "")}
                {p.reference ? <> &middot; ref {p.reference}</> : null}{p.recordedBy ? <> &middot; recorded by {p.recordedBy}</> : null}
                {p.refundedCents > 0 ? <> &middot; refunded {money(p.refundedCents)}</> : null}
                {p.receiptNumber ? <> &middot; <button type="button" className="cursor-pointer font-medium text-primary-700 underline" onClick={() => void downloadReceipt(p.id)}>Receipt {p.receiptNumber}</button></> : null}</li>
            ))}
          </ul>
        ) : null}
        {fees.refunds.length ? <p className="text-xs text-foreground-700" data-testid="initial-fees-refunds">Refund {fees.refunds.map((r) => `${r.number} (${r.status.replace(/_/g, " ")}, ${money(r.approvedCents ?? r.requestedCents)})`).join(", ")}</p> : null}
      </div>

      {fees.log ? (
        <div className="mt-3">
          <button type="button" className="cursor-pointer text-xs font-medium text-primary-700 underline" onClick={() => setShowLog((v) => !v)} data-testid="initial-fees-log-toggle">
            {showLog ? "Hide the history" : `History (${fees.log.length})`}</button>
          {showLog ? (
            <ol className="mt-2 space-y-1 border-l border-background-200 pl-3 text-xs text-foreground-700" data-testid="initial-fees-log">
              {fees.log.map((e, k) => <li key={k}><span className="text-foreground-500">{tsDay(e.at)}{e.by ? ` · ${e.by}` : ""}</span> &middot; {e.summary}</li>)}
            </ol>
          ) : null}
        </div>
      ) : null}

      {panel ? <ActionPanel panel={panel} fees={fees} onClose={() => setPanel(null)} onDone={done} /> : null}
    </section>
  );
}

function ActionPanel({ panel, fees, onClose, onDone }: { panel: Exclude<Panel, null>; fees: InitialFees; onClose: () => void; onDone: (input: InitialFeesAction, message: string) => Promise<void> }) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(panel === "record" ? melbourneToday() : "");
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState("bank_transfer");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = { split: "Split initial fees", split_cancel: "Cancel the split", record: "Record a payment received", override: "Override for CoE / VoE" }[panel];
  const save = async () => {
    setError("");
    const cents = dollarsToCents(amount);
    let input: InitialFeesAction; let message: string;
    if (panel === "split") {
      if (cents == null) { setError("Enter the first part."); return; }
      input = { action: "split_set", firstPartCents: cents, remainderDueDate: date, reason }; message = `Split: first part ${money(cents)}.`;
    } else if (panel === "record") {
      if (cents == null) { setError("Enter the amount received."); return; }
      input = { action: "record_received", amountCents: cents, method, reference, receivedOn: date }; message = `Payment of ${money(cents)} recorded.`;
    } else if (panel === "split_cancel") { input = { action: "split_cancel", reason }; message = "Split cancelled."; }
    else { input = { action: "override", reason }; message = "Override recorded."; }
    setBusy(true);
    try { await onDone(input, message); } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); } finally { setBusy(false); }
  };
  return (
    <Drawer title={title} onClose={onClose} width="narrow" testId={`initial-fees-${panel}`}>
      <div className="space-y-3 text-sm">
        <p className="rounded-lg bg-background-100 px-3 py-2 text-xs text-foreground-700">
          Initial fees {money(fees.billedCents)} &middot; paid {money(fees.paidCents)} &middot; to pay {money(fees.balanceCents)}</p>
        {panel === "split" ? (
          <p className="text-xs text-foreground-600">Use this when the agent or student arranged it with SLIT. The first part is at least {money(fees.minFirstPartCents)}; the split takes effect once it is received
            (paid through the pay link or recorded here). Until then it shows &quot;Waiting for the first payment&quot;.</p>
        ) : null}
        {panel === "override" ? (
          <p className="text-xs text-foreground-600">Only for exceptional cases where nothing has been received: the CoE / VoE may then be issued without the initial fees. The reason is logged.</p>
        ) : null}
        {panel === "split" || panel === "record" ? (
          <label className="block text-xs font-medium text-foreground-800">{panel === "split" ? "First part ($)" : "Amount received ($)"}
            <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="initial-fees-amount"
              placeholder={panel === "split" ? money(fees.minFirstPartCents) : money(fees.minPayCents)} /></label>
        ) : null}
        {panel === "split" ? (
          <label className="block text-xs font-medium text-foreground-800">Due date for the rest
            <input type="date" className={input} min={melbourneToday()} value={date} onChange={(e) => setDate(e.target.value)} data-testid="initial-fees-date" /></label>
        ) : null}
        {panel === "record" ? (
          <>
            <label className="block text-xs font-medium text-foreground-800">How it was paid
              <select className={input} value={method} onChange={(e) => setMethod(e.target.value)} data-testid="initial-fees-method">
                {INITIAL_FEES_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
            <label className="block text-xs font-medium text-foreground-800">Reference (bank / EFTPOS receipt)
              <input className={input} value={reference} onChange={(e) => setReference(e.target.value)} data-testid="initial-fees-reference" /></label>
            <label className="block text-xs font-medium text-foreground-800">Received on
              <input type="date" className={input} max={melbourneToday()} value={date} onChange={(e) => setDate(e.target.value)} data-testid="initial-fees-date" /></label>
            <p className="text-xs text-foreground-600">A receipt is numbered and emailed to the student.{fees.state === "due" ? ` Less than the full ${money(fees.balanceCents)} needs a split first.` : ""}</p>
          </>
        ) : (
          <label className="block text-xs font-medium text-foreground-800">Reason
            <textarea className={`${input} h-20 py-1.5`} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="initial-fees-reason" /></label>
        )}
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

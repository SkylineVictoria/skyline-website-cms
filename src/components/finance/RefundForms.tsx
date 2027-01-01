// REFUND-RULES (owner 2026-12-16): after a withdrawal the student fills in their refund form on Fees & payments: the amount is calculated
// from what they paid (shown, never typed), refund to the card (only when they paid by card) or a bank transfer (bank details), the reason
// and their signature. Sending it opens the refund request (the RTO Manager assesses, the CEO approves, the Accountant pays).
// REFUND-RULES-2 (owner 2026-12-16): before the induction is completed the student can also ask without a withdrawal (Request a refund:
// portal_refund_options / portal_refund_request open the same form), also for an application with no Qualification; once the induction
// is completed there is no request, only "Student has started: no refund".
// rule-policy: technical refund-rules 2026-12-16 owner (REFUND-RULES): the form and its checks live in portal_refund_form_submit; no configurable value.
import { brandText, rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import SignatureInput from "@/components/signing/SignatureInput";

interface Calc { stage: string; rule: string; paidCents: number; keptCents: number; suggestedCents: number; canCard: boolean }
interface RefundForm { id: string; status: "open" | "submitted"; openedReason: string; createdAt: string; reference: string | null; course: string | null;
  method: "card" | "bank" | null; bankHint: string | null; submittedAt: string | null; refund: { number: string; status: string; approvedCents: number | null } | null; calc: Calc }

const money = (c: number | null | undefined) => (Number(c ?? 0) / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const REFUND_STATUS: Record<string, string> = { requested: "Being assessed", returned: "Being assessed", pending_ceo: "Waiting for approval", approved: "Approved: being paid",
  completed: "Paid", rejected: "Not approved", cancelled: "Cancelled" };
const input = "mt-1 block w-full rounded-md border border-background-300 bg-white px-3 py-2 text-sm";

// rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
interface RefundOption { enrolmentId: string | null; applicationId: string | null; label: string; stage: "before_induction" | "after_induction" | "before_course_start"; rule: string; paidCents: number; keptCents: number;
  suggestedCents: number; pending: boolean; canRequest: boolean }

export default function RefundForms() {
  const [forms, setForms] = useState<RefundForm[]>([]);
  const [options, setOptions] = useState<RefundOption[]>([]);
  const load = useCallback(async () => {
    const [{ data }, o] = await Promise.all([supabase.rpc("portal_refund_forms"), supabase.rpc("portal_refund_options")]);
    setForms(((data ?? []) as RefundForm[]));
    setOptions(((o.data ?? []) as RefundOption[]).filter((x) => !x.pending && x.paidCents > 0));
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  if (!forms.length && !options.length) return null;
  return <section className="space-y-3" data-testid="refund-forms">
    {forms.map((f) => f.status === "open" ? <OpenForm key={f.id} form={f} onSent={() => void load()} /> : <SentForm key={f.id} form={f} />)}
    {options.map((o) => <RequestOption key={o.enrolmentId ?? o.applicationId} option={o} onOpened={() => void load()} />)}
  </section>;
}

/** Request a refund (before the induction only); after it just the line. */
function RequestOption({ option: o, onOpened }: { option: RefundOption; onOpened: () => void }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const ask = async () => {
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("portal_refund_request", { p_application: o.enrolmentId ? null : o.applicationId, p_enrolment: o.enrolmentId });
    setBusy(false);
    if (e) { setError(e.message); return; }
    onOpened();
  };
  return <div className="rounded-xl border border-background-200 bg-white p-4" data-testid="refund-option">
    <h2 className="font-heading text-base font-semibold">Refund · {o.label}</h2>
    {o.canRequest ? <>
      <div className="mt-2"><Breakdown calc={{ stage: o.stage, rule: o.rule, paidCents: o.paidCents, keptCents: o.keptCents, suggestedCents: o.suggestedCents, canCard: false }} /></div>
      {error ? <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      <button type="button" disabled={busy} onClick={() => void ask()} data-testid="refund-request"
        className="mt-3 rounded-md border border-primary-500 px-4 py-2 text-sm font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-50">{busy ? "Opening…" : "Request a refund"}</button>
    </> : <p className="mt-1 text-sm font-medium text-foreground-700" data-testid="refund-no-refund">Student has started: no refund.</p>}
  </div>;
}

function Breakdown({ calc }: { calc: Calc }) {
  return <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="refund-calc">
    <dt className="text-foreground-600">You paid</dt><dd className="font-medium">{money(calc.paidCents)}</dd>
    <dt className="text-foreground-600">{brandText("Kept by SLIT")}</dt><dd className="font-medium">{money(calc.keptCents)}</dd>
    <dt className="text-foreground-600">Refund</dt><dd className="font-semibold text-foreground-900" data-testid="refund-calc-amount">{calc.stage === "after_induction" ? "No refund" : money(calc.suggestedCents)}</dd>
    <dd className="col-span-2 text-xs text-foreground-600">{calc.rule}</dd>
  </dl>;
}

function SentForm({ form }: { form: RefundForm }) {
  return <div className="rounded-xl border border-background-200 bg-white p-4" data-testid="refund-form-sent">
    <h2 className="font-heading text-base font-semibold">Refund request {form.refund?.number ?? ""}</h2>
    <p className="text-sm text-foreground-700">{form.course ?? form.reference ?? ""} · sent {form.submittedAt ? new Date(form.submittedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() }) : ""} ·{" "}
      {form.method === "card" ? "to your card" : `bank transfer (${form.bankHint ?? ""})`}</p>
    <p className="mt-1 text-sm font-semibold" data-testid="refund-form-status">{REFUND_STATUS[form.refund?.status ?? ""] ?? "Sent"}{form.refund?.approvedCents ? ` · ${money(form.refund.approvedCents)}` : ""}</p>
  </div>;
}

function OpenForm({ form, onSent }: { form: RefundForm; onSent: () => void }) {
  const [method, setMethod] = useState<"card" | "bank" | "">(form.calc.canCard ? "card" : "bank");
  const [kind, setKind] = useState<"au" | "intl">("au");
  const [bank, setBank] = useState({ accountName: "", bankName: "", bsb: "", accountNumber: "", iban: "", swift: "", bankAddress: "" });
  const [reason, setReason] = useState("");
  const [name, setName] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof bank) => (e: React.ChangeEvent<HTMLInputElement>) => setBank((b) => ({ ...b, [k]: e.target.value }));
  const bankOk = method !== "bank" || (bank.accountName.trim() && (kind === "au" ? bank.bsb.trim() && bank.accountNumber.trim() : bank.iban.trim() && bank.swift.trim()));
  const ready = !!method && !!bankOk && !!reason.trim() && !!name.trim() && !!signature;
  const send = async () => {
    setBusy(true); setError("");
    const details = kind === "au" ? { accountName: bank.accountName, bankName: bank.bankName, bsb: bank.bsb, accountNumber: bank.accountNumber }
      : { accountName: bank.accountName, bankName: bank.bankName, iban: bank.iban, swift: bank.swift, bankAddress: bank.bankAddress };
    const { error: e } = await supabase.rpc("portal_refund_form_submit", { p_form: form.id, p_method: method, p_bank: method === "bank" ? details : null,
      p_reason: reason, p_signature: `data:image/png;base64,${signature}`, p_signed_name: name });
    setBusy(false);
    if (e) { setError(e.message); return; }
    onSent();
  };
  return <div className="rounded-xl border border-primary-200 bg-white p-4" data-testid="refund-form">
    <h2 className="font-heading text-base font-semibold">Request your refund</h2>
    <p className="text-sm text-foreground-700">{form.openedReason}{form.course ? ` · ${form.course}` : ""}{form.reference ? ` · ${form.reference}` : ""}</p>
    <div className="mt-3"><Breakdown calc={form.calc} /></div>
    <fieldset className="mt-4 space-y-2" disabled={busy}>
      <legend className="text-sm font-semibold">How do you want it paid?</legend>
      <label className={`flex items-center gap-2 text-sm ${form.calc.canCard ? "" : "opacity-50"}`}>
        <input type="radio" name={`m-${form.id}`} checked={method === "card"} disabled={!form.calc.canCard} onChange={() => setMethod("card")} data-testid="refund-method-card" />
        Back to the card I paid with{form.calc.canCard ? "" : " (you did not pay by card)"}</label>
      <label className="flex items-center gap-2 text-sm">
        <input type="radio" name={`m-${form.id}`} checked={method === "bank"} onChange={() => setMethod("bank")} data-testid="refund-method-bank" />Bank transfer</label>
      {method === "bank" ? <div className="space-y-2 rounded-lg border border-background-200 p-3">
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex items-center gap-1"><input type="radio" checked={kind === "au"} onChange={() => setKind("au")} />Australian account</label>
          <label className="flex items-center gap-1"><input type="radio" checked={kind === "intl"} onChange={() => setKind("intl")} />Overseas account</label>
        </div>
        <label className="block text-sm">Account name<input className={input} value={bank.accountName} onChange={set("accountName")} autoComplete="off" data-testid="refund-account-name" /></label>
        <label className="block text-sm">Bank name<input className={input} value={bank.bankName} onChange={set("bankName")} autoComplete="off" /></label>
        {kind === "au" ? <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm">BSB<input className={input} inputMode="numeric" value={bank.bsb} onChange={set("bsb")} placeholder="000-000" autoComplete="off" data-testid="refund-bsb" /></label>
          <label className="block text-sm">Account number<input className={input} inputMode="numeric" value={bank.accountNumber} onChange={set("accountNumber")} autoComplete="off" data-testid="refund-account-number" /></label>
        </div> : <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm">IBAN<input className={input} value={bank.iban} onChange={set("iban")} autoComplete="off" /></label>
          <label className="block text-sm">SWIFT code<input className={input} value={bank.swift} onChange={set("swift")} autoComplete="off" /></label>
          <label className="block text-sm sm:col-span-2">Bank address<input className={input} value={bank.bankAddress} onChange={set("bankAddress")} autoComplete="off" /></label>
        </div>}
      </div> : null}
      <label className="block text-sm font-semibold">Reason for your refund<textarea className={input} rows={3} maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="refund-reason" /></label>
      <p className="text-xs text-foreground-600">{brandText("I have read SLIT's refund policy and understand that the refund can only be made to me or to a person I authorise in writing.")}</p>
      <label className="block text-sm font-semibold">Your full name<input className={input} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} data-testid="refund-signed-name" /></label>
      <div><p className="text-sm font-semibold">Signature</p><SignatureInput name={name} testId="refund-signature" onChange={(v) => setSignature(v?.png ?? null)} /></div>
    </fieldset>
    {error ? <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <button type="button" disabled={!ready || busy} onClick={() => void send()} data-testid="refund-send"
      className="mt-3 rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-600 disabled:opacity-50">{busy ? "Sending…" : "Send my refund request"}</button>
    {!ready ? <p className="mt-1 text-xs text-foreground-600">Fill in how you want it paid, the reason, your name and your signature.</p> : null}
  </div>;
}

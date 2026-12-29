// PAYROLL-ONE-PLACE (owner 2026-12-29): a person's pay in one place: what is filled, whether they are ready to be paid, what differs in Xero, and the one Payroll form.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screens only; what is missing and what differs is decided on the server (fixedRules.ts); no configurable value.
// HR-SCREENS-COMPACT (owner 2026-12-29): one card per topic (Pay, Bank, Tax, Super), each with one short status and its own Edit in place.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, Badge, DetailsLeft, LINK, Message, Saved } from "@/components/hr/HrUi";
import InfoCard, { type InfoRow } from "@/components/hr/InfoCard";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonReady } from "@/lib/reason";
import { Button, Card } from "@/pages/admin/components/ui";
import { formatBsb, revealEmployeeBank, type EmployeeBank } from "@/lib/employeesApi";
import { clearPayroll, getPayroll, staffXero, type PayReady, type Payroll, type PayrollPart, type XeroStaff } from "@/lib/hrmsApi";
import { fmtDate, fmtDateTime, hoursLabel, money, weekdayNames } from "@/lib/hrTime";
import { useDataChanged } from "@/lib/liveData";
import { partOf, taxText, tfnText, xeroMatched, type PayPart } from "./xeroText";
import { usePayrollForm, type PayPerson } from "./usePayrollForm";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** The Payroll form over the current screen. */
export function PayrollDrawer({ profileId, onClose, onDone }: { profileId: string; onClose: () => void; onDone?: (text: string) => void }) {
  const v = usePayrollForm({ profileId, onClose, onDone });
  return <Modal open title={v.title} width="max-w-2xl" closable={!v.busy} fresh={v.fresh} onClose={onClose} footer={v.footer}>{v.body}</Modal>;
}

/** One part of the Payroll form inside its card, with its own Save and Cancel. */
export function PayrollPartForm({ profileId, part, person, onClose, onDone }: { profileId: string; part: PayPart; person?: PayPerson; onClose: () => void; onDone?: (text: string) => void }) {
  const v = usePayrollForm({ profileId, part, person, onClose, onDone });
  return <div>{v.body}<div className="mt-4 flex flex-wrap justify-end gap-2">{v.footer}</div></div>;
}

/** Ready, or exactly what is missing. */
export function ReadyText({ ready, testId }: { ready: PayReady; testId?: string }) {
  return <div data-testid={testId}><Badge tone={ready.ready ? "success" : "primary"}>{ready.ready ? "Ready to be paid" : "Not ready to be paid"}</Badge>
    {ready.missing.length ? <div className="mt-1.5"><DetailsLeft items={ready.missing.map((m) => m.label)} /></div> : null}
    {ready.warnings.length ? <p className="mt-1 break-words text-sm text-foreground-700">{ready.warnings.map((m) => m.label).join(". ")}.</p> : null}</div>;
}

const BANK = ["accountName", "bsb", "accountNumber"], TAX = ["taxResidency", "taxThreshold", "studyLoan", "jobType"];
/** What is saved in Skyline and can be removed: the bank account, the tax answers, the super. */
const savedParts = (d: Payroll): { id: PayrollPart; label: string; text: string }[] => {
  const h = d.here, tax = h.tax;
  return [...(h.bank.last3 ? [{ id: "bank" as const, label: "Bank account", text: `${h.bank.accountName}, account ending ${h.bank.last3}` }] : []),
    ...(tax.residency || tax.threshold || tax.loan || tax.tfnReason ? [{ id: "tax" as const, label: "Tax details", text: taxText(tax) || (tax.tfnReason ? `Tax file number: ${tfnText(tax, false)}` : "Started, not complete") }] : []),
    ...(h.super.choice || h.super.member ? [{ id: "super" as const, label: "Super", text: h.super.text || "Started, not complete" }] : [])];
};

/** PAYROLL-LIVE-TEST (owner 2026-12-29): details saved by mistake, removed with a reason. */
function RemoveDetails({ d, first, onClose, onDone }: { d: Payroll; first: PayrollPart[]; onClose: () => void; onDone: (text: string) => void }) {
  const parts = savedParts(d), [picked, setPicked] = useState<PayrollPart[]>(first), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async () => { setBusy(true); setError(""); try { const r = await clearPayroll(d.profileId, picked, reason.trim()); onDone(`Removed: ${r.removed.join(", ")}.`); } catch (e) { setError(messageOf(e)); setBusy(false); } };
  return <Modal open title="Remove payroll details" width="max-w-lg" closable={!busy} onClose={onClose} footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
    <NeedsButton variant="danger" missing={[picked.length ? "" : "what to remove", reasonReady(reason) ? "" : "a reason"]} disabled={busy} onClick={() => void save()} data-testid="payroll-clear-save">{busy ? "Removing…" : "Remove"}</NeedsButton></>}>
    <div className="space-y-4" data-testid="payroll-clear">
      <fieldset className="space-y-2"><legend className="mb-1.5 text-label font-medium text-foreground-800">What to remove</legend>{parts.map((p) => <label key={p.id} className="flex cursor-pointer items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary-500" checked={picked.includes(p.id)} onChange={(e) => setPicked((l) => (e.target.checked ? [...l, p.id] : l.filter((x) => x !== p.id)))} data-testid={`payroll-clear-${p.id}`} />
        <span className="min-w-0"><b className="font-semibold text-foreground-950">{p.label}</b><span className="block break-words text-foreground-600">{p.text}</span></span></label>)}</fieldset>
      <ReasonBox value={reason} onChange={setReason} hint="Kept in their history" testId="payroll-clear-reason" />
      <p className="text-sm text-foreground-700">They are deleted in Skyline and cannot be brought back. Nothing is sent to Xero{d.xero.person?.xeroEmployeeId ? ", which keeps what it has" : ""}.</p>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    </div></Modal>;
}

export default function PayrollCard({ profileId, onChanged }: { profileId: string; onChanged?: () => void }) {
  const [d, setD] = useState<Payroll | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [open, setOpen] = useState(false), [part, setPart] = useState<PayPart | "">(""), [busy, setBusy] = useState(false), [full, setFull] = useState<EmployeeBank | null>(null), [removing, setRemoving] = useState<PayrollPart[] | null>(null);
  const load = useCallback(async () => { try { setD(await getPayroll(profileId)); setError(""); } catch (e) { setError(messageOf(e)); } }, [profileId]);
  useEffect(() => { setFull(null); void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  if (!d) return <Card className="p-5">{error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="panel" rows={5} label="Loading payroll" />}</Card>;

  const h = d.here, x = d.xero, p = x.person, matched = xeroMatched(x), rows = p?.compare ?? [], pay = d.pay, bank = full ? { ...full, bsb: formatBsb(full.bsb) } : null;
  const differs = matched ? rows.filter((c) => c.here && c.there && ["different", "payroll"].includes(c.state)) : [];
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  /** What Skyline has, else what Xero has. */
  const either = (mine: string, field: string) => { const there = matched ? rows.find((c) => c.field === field)?.there : ""; return mine || (there ? <>{there}<span className="block text-xs text-foreground-600">From Xero</span></> : ""); };
  const extras = h.extras.filter((e) => !e.removed);
  const paid = !d.contractor && d.inXero && d.active && !!p, failed = !!p?.pending && !p.pending.sending;
  /** One short status for a card: what is left, or that Xero has something else. */
  const status = (k: PayPart): ReactNode => {
    if (!paid || !p) return null;
    const left = p.ready.missing.filter((m) => m.field !== "match" && partOf(BANK.includes(m.field) ? "bank" : TAX.includes(m.field) ? "tax" : m.field) === k).length + p.ready.warnings.filter((w) => partOf(w.field) === k && ["super", "tfn"].includes(w.field)).length;
    const other = differs.some((c) => partOf(c.field) === k);
    return <span data-testid={`payroll-status-${k}`}><Badge tone={left ? "primary" : other ? "warn" : "success"}>{left ? `${left} left` : other ? "Different in Xero" : "Complete"}</Badge></span>;
  };
  const done = (text: string) => { setPart(""); setNotice(text); setFull(null); onChanged?.(); void load(); };
  const card = (k: "pay" | "bank" | "tax" | "super", title: string, rows: InfoRow[], more?: ReactNode) => <InfoCard title={title} testId={`payroll-${k}-card`} status={status(k)} onEdit={() => setPart(k)} rows={rows} more={more} editing={part === k ? <PayrollPartForm key={k} profileId={profileId} part={k} onClose={() => { setPart(""); void load(); }} onDone={done} /> : null} />;
  const small = "cursor-pointer rounded text-label font-medium text-foreground-700 hover:text-foreground-950 hover:underline disabled:opacity-50";
  return <div className="space-y-4" data-testid="payroll-card">
    <Saved text={notice} onDone={() => setNotice("")} testId="payroll-saved" />
    {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2" data-testid="payroll-state">
      <div className="min-w-0 flex-1 basis-64">{d.contractor ? <p className="text-sm text-foreground-700">A subcontractor is not paid through Xero payroll.</p> : !d.inXero ? <p className="text-sm text-foreground-700">Not paid through Xero payroll. Nothing goes to Xero.</p> : !d.active ? <p className="text-sm text-foreground-700">Only active staff are paid.</p> : p ? <ReadyText ready={p.ready} testId="payroll-ready" /> : null}</div>
      <div className="flex flex-wrap items-center gap-3">{savedParts(d).length ? <button type="button" className={small} onClick={() => setRemoving([])} data-testid="payroll-remove">Remove details</button> : null}
        {failed ? <Button size="sm" onClick={() => setOpen(true)} data-testid="payroll-open">Open and retry</Button> : paid && (!p.ready.ready || !p.xeroEmployeeId) ? <Button size="sm" onClick={() => setOpen(true)} data-testid="payroll-open">Complete payroll</Button> : null}</div></div>
    {p?.pending || differs.length ? <Message title={p?.pending ? (p.pending.sending ? "Being updated in Xero." : "Not in Xero yet.") : "Different in Xero."} testId="payroll-card-pending">{p?.pending?.reason}
      {differs.length ? <span className="block" data-testid="payroll-differs">{differs.map((c) => <span key={c.field} className="mt-1 block break-words">{c.label}: Skyline {c.here}, Xero {c.there}{c.note ? `. ${c.note}` : ""}.</span>)}<span className="mt-1 block text-xs text-foreground-600">Xero read {fmtDateTime(p?.detailsAt)}</span></span> : null}</Message> : null}
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      {card("pay", "Pay", [
        { label: "Pay", value: either(h.pay.kind === "salary" && h.pay.amount ? `Salary ${money(h.pay.amount)} a year` : h.pay.kind === "hourly" && h.pay.amount ? `Hourly ${money(h.pay.amount)}` : "", "pay"), testId: "payroll-now-pay" },
        { label: "Pay schedule", value: pay.payScheduleName }, { label: "Weekly hours", value: hoursLabel(pay.effectiveOrdinaryHoursWeek) }, { label: "Usual work days", value: `${weekdayNames(pay.effectiveUsualWorkDays)} · ${hoursLabel(pay.dailyHours)} a day` },
        { label: "Job title", value: either(h.jobTitle, "jobTitle") }, { label: "Start date", value: h.startDate ? fmtDate(h.startDate, { day: "numeric", month: "short", year: "numeric" }) : either("", "startDate") },
        ...(d.contractor ? [] : [{ label: "Regular extras", value: extras.length ? extras.map((e) => `${e.name} ${money(e.amount)}`).join(", ") : "None", testId: "payroll-now-extras" }]), ...(pay.award ? [{ label: "Award", value: pay.award }] : []),
        ...(d.contractor || !d.inXero ? [] : [{ label: "Xero employee", value: p?.xeroName ?? (x.connected ? "Not in Xero yet" : "Xero is not connected"), testId: "payroll-now-xero" }])])}
      <div className="min-w-0 space-y-4">
        {card("bank", "Bank", [{ label: "Account", value: h.bank.last3 ? bank ? <span data-testid="payroll-bank-full">{bank.accountName}, BSB {bank.bsb}, account {bank.accountNumber}</span> : `${h.bank.accountName}, account ending ${h.bank.last3}` : either("", "bank"), testId: "payroll-now-bank" }],
          h.bank.last3 ? <>{full ? <button type="button" className={small} onClick={() => setFull(null)} data-testid="bank-hide">Hide</button> : <button type="button" className={small} disabled={busy} title="Shown in full and recorded in their history" onClick={() => void run(async () => { setFull(await revealEmployeeBank(profileId)); onChanged?.(); })} data-testid="bank-reveal">Reveal</button>}
            <button type="button" className={small} disabled={busy} onClick={() => setRemoving(["bank"])} data-testid="bank-remove">Remove</button></> : null)}
        {d.contractor ? null : card("tax", "Tax", [{ label: "Tax answers", value: h.tax.whm ? "Working holiday visa: payroll sets their tax in Xero" : either(taxText(h.tax), "tax"), testId: "payroll-now-tax" }, { label: "Tax file number", value: tfnText(h.tax, matched && rows.find((c) => c.field === "tfn")?.there === "In Xero"), testId: "payroll-now-tfn" }])}
        {d.contractor ? null : card("super", "Super", [{ label: "Fund", value: either(h.super.text, "super") || (h.super.choice ? "Started, not complete" : ""), testId: "payroll-now-super" }])}
      </div></div>
    {open ? <PayrollDrawer profileId={profileId} onClose={() => setOpen(false)} onDone={done} /> : null}
    {removing ? <RemoveDetails d={d} first={removing} onClose={() => setRemoving(null)} onDone={(text) => { setRemoving(null); done(text); }} /> : null}
  </div>;
}

/** On a person's page, above the tabs: not in Xero yet or not ready to be paid, with the one next step. Nothing when all is well or Xero is not used. */
export function PayrollNote({ profileId, onDone }: { profileId: string; onDone?: (text: string) => void }) {
  const [x, setX] = useState<XeroStaff | null>(null), [open, setOpen] = useState(false);
  const load = useCallback(async () => { try { setX(await staffXero(profileId)); } catch { setX(null); } }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const p = x?.person;
  if (!x?.connected || !x.inPayroll || !p) return null;
  const failed = !!p.pending && !p.pending.sending, waiting = p.pending?.sending || p.adding;
  const [badge, words, button, left = []]: [string, string, string, string[]?] = waiting ? [p.adding ? "Being added to Xero" : "Being updated in Xero", "See the result in two minutes.", ""] : failed ? ["Not in Xero yet", p.pending!.reason, "Retry"] : !p.xeroEmployeeId ? ["Not in Xero yet", p.candidates.length ? "Somebody like them is there already: check the match." : p.missing.length ? "" : "Nothing is missing.", "Open payroll", p.candidates.length ? [] : p.missing]
    : !p.ready.ready ? ["Not ready to be paid", "", "Open payroll", p.ready.missing.map((m) => m.label)] : ["", "", ""];
  return <>{badge ? <div className="mb-4"><Message title={`${badge}.`} testId="payroll-note" action={button ? <Button size="sm" onClick={() => setOpen(true)} data-testid="payroll-note-open">{button}</Button> : null}>{words}<DetailsLeft items={left} /></Message></div> : null}
    {open ? <PayrollDrawer profileId={profileId} onClose={() => { setOpen(false); void load(); }} onDone={onDone} /> : null}</>;
}

// PAYROLL-ONE-PLACE (owner 2026-12-29): a person's pay in one place: what is filled, whether they are ready to be paid, what differs in Xero, and the one Payroll form.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screens only; what is missing and what differs is decided on the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, Badge, LINK, NOTICE, Saved } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonReady } from "@/lib/reason";
import { Button, Card } from "@/pages/admin/components/ui";
import { formatBsb, revealEmployeeBank, type EmployeeBank } from "@/lib/employeesApi";
import { clearPayroll, getPayroll, staffXero, type PayReady, type Payroll, type PayrollPart, type XeroStaff } from "@/lib/hrmsApi";
import { fmtDate, fmtDateTime, hoursLabel, money, weekdayNames } from "@/lib/hrTime";
import { useDataChanged } from "@/lib/liveData";
import { neededText, taxText, tfnText, xeroMatched } from "./xeroText";
import { usePayrollForm } from "./usePayrollForm";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** The Payroll form over the current screen. */
export function PayrollDrawer({ profileId, onClose, onDone }: { profileId: string; onClose: () => void; onDone?: (text: string) => void }) {
  const v = usePayrollForm({ profileId, onClose, onDone });
  return <Modal open title={v.title} width="max-w-2xl" closable={!v.busy} fresh={v.fresh} onClose={onClose} footer={v.footer}>{v.body}</Modal>;
}

/** Ready, or exactly what is missing. */
export function ReadyText({ ready, testId }: { ready: PayReady; testId?: string }) {
  return <div data-testid={testId}><Badge tone={ready.ready ? "success" : "primary"}>{ready.ready ? "Ready to be paid" : "Not ready to be paid"}</Badge>
    {ready.missing.length ? <p className="mt-1 break-words text-sm text-foreground-900">Missing: {ready.missing.map((m) => m.label).join(", ")}.</p> : null}
    {ready.warnings.length ? <p className="mt-1 break-words text-sm text-foreground-700">{ready.warnings.map((m) => m.label).join(". ")}.</p> : null}</div>;
}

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
  const [d, setD] = useState<Payroll | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [full, setFull] = useState<EmployeeBank | null>(null), [removing, setRemoving] = useState<PayrollPart[] | null>(null);
  const load = useCallback(async () => { try { setD(await getPayroll(profileId)); setError(""); } catch (e) { setError(messageOf(e)); } }, [profileId]);
  useEffect(() => { setFull(null); void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  if (!d) return <Card className="p-5">{error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="panel" rows={5} label="Loading payroll" />}</Card>;

  const h = d.here, x = d.xero, p = x.person, matched = xeroMatched(x), rows = p?.compare ?? [], pay = d.pay, bank = full ? { ...full, bsb: formatBsb(full.bsb) } : null;
  const differs = matched ? rows.filter((c) => c.here && c.there && ["different", "payroll"].includes(c.state)) : [];
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  const item = (label: string, value: ReactNode, testId?: string) => <div className="min-w-0"><dt className="text-xs font-medium text-foreground-600">{label}</dt><dd className="mt-0.5 break-words text-sm text-foreground-900" data-testid={testId}>{value || "Not filled in yet"}</dd></div>;
  /** What Skyline has, else what Xero has. */
  const either = (mine: string, field: string) => { const there = matched ? rows.find((c) => c.field === field)?.there : ""; return mine || (there ? <>{there}<span className="block text-xs text-foreground-600">From Xero</span></> : ""); };
  const extras = h.extras.filter((e) => !e.removed);
  return <Card className="p-5" data-testid="payroll-card">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-heading text-base font-bold text-foreground-950">Payroll</h2><div className="flex flex-wrap gap-2">{savedParts(d).length ? <Button size="sm" variant="outline" onClick={() => setRemoving([])} data-testid="payroll-remove">Remove details</Button> : null}<Button size="sm" onClick={() => setOpen(true)} data-testid="payroll-open">{p?.pending && !p.pending.sending ? "Open and retry" : "Edit payroll"}</Button></div></div>
    <Saved text={notice} onDone={() => setNotice("")} testId="payroll-saved" />
    {error ? <p role="alert" className={`mb-3 ${ALERT}`}>{error}</p> : null}
    <div className="mb-4 space-y-2" data-testid="payroll-state">
      {d.contractor ? <p className="text-sm text-foreground-700">A subcontractor is not paid through Xero payroll.</p> : !d.inXero ? <p className="text-sm text-foreground-700">Not paid through Xero payroll. Nothing goes to Xero.</p> : !d.active ? <p className="text-sm text-foreground-700">Only active staff are paid.</p> : p ? <ReadyText ready={p.ready} testId="payroll-ready" /> : null}
      {p?.pending ? <p className={NOTICE} data-testid="payroll-card-pending"><b>{p.pending.sending ? "Being updated in Xero." : "Not in Xero yet."}</b> {p.pending.reason}</p> : null}
      {differs.length ? <div className={NOTICE} data-testid="payroll-differs"><p className="font-semibold">Different in Xero, read {fmtDateTime(p?.detailsAt)}</p>{differs.map((c) => <p key={c.field} className="mt-1 break-words">{c.label}: Skyline {c.here}, Xero {c.there}{c.note ? `. ${c.note}` : ""}.</p>)}</div> : null}
    </div>
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {item("Pay", either(h.pay.kind === "salary" && h.pay.amount ? `Salary ${money(h.pay.amount)} a year` : h.pay.kind === "hourly" && h.pay.amount ? `Hourly ${money(h.pay.amount)}` : "", "pay"), "payroll-now-pay")}
      {item("Pay schedule", pay.payScheduleName)}{item("Weekly hours", hoursLabel(pay.effectiveOrdinaryHoursWeek))}{item("Usual work days", `${weekdayNames(pay.effectiveUsualWorkDays)} · ${hoursLabel(pay.dailyHours)} a day`)}
      {item("Job title", either(h.jobTitle, "jobTitle"))}{item("Start date", h.startDate ? fmtDate(h.startDate, { day: "numeric", month: "short", year: "numeric" }) : either("", "startDate"))}
      {item("Bank account", h.bank.last3 ? <>{bank ? <span data-testid="payroll-bank-full">{bank.accountName}, BSB {bank.bsb}, account {bank.accountNumber}</span> : `${h.bank.accountName}, account ending ${h.bank.last3}`}<span className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
        {full ? <button type="button" className={LINK} onClick={() => setFull(null)} data-testid="bank-hide">Hide</button> : <button type="button" className={LINK} disabled={busy} title="Shown in full and recorded in their history" onClick={() => void run(async () => { setFull(await revealEmployeeBank(profileId)); onChanged?.(); })} data-testid="bank-reveal">Reveal</button>}
        <button type="button" className={LINK} disabled={busy} onClick={() => setRemoving(["bank"])} data-testid="bank-remove">Remove</button></span></> : either("", "bank"), "payroll-now-bank")}
      {d.contractor ? null : <>{item("Tax", h.tax.whm ? "Working holiday visa: payroll sets their tax in Xero" : either(taxText(h.tax), "tax"), "payroll-now-tax")}{item("Tax file number", tfnText(h.tax, matched && rows.find((c) => c.field === "tfn")?.there === "In Xero"), "payroll-now-tfn")}
        {item("Super", either(h.super.text, "super") || (h.super.choice ? "Started, not complete" : ""), "payroll-now-super")}{item("Regular extras", extras.length ? extras.map((e) => `${e.name} ${money(e.amount)}`).join(", ") : "None", "payroll-now-extras")}</>}
      {pay.award ? item("Award", pay.award) : null}{d.contractor || !d.inXero ? null : item("Xero employee", p?.xeroName ?? (x.connected ? "Not in Xero yet" : "Xero is not connected"), "payroll-now-xero")}
    </dl>
    {open ? <PayrollDrawer profileId={profileId} onClose={() => setOpen(false)} onDone={(text) => { setNotice(text); setFull(null); onChanged?.(); void load(); }} /> : null}
    {removing ? <RemoveDetails d={d} first={removing} onClose={() => setRemoving(null)} onDone={(text) => { setRemoving(null); setFull(null); setNotice(text); onChanged?.(); void load(); }} /> : null}
  </Card>;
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
  const [badge, words, button] = waiting ? [p.adding ? "Being added to Xero" : "Being updated in Xero", "See the result in two minutes.", ""] : failed ? ["Not in Xero yet", p.pending!.reason, "Retry"] : !p.xeroEmployeeId ? ["Not in Xero yet", p.candidates.length ? "Somebody like them is there already: check the match." : p.missing.length ? `Still needed: ${neededText(p.missing)}.` : "Nothing is missing.", "Open payroll"]
    : !p.ready.ready ? ["Not ready to be paid", `Missing: ${p.ready.missing.map((m) => m.label).join(", ")}.`, "Open payroll"] : ["", "", ""];
  return <>{badge ? <div className={`mb-4 flex flex-wrap items-center justify-between gap-3 ${NOTICE}`} data-testid="payroll-note"><p className="min-w-0 flex-1 basis-56 text-sm"><Badge tone="warn">{badge}</Badge> <span className="ml-1 break-words">{words}</span></p>{button ? <Button size="sm" onClick={() => setOpen(true)} data-testid="payroll-note-open">{button}</Button> : null}</div> : null}
    {open ? <PayrollDrawer profileId={profileId} onClose={() => { setOpen(false); void load(); }} onDone={onDone} /> : null}</>;
}

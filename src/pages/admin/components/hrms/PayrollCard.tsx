// PAYROLL-ONE-PLACE (owner 2026-12-29): a person's pay in one place: what is filled, whether they are ready to be paid, what differs in Xero, and the one Payroll form.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screens only; what is missing and what differs is decided on the server (fixedRules.ts); no configurable value.
// HR-PEOPLE-CLEAR (owner 2026-12-30): one sentence (ready, or how many things are left, each with Add), then one list: Pay, Bank, Tax, Super, each a short summary with its own Edit in place; the rest under Show more.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, Badge, DetailsLeft, Fold, Message, Saved } from "@/components/hr/HrUi";
import { InfoRows } from "@/components/hr/InfoCard";
import LoadingState from "@/components/ui/LoadingState";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { plainHours } from "@/lib/leaveWords";
import { reasonReady } from "@/lib/reason";
import { MoreMenu, type MenuItem } from "@/pages/admin/components/rto/overlay";
import { Button, Card } from "@/pages/admin/components/ui";
import { formatBsb, revealEmployeeBank, type EmployeeBank } from "@/lib/employeesApi";
import { clearPayroll, getPayroll, staffXero, type Payroll, type PayrollPart, type XeroStaff } from "@/lib/hrmsApi";
import { fmtDateTime, money, weekdayNames } from "@/lib/hrTime";
import { useDataChanged } from "@/lib/liveData";
import { partOf, taxText, tfnText, thingsLeft, xeroMatched, type PayPart, type Thing } from "./xeroText";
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
      <p className="text-sm text-foreground-700">{brandText("They are deleted in Skyline and cannot be brought back. Nothing is sent to Xero")}{d.xero.person?.xeroEmployeeId ? ", which keeps what it has" : ""}.</p>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    </div></Modal>;
}

const PART_TITLE: Record<PayPart, string> = { personal: "Personal", contact: "Contact", job: "Job", pay: "Pay", bank: "Bank", tax: "Tax", super: "Super" };
type Topic = "pay" | "bank" | "tax" | "super";
/** One part of the form for something that is not on this tab (a birthday, the address, the start date). */
function PartDrawer({ profileId, part, person, onClose, onDone }: { profileId: string; part: PayPart; person?: PayPerson; onClose: () => void; onDone: (text: string) => void }) {
  const v = usePayrollForm({ profileId, part, person, onClose, onDone });
  return <Modal open title={PART_TITLE[part]} width="max-w-lg" closable={!v.busy} fresh={v.fresh} onClose={onClose} footer={v.footer}>{v.body}</Modal>;
}

export default function PayrollCard({ profileId, person, onChanged }: { profileId: string; /** Their name and email, for what is missing there. */ person?: PayPerson; onChanged?: () => void }) {
  const [d, setD] = useState<Payroll | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [open, setOpen] = useState(false), [part, setPart] = useState<PayPart | "">(""), [full, setFull] = useState<EmployeeBank | null>(null), [removing, setRemoving] = useState<PayrollPart[] | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => { try { setD(await getPayroll(profileId)); setError(""); } catch (e) { setError(messageOf(e)); } }, [profileId]);
  useEffect(() => { setFull(null); void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  // Add opens the row it belongs to and brings it into view
  useEffect(() => { if (part) list.current?.querySelector(`[data-testid="payroll-${part}-card"]`)?.scrollIntoView({ block: "nearest" }); }, [part]);
  if (!d) return <Card className="p-4">{error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="panel" rows={5} label="Loading payroll" />}</Card>;

  const h = d.here, x = d.xero, p = x.person, matched = xeroMatched(x), rows = p?.compare ?? [], pay = d.pay, bank = full ? { ...full, bsb: formatBsb(full.bsb) } : null;
  const differs = matched ? rows.filter((c) => c.here && c.there && ["different", "payroll"].includes(c.state)) : [];
  /** What Skyline has, else what Xero has. */
  const either = (mine: string, field: string) => { const there = matched ? rows.find((c) => c.field === field)?.there : ""; return mine || (there ? <>{there}<span className="block text-xs text-foreground-600">From Xero</span></> : ""); };
  const extras = h.extras.filter((e) => !e.removed), saved = savedParts(d), week = plainHours(h.weeklyHours || pay.effectiveOrdinaryHoursWeek).replace(" h", "");
  const paid = !d.contractor && d.inXero && d.active && !!p, failed = !!p?.pending && !p.pending.sending, left = paid && p ? thingsLeft(p.ready) : [], count = left.length;
  const done = (text: string) => { setPart(""); setNotice(text); setFull(null); onChanged?.(); void load(); };
  const reveal = async () => { setError(""); try { setFull(await revealEmployeeBank(profileId)); onChanged?.(); } catch (e) { setError(messageOf(e)); } };
  const remove = (id: PayrollPart): MenuItem[] => (saved.some((s) => s.id === id) ? [{ label: "Remove details", icon: "ri-delete-bin-line", danger: true, onClick: () => setRemoving([id]), testId: `payroll-remove-${id}` }] : []);
  const row = (k: Topic, value: ReactNode, menu: MenuItem[] = []) => {
    const missing = left.some((t) => t.part === k && !t.here) || (!paid && !value), waits = left.some((t) => t.part === k && t.here), other = differs.some((c) => partOf(c.field) === k);
    return <section key={k} className="py-3 first:pt-0 last:pb-0" data-testid={`payroll-${k}-card`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 sm:grid-cols-[4.5rem_minmax(0,1fr)_auto]">
        <h2 className="flex min-h-8 items-center font-heading text-base font-semibold text-foreground-950">{PART_TITLE[k]}</h2>
        {part === k ? null : <><div className="order-last col-span-2 min-w-0 break-words text-sm text-foreground-900 sm:order-none sm:col-span-1 sm:py-1.5" data-testid={`payroll-now-${k}`}>{value || <span className="text-foreground-500">Nothing yet</span>}</div>
          <div className="flex min-h-8 items-center gap-2 sm:gap-3"><span data-testid={`payroll-status-${k}`}>{missing ? <Badge tone="primary">Missing</Badge> : waits ? <Badge tone="warn">Not in Xero yet</Badge> : other ? <Badge tone="warn">Different in Xero</Badge> : <i className="ri-check-line text-lg leading-none text-foreground-800" role="img" aria-label="Complete" title="Complete" />}</span>
            <button type="button" onClick={() => setPart(k)} aria-label={`Edit ${PART_TITLE[k].toLowerCase()}`} className="inline-flex cursor-pointer items-center gap-1 rounded py-1 text-label font-semibold text-primary-700 hover:underline" data-testid={`payroll-${k}-card-edit`}><i className="ri-edit-line" aria-hidden="true" />Edit</button>
            {menu.length ? <MoreMenu label={`More for ${PART_TITLE[k].toLowerCase()}`} items={menu} /> : <span className="w-8" aria-hidden="true" />}</div></>}</div>
      {part === k ? <div className="mt-2"><PayrollPartForm profileId={profileId} part={k} onClose={() => { setPart(""); void load(); }} onDone={done} /></div> : null}</section>;
  };
  const amount = h.pay.amount ? h.pay.kind === "salary" ? `${money(h.pay.amount)} a year` : h.pay.kind === "hourly" ? `${money(h.pay.amount)} an hour` : "" : "", tfn = tfnText(h.tax, matched && rows.find((c) => c.field === "tfn")?.there === "In Xero");
  const sentence = d.contractor ? "A subcontractor is not paid through Xero payroll." : !d.inXero ? "Not paid through Xero payroll. Nothing goes to Xero." : !d.active ? "Only active staff are paid." : "";
  const go = (t: Thing) => { if (t.part && (person || !["personal", "contact"].includes(t.part))) setPart(t.part); else setOpen(true); };
  return <div className="space-y-4" data-testid="payroll-card">
    <Saved text={notice} onDone={() => setNotice("")} testId="payroll-saved" />
    {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    <Card className="p-4"><div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3" data-testid="payroll-state">
      <div className="min-w-0 flex-1 basis-64">{sentence || !p ? <p className="text-sm text-foreground-800">{sentence}</p> : <div data-testid="payroll-ready">
        <p className="flex items-center gap-2 font-heading text-lg font-semibold text-foreground-950">{p.ready.ready ? <i className="ri-check-line text-xl leading-none" aria-hidden="true" /> : null}{!p.ready.ready ? `${count} ${count === 1 ? "thing" : "things"} left` : p.xeroEmployeeId ? "Ready to be paid" : "Nothing is missing, but they are not in Xero yet"}</p>
        {!p.ready.ready && !p.xeroEmployeeId && !left.some((t) => t.key === "match") ? <p className="mt-0.5 text-sm text-foreground-600">Not in Xero yet</p> : null}
        {count ? <ul className="mt-2 max-w-xl divide-y divide-background-200 text-sm" data-testid="payroll-left">{left.map((t) => <li key={t.key} className="flex items-center justify-between gap-3 py-1.5"><span className="min-w-0 break-words text-foreground-900">{t.label}</span>
          <button type="button" onClick={() => go(t)} aria-label={`${t.part && !t.here ? "Add" : "Open"} ${t.label.toLowerCase()}`} className="shrink-0 cursor-pointer rounded px-1 py-0.5 text-label font-semibold text-primary-700 hover:underline" data-testid={`payroll-add-${t.key}`}>{t.part && !t.here ? "Add" : "Open"}</button></li>)}</ul> : null}</div>}</div>
      {failed ? <Button size="sm" onClick={() => setOpen(true)} data-testid="payroll-open">Open and retry</Button> : paid && (!p.ready.ready || !p.xeroEmployeeId) ? <Button size="sm" onClick={() => setOpen(true)} data-testid="payroll-open">Complete payroll</Button> : null}</div></Card>
    {p?.pending || differs.length ? <Message title={p?.pending ? (p.pending.sending ? "Being updated in Xero." : "Not in Xero yet.") : "Different in Xero."} testId="payroll-card-pending">{p?.pending?.reason}
      {differs.length ? <span className="block" data-testid="payroll-differs">{differs.map((c) => <span key={c.field} className="mt-1 block break-words">{c.label}{brandText(": Skyline")} {c.here}, Xero {c.there}{c.note ? `. ${c.note}` : ""}.</span>)}<span className="mt-1 block text-xs text-foreground-600">Xero read {fmtDateTime(p?.detailsAt)}</span></span> : null}</Message> : null}
    <Card className="p-4"><div ref={list} className="divide-y divide-background-200">
      {row("pay", amount ? `${amount}, ${week} hours a week` : either("", "pay"))}
      {row("bank", h.bank.last3 ? bank ? <span data-testid="payroll-bank-full">{bank.accountName}, BSB {bank.bsb}, account {bank.accountNumber}</span> : `${h.bank.accountName}, account ending ${h.bank.last3}` : either("", "bank"),
        h.bank.last3 ? [full ? { label: "Hide", icon: "ri-eye-off-line", onClick: () => setFull(null), testId: "bank-hide" } : { label: "Reveal", icon: "ri-eye-line", title: "Shown in full and recorded in their history", onClick: () => void reveal(), testId: "bank-reveal" }, ...remove("bank")] : [])}
      {d.contractor ? null : row("tax", h.tax.whm ? "Working holiday visa: payroll sets their tax in Xero" : either(taxText(h.tax), "tax"), remove("tax"))}
      {d.contractor ? null : row("super", either(h.super.text, "super") || (h.super.choice ? "Started, not complete" : ""), remove("super"))}
    </div>
      <Fold label="Show more" testId="payroll-more-details" className="mt-3 border-t border-background-200 pt-3"><div className="max-w-2xl"><InfoRows onAdd={() => setPart("pay")} rows={[
        { label: "Pay schedule", value: pay.payScheduleName }, { label: "Usual work days", value: `${weekdayNames(pay.effectiveUsualWorkDays)}, ${plainHours(pay.dailyHours)} a day` },
        ...(d.contractor ? [] : [{ label: "Regular extras", value: extras.length ? extras.map((e) => `${e.name} ${money(e.amount)}`).join(", ") : "None", testId: "payroll-now-extras" }]), { label: "Award", value: pay.award ?? "", testId: "payroll-now-award" },
        ...(d.contractor ? [] : [{ label: "Tax file number", value: tfn, testId: "payroll-now-tfn", fixed: true }]),
        ...(d.contractor || !d.inXero ? [] : [{ label: "Xero employee", value: p?.xeroName ?? (x.connected ? "Not in Xero yet" : "Xero is not connected"), testId: "payroll-now-xero", fixed: true }])]} /></div></Fold></Card>
    {open ? <PayrollDrawer profileId={profileId} onClose={() => { setOpen(false); void load(); }} onDone={done} /> : null}
    {part === "personal" || part === "contact" || part === "job" ? <PartDrawer profileId={profileId} part={part} person={person} onClose={() => { setPart(""); void load(); }} onDone={done} /> : null}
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
  const failed = !!p.pending && !p.pending.sending, waiting = p.pending?.sending || p.adding, things = thingsLeft(p.ready).map((t) => t.label);
  const [badge, words, button, left = []]: [string, string, string, string[]?] = waiting ? [p.adding ? "Being added to Xero" : "Being updated in Xero", "See the result in two minutes.", ""] : failed ? ["Not in Xero yet", p.pending!.reason, "Retry"] : !p.xeroEmployeeId ? ["Not in Xero yet", p.candidates.length ? "Somebody like them is there already: check the match." : p.missing.length ? "" : "Nothing is missing.", "Open payroll", p.candidates.length || !p.missing.length ? [] : things]
    : !p.ready.ready ? ["Not ready to be paid", "", "Open payroll", things] : ["", "", ""];
  return <>{badge ? <div className="mb-4"><Message title={`${badge}.`} testId="payroll-note" action={button ? <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="payroll-note-open">{button}</Button> : null}>{words}<DetailsLeft word="thing" items={left} /></Message></div> : null}
    {open ? <PayrollDrawer profileId={profileId} onClose={() => { setOpen(false); void load(); }} onDone={onDone} /> : null}</>;
}

// ASM-WINDOW (owner, 2026-12-04: "by default pick his unit start and end date; the admin can extend it with a calendar, so he can change his
// assignment for the student; the assignment is open for the student for the assigned period"). On the student's Qualification › Units:
// each unit's assessments with the period they are open to this student (by default the student's own unit dates, set by the database:
// ASM-QUAL-ASSIGN), and "Change dates…" for an Admin / RTO Manager: a calendar for the opening and due day, a reason, saved with
// asm_qual_override (logged; the student's dates then stop following the unit). The database decides who may change them.
// ASM-EXTEND-ONLY (owner, 2026-12-04: "Admin can't change start date only extend unit date for assessment"): the start stays the unit's
// start (shown, not editable); the admin only moves the end date, never before the unit's end (or the current end when there is no unit end).
// rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
import { brandText, rtoZone } from "@/lib/brandText";
import { useState } from "react";
import type { AssessmentWindowItem } from "./assessmentWindows";
import { Button, Field, Modal, TextArea, TextInput } from "@/pages/admin/components/ui";
import { fromLocalInput, toLocalInput } from "@/lib/assessment/api";
import { qualOverride, qualOverrideClear } from "@/pages/admin/lib/assessments";
import { InheritSign } from "@/components/ui/InheritSign";
import { sign } from "@/components/ui/inheritSigns";

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() }) : "");
const isoDay = (iso: string | null) => (iso ? toLocalInput(iso).slice(0, 10) : "");

/** The Assessment cell: each assessment's open period, and Change dates… for staff who may change it. */
export function AssessmentWindowCell({ items, studentId, studentName, unitStart, unitEnd, canChange, onChanged }: {
  items: AssessmentWindowItem[]; studentId: string; studentName: string; unitStart: string | null; unitEnd: string | null; canChange: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState<AssessmentWindowItem | null>(null);
  if (!items.length) return null;
  const now = Date.now();
  return <div className="mt-1 space-y-1" data-testid="assessment-window">
    {items.map((w) => {
      // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
      const open = w.opensAt && w.dueAt ? now >= new Date(w.opensAt).getTime() && now <= new Date(w.lateUntil ?? w.dueAt).getTime() : false;
      return <div key={w.assessmentId} className="rounded-md border border-background-200 bg-white px-1.5 py-1 text-[11px] leading-tight">
        {items.length > 1 ? <span className="block truncate font-semibold text-foreground-800" title={w.title}>{w.title}</span> : null}
        {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
        {w.opensAt && w.dueAt ? <span className="block whitespace-nowrap text-foreground-700">Start {day(w.opensAt)} · End {day(w.dueAt)}
            <span className={`ml-1 rounded px-1 text-[10px] font-semibold uppercase ${open ? "bg-green-100 text-green-800" : now < new Date(w.opensAt).getTime() ? "bg-background-100 text-foreground-600" : "bg-red-50 text-red-700"}`}>{open ? "Open" : now < new Date(w.opensAt).getTime() ? "Not open yet" : "Closed"}</span></span>
          : <span className="block text-foreground-500">No dates yet</span>}
        {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
        {w.lateUntil && w.dueAt && w.lateUntil !== w.dueAt ? <span className="block text-foreground-500">Late until {day(w.lateUntil)}</span> : null}
        {/* INHERIT-SIGNS (ASM-DUE-DEFAULT-ONLY): the unit's dates until it opens; then kept; an Admin extension is changed here */}
        {w.opensAt && w.dueAt ? <InheritSign className="!ml-0 mt-0.5" sign={w.override ? sign("changed", "Extended", w.overrideReason ? `Changed by an Admin: ${w.overrideReason}` : "Changed by an Admin.")
          : now >= new Date(w.opensAt).getTime() ? sign("kept", "Kept · open", "It has opened, so moving the unit's dates no longer moves it. Extend it here.")
          : sign("inherited", "Unit dates", "Opens on the unit start and is due on the unit end until it opens.")} /> : null}
        {canChange ? <button type="button" className="ml-1 font-semibold text-primary-700 hover:underline" onClick={() => setEditing(w)} data-testid="assessment-window-change">Extend end date…</button> : null}
      </div>;
    })}
    {editing ? <ChangeDatesDialog item={editing} studentId={studentId} studentName={studentName} unitStart={unitStart} unitEnd={unitEnd}
      onClose={() => setEditing(null)} onDone={() => { setEditing(null); onChanged(); }} /> : null}
  </div>;
}

function ChangeDatesDialog({ item, studentId, studentName, unitStart, unitEnd, onClose, onDone }: {
  item: AssessmentWindowItem; studentId: string; studentName: string; unitStart: string | null; unitEnd: string | null; onClose: () => void; onDone: () => void }) {
  // by default the student's unit start and end (ASM-WINDOW); the current period when there is one
  // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
  const from = isoDay(item.opensAt) || (unitStart ?? "");
  const minEnd = unitEnd || isoDay(item.dueAt);
  const [due, setDue] = useState(isoDay(item.dueAt) || (unitEnd ?? ""));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
  const ready = Boolean(from && due && due >= from && (!minEnd || due >= minEnd) && reason.trim().length >= 3);
  // ASM-WINDOW: a changed period can go back to following the unit's dates (asm_qual_override_clear, logged with the reason)
  // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
  const reset = async () => {
    if (reason.trim().length < 3 || busy) return;
    setBusy(true); setError("");
    try { await qualOverrideClear({ assessmentId: item.assessmentId, studentId, reason: reason.trim() }); onDone(); }
    catch (e) { setError(e instanceof Error ? e.message : "The dates were not reset."); setBusy(false); }
  };
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true); setError("");
    try {
      // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
      await qualOverride({ assessmentId: item.assessmentId, studentId, availableFrom: item.opensAt ?? (fromLocalInput(`${from}T00:00`) as string), dueAt: fromLocalInput(`${due}T23:59`) as string, reason: reason.trim() });
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : "The dates were not saved."); setBusy(false); }
  };
  return <Modal open title={`Extend assessment end date: ${studentName}`} onClose={onClose}
    footer={<>{item.override ? <Button variant="outline" disabled={busy || reason.trim().length < 3} onClick={() => void reset()} data-testid="assessment-window-reset"
      title="Write a reason first">Back to the unit dates</Button> : null}<Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button disabled={!ready || busy} onClick={() => void save()} data-testid="assessment-window-save">{busy ? "Saving…" : "Save dates"}</Button></>}>
    <div className="space-y-3 text-sm" data-testid="assessment-window-dialog">
      <p className="font-semibold text-foreground-900">{item.title}</p>
      <p className="text-foreground-700">{unitStart ? <>Unit dates: <b>{day(`${unitStart}T12:00:00+10:00`)} – {day(`${unitEnd}T12:00:00+10:00`)}</b>. </> : null}
      {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
        {brandText("The assessment opens on the unit's start date and closes at the end of its end date (Melbourne time). The start can't be changed; the end can be extended for this student only.")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Start date (opens)" hint="The unit's start; can't be changed."><TextInput type="date" value={from} disabled readOnly data-testid="assessment-window-from" /></Field>
        {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
        <Field label="End date (due, end of day)" hint={minEnd ? `Not before the unit's end, ${day(`${minEnd}T12:00:00+10:00`)}.` : undefined}><TextInput type="date" value={due} min={minEnd || from || undefined} onChange={(e) => setDue(e.target.value)} data-testid="assessment-window-due" /></Field>
      </div>
      {unitEnd && due && due > unitEnd ? <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">Extended past the unit end ({day(`${unitEnd}T12:00:00+10:00`)}).</p> : null}
      {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
      <Field label="Reason" required hint="Recorded in the audit with the old and new dates."><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="assessment-window-reason" /></Field>
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

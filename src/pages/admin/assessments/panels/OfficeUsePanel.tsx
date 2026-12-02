import { useCallback, useEffect, useState } from "react";
import { Badge, Button, EmptyState, Field, Modal, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import SignaturePad from "@/components/signing/SignaturePad";
import { ensureOfficeUseCopy, loadPdfAttempt } from "@/lib/assessment/pdfTemplate/api";
import { attemptDatesCorrect, awaitingLabel, doneLabel, officeUseConfirm, officeUseGet, officeUseQueue, type OfficeUseDetail, type OfficeUseFilters, type OfficeUseRow } from "@/pages/admin/lib/officeUse";

const fail = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const dayText = (d: string | null | undefined) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });

/**
 * ASM-OFFICE-USE (owner 2026-12-01): every final unit result waiting for office use (or done), with filters. Opening one shows its
 * attempts with their attempt and marking dates (editable), initials, signature and the office-use date. Done ones can be corrected later
 * with a reason. The database keeps the date order: marking n >= attempt n, attempt n+1 >= marking n.
 */
export default function OfficeUsePanel({ initialId }: { initialId?: string | null }) {
  // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
  const [filters, setFilters] = useState<OfficeUseFilters>({ status: "awaiting" });
  const [data, setData] = useState<{ awaiting: number; rows: OfficeUseRow[] } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(initialId ?? null);
  const load = useCallback(() => { setError(""); void officeUseQueue(filters).then(setData).catch((e) => setError(fail(e))); }, [filters]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const set = (k: keyof OfficeUseFilters, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  return (
    <div className="space-y-3" data-testid="office-use-panel">
      {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): explains the office-use step; no value of its own. */}
      <p className="text-sm text-foreground-700">A trainer's final result (Competent, or Not Yet Competent on the last attempt) counts only after office use: check the attempt and marking dates, initial, sign and date it. Until then the unit is not finished and nothing is reported to NCVER.</p>
      <div className="grid gap-2 sm:grid-cols-6" data-testid="office-use-filters">
        {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
        <Field label="Status"><Select value={filters.status ?? "awaiting"} onChange={(e) => set("status", e.target.value)} data-testid="office-use-status"><option value="awaiting">Awaiting office use{data ? ` (${data.awaiting})` : ""}</option><option value="done">Done</option><option value="superseded">Replaced by a later result</option></Select></Field>
        <Field label="Student"><TextInput value={filters.q ?? ""} onChange={(e) => set("q", e.target.value)} placeholder="Name or email" data-testid="office-use-q" /></Field>
        <Field label="Unit code or id"><TextInput value={filters.unitId ?? ""} onChange={(e) => set("unitId", e.target.value)} placeholder="unit id" /></Field>
        <Field label="Trainer"><TextInput value={filters.trainer ?? ""} onChange={(e) => set("trainer", e.target.value)} placeholder="Name" /></Field>
        <Field label="From"><TextInput type="date" value={filters.from ?? ""} onChange={(e) => set("from", e.target.value)} /></Field>
        <Field label="To"><TextInput type="date" value={filters.to ?? ""} onChange={(e) => set("to", e.target.value)} /></Field>
      </div>
      {error ? <p role="alert" className="text-sm text-primary-700">{error}</p> : null}
      {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
      {data === null ? <p className="text-sm text-foreground-600">Loading…</p> : data.rows.length === 0 ? <EmptyState title={filters.status === "awaiting" ? "Nothing waits for office use" : "No results"} description="Change the filters to see more." /> : (
        <div className="overflow-x-auto rounded-xl border border-background-200 bg-white"><table className="w-full min-w-[760px] text-left text-sm" data-testid="office-use-table">
          <thead className="bg-background-100 text-xs uppercase text-foreground-600"><tr><th className="p-2">Student</th><th className="p-2">Unit</th><th className="p-2">Result</th><th className="p-2">Trainer</th><th className="p-2">Signed off</th><th className="p-2">Office use</th><th className="p-2" /></tr></thead>
          <tbody>{data.rows.map((r) => (
            <tr key={r.id} className="border-t border-background-100 align-top" data-testid="office-use-row">
              <td className="p-2"><b>{r.student?.name}</b><div className="text-xs text-foreground-500">{r.student?.email}{r.intake ? ` · ${r.intake}` : ""}</div></td>
              <td className="p-2"><b>{r.unit?.code}</b><div className="text-xs text-foreground-500">{r.assessment?.title}</div></td>
              <td className="p-2"><Badge tone={r.outcome === "C" ? "success" : "warn"}>{r.outcome === "C" ? "Competent" : "Not Yet Competent"}</Badge></td>
              <td className="p-2">{r.trainer ?? "—"}</td>
              <td className="p-2 tabular-nums">{dayText(r.signedAt)}</td>
              {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
              <td className="p-2 text-xs">{r.status === "done" ? doneLabel(r) : r.status === "awaiting" ? <span className="font-semibold text-amber-800">{awaitingLabel(r)}</span> : "Replaced"}</td>
              {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
              <td className="p-2 text-right">{r.status !== "superseded" ? <Button size="sm" variant={r.status === "awaiting" ? "primary" : "outline"} onClick={() => setOpen(r.id)} data-testid="office-use-open">{r.status === "awaiting" ? "Office use" : "View / correct"}</Button> : null}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {open ? <OfficeUseDialog id={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} /> : null}
    </div>
  );
}

/** The office-use step for one result, or (when done) its record with corrections. */
export function OfficeUseDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { push } = useToast();
  const [d, setD] = useState<OfficeUseDetail | null>(null);
  const [dates, setDates] = useState<Record<string, { attemptOn: string; markedOn: string }>>({});
  const [initials, setInitials] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [officeDate, setOfficeDate] = useState(today());
  const [inPerson, setInPerson] = useState(false);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  // UNIT-COMPLETION-EXCEPTIONS (owner 2026-12-02): the unit start date and delivery location when the unit has none (no batch, or no dates)
  const [startDate, setStartDate] = useState("");
  const [locationId, setLocationId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void officeUseGet(id).then((x) => {
      // a done office use whose PDF copy was not stored yet gets it now (stored once)
      // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
      if (x.status === "done") void storeOfficeCopy(x).catch(() => undefined);
      setD(x);
      setDates(Object.fromEntries(x.attempts.map((t) => [t.id, { attemptOn: t.attemptOn ?? "", markedOn: t.markedOn ?? "" }])));
      setStartDate(x.activity?.firstAttemptDate ?? "");
      setLocationId(x.activity?.suggestedLocationId ?? "");
    }).catch((e) => setError(fail(e)));
  }, [id]);
  if (!d) return <Modal open title="Office use" onClose={onClose} footer={<Button variant="outline" onClick={onClose}>Close</Button>}><p className="text-sm text-foreground-600">{error || "Loading…"}</p></Modal>;
  // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
  const awaiting = d.status === "awaiting";
  const changed = d.attempts.filter((t) => (dates[t.id]?.attemptOn ?? "") !== (t.attemptOn ?? "") || (dates[t.id]?.markedOn ?? "") !== (t.markedOn ?? ""));
  // the order shown before saving (the database checks it again): marking n >= attempt n, attempt n+1 >= marking n
  const orderError = (() => {
    let prevMark = ""; let prevNo = 0;
    for (const t of d.attempts) {
      const a = dates[t.id]?.attemptOn ?? ""; const m = dates[t.id]?.markedOn ?? "";
      // rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the attempt / marking date order, also checked by the database; no value of its own.
      if (prevMark && a && a < prevMark) return `Attempt ${t.attemptNo} cannot be dated before attempt ${prevNo}'s marking (${dayText(prevMark)}).`;
      if (m && a && m < a) return `Attempt ${t.attemptNo}'s marking cannot be before its attempt date.`;
      if (m) { prevMark = m; prevNo = t.attemptNo; }
    }
    return "";
  })();
  const act = awaiting ? d.activity ?? null : null;
  const fillsRow = !!act && act.missing.length > 0 && !(act.missing.includes("unit_row") && act.axcelerateLinked);
  // the unit start: not after the first attempt date (office use changes no attempt dates)
  const firstOnScreen = d.attempts.map((t) => t.attemptOn ?? "").filter(Boolean).sort()[0] ?? act?.firstAttemptDate ?? "";
  // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the unit start date order shown before saving, also checked by the database; no value of its own.
  const startError = fillsRow && act!.needsStart ? (!startDate ? "Enter the unit start date." : firstOnScreen && startDate > firstOnScreen ? `The unit start date cannot be after the first attempt date (${dayText(firstOnScreen)}).` : "") : "";
  const activityOk = !fillsRow || (!startError && (!act!.needsLocation || !!locationId));
  // ASM-OFFICE-IN-PERSON (owner 2026-12-02): the office-use date runs from the final marking date to today (Melbourne); the server checks it too
  const finalMark = d.attempts.map((t) => t.markedOn ?? "").filter(Boolean).sort().pop() ?? "";
  const dateError = awaiting && officeDate ? (officeDate > today() ? "The office-use date cannot be after today." : finalMark && officeDate < finalMark ? `The office-use date cannot be before the final marking date (${dayText(finalMark)}).` : "") : "";
  const ready = awaiting ? /^[A-Za-z]{1,5}$/.test(initials.trim()) && !!signature && !!officeDate && !dateError && inPerson && activityOk : changed.length > 0 && reason.trim().length >= 3 && !orderError;
  const save = async () => {
    setBusy(true); setError("");
    try {
      if (awaiting) {
        await officeUseConfirm({ officeUseId: d.id, initials: initials.trim(), signature: `data:image/png;base64,${signature}`, officeDate, note: note.trim() || undefined, inPersonConfirmed: true,
          activity: fillsRow ? { startDate: act!.needsStart ? startDate : undefined, locationId: act!.needsLocation ? locationId : undefined } : undefined });
        push(`Office use done for ${d.student?.name} · ${d.unit?.code}.`);
        try { await storeOfficeCopy(d); push("The office-use copy of the final PDF is stored."); } catch (e) { push(`Office use is done, but its PDF copy was not stored: ${fail(e)} Open it again to retry.`); }
      } else {
        for (const t of changed) await attemptDatesCorrect({ attemptId: t.id, attemptOn: dates[t.id].attemptOn, markedOn: dates[t.id].markedOn, reason: reason.trim() });
        push(`Dates corrected for ${d.student?.name} · ${d.unit?.code}.`);
      }
      onDone();
    } catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`${awaiting ? "Office use" : "Office use record"}: ${d.student?.name ?? ""} · ${d.unit?.code ?? ""}`} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-testid="office-use-submit" disabled={!ready || busy} onClick={() => void save()}>{busy ? "Saving…" : awaiting ? "Confirm office use" : "Save corrected dates"}</Button></>}>
      <div className="space-y-3 text-sm" data-testid="office-use-dialog">
        <p className="text-foreground-700">{d.assessment?.title} · {d.outcome === "C" ? "Competent" : "Not Yet Competent"} signed off by {d.trainer ?? "the trainer"} on {dayText(d.signedAt)}.{!awaiting ? ` ${doneLabel(d)}.` : ""}</p>
        <div className="overflow-x-auto rounded-lg border border-background-200"><table className="w-full text-left text-sm" data-testid="office-use-attempts">
          <thead className="bg-background-50 text-xs text-foreground-600"><tr><th className="p-2">Attempt</th><th className="p-2">Result</th><th className="p-2">Attempt date</th><th className="p-2">Marking date</th></tr></thead>
          <tbody>{d.attempts.map((t) => (
            <tr key={t.id} className="border-t border-background-100 align-top">
              <td className="p-2">{t.attemptNo}<div className="text-[11px] text-foreground-500">submitted {dayText(t.submittedAt)}</div></td>
              <td className="p-2">{t.outcome === "S" ? "Satisfactory" : t.outcome === "NYS" ? "Not yet satisfactory" : t.state}{t.markedBy ? <div className="text-[11px] text-foreground-500">by {t.markedBy}</div> : null}</td>
              {/* ASM-OFFICE-IN-PERSON (owner 2026-12-02): office use changes no dates; a done record's dates are corrected with a reason */}
              <td className="p-2">{awaiting ? <span data-testid="office-attempt-on-text">{dayText(t.attemptOn ?? t.submittedAt)}</span> : <TextInput type="date" value={dates[t.id]?.attemptOn ?? ""} max={today()} onChange={(e) => setDates((x) => ({ ...x, [t.id]: { ...x[t.id], attemptOn: e.target.value } }))} data-testid="office-attempt-on" />}</td>
              <td className="p-2">{awaiting ? <span data-testid="office-marked-on-text">{dayText(t.markedOn)}</span> : <TextInput type="date" value={dates[t.id]?.markedOn ?? ""} max={today()} onChange={(e) => setDates((x) => ({ ...x, [t.id]: { ...x[t.id], markedOn: e.target.value } }))} data-testid="office-marked-on" />}
                {t.changes.length ? <ul className="mt-1 space-y-0.5 text-[11px] text-foreground-500">{t.changes.map((c, i) => <li key={i}>{c.field === "attempt_on" ? "Attempt" : "Marking"} {dayText(c.old)} → {dayText(c.new)} · {c.by ?? ""} {c.kind === "correction" ? `(correction: ${c.reason ?? ""})` : "(office use)"}</li>)}</ul> : null}</td>
            </tr>))}</tbody>
        </table></div>
        {orderError ? <p className="text-primary-700" role="alert" data-testid="office-order-error">{orderError}</p> : null}
        {act && (act.kinds.length > 0) ? <div className="rounded-lg border border-amber-200 bg-amber-50 p-3" data-testid="office-use-activity">
          {/* // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): explains the exception recorded at office use; no value of its own. */}
          <p className="font-semibold text-amber-900">This unit finishes as an exception</p>
          <ul className="mt-1 list-disc pl-5 text-xs text-amber-900">
            {/* // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the office-use unit activity screen; no value of its own. */}
            {act.paused ? <li>The enrolment {act.paused === "deferred" ? "is (or was) deferred" : "is (or was) suspended"} {act.enrolmentStatus === act.paused ? "now" : "on the final marking date"}: recorded as &ldquo;finished while {act.paused}&rdquo;.</li> : null}
            {act.missing.includes("unit_row") ? <li>{act.axcelerateLinked ? "The unit has no unit row; this student's unit rows come from the aXcelerate import, so the result waits for it." : "The unit has no batch and no unit row: it is recorded now with the start date and location below."}</li>
              /* // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the office-use unit activity screen; no value of its own. */
              : act.missing.length ? <li>The unit has no {[act.needsStart ? "scheduled dates" : "", act.needsLocation ? "delivery location" : ""].filter(Boolean).join(" and ")}: add {act.needsStart && act.needsLocation ? "them" : "it"} below.</li> : null}
            <li>The end date is the final marking date{act.finalMarkingDate ? ` (${dayText(act.finalMarkingDate)})` : ""}; who confirmed it and when are recorded.</li>
          </ul>
          {fillsRow ? <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {/* // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the office-use unit activity screen; no value of its own. */}
            {act.needsStart ? <Field label="Unit start date" required hint={`Not after the first attempt date${firstOnScreen ? ` (${dayText(firstOnScreen)})` : ""}; not in a term break.`}>
              <TextInput type="date" value={startDate} max={firstOnScreen || undefined} onChange={(e) => setStartDate(e.target.value)} data-testid="office-unit-start" /></Field> : null}
            {/* // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the office-use unit activity screen; no value of its own. */}
            {act.needsLocation ? <Field label="Delivery location" required hint="Suggested: the course's campus.">
              <Select value={locationId} onChange={(e) => setLocationId(e.target.value)} data-testid="office-unit-location"><option value="">Choose…</option>
                {act.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field> : null}
          </div> : null}
          {startError ? <p className="mt-1 text-xs text-primary-700" role="alert">{startError}</p> : null}
        </div> : null}
        {awaiting ? <>
          <div className="grid gap-3 sm:grid-cols-2">
            {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
            <Field label="Your initials" required><TextInput value={initials} maxLength={5} onChange={(e) => setInitials(e.target.value.toUpperCase())} data-testid="office-initials" /></Field>
            {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
            <Field label="Office-use date" required hint={finalMark ? `From the final marking date (${dayText(finalMark)}) to today.` : "Not after today."}><TextInput type="date" value={officeDate} min={finalMark || undefined} max={today()} onChange={(e) => setOfficeDate(e.target.value)} data-testid="office-date" /></Field>
          </div>
          {dateError ? <p className="text-primary-700" role="alert" data-testid="office-date-error">{dateError}</p> : null}
          {/* // rule-policy: technical asm-office-in-person ASM-OFFICE-IN-PERSON (owner 2026-12-02): office use is done in person at the college; the confirmation is required and stored. */}
          <label className="flex items-start gap-2 rounded-lg border border-background-200 bg-background-50 p-3 font-medium text-foreground-900">
            <input type="checkbox" className="mt-0.5" checked={inPerson} onChange={(e) => setInPerson(e.target.checked)} data-testid="office-in-person" />
            <span>I confirm the student was shown their result and advised of their appeal rights in person.</span></label>
          {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
          <Field label="Your signature" required><SignaturePad onChange={setSignature} /></Field>
          <Field label="Note (optional)"><TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
        </> : <Field label="Why are the dates corrected?" required hint="Recorded in the audit with the old and new dates."><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="office-correct-reason" /></Field>}
        {error ? <p className="text-primary-700" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

/** ASM-OFFICE-USE: the office-use copy of the result's final attempt (stamped workbook + Office use page), stored once. */
async function storeOfficeCopy(d: OfficeUseDetail): Promise<void> {
  const final = [...d.attempts].reverse().find((t) => t.state === "final");
  if (!final) return;
  const bundle = await loadPdfAttempt(final.id);
  if (bundle) await ensureOfficeUseCopy(bundle);
}

import { rtoZone } from "@/lib/brandText";
import { isoDateIn } from "@/lib/hrTime";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Badge, Button, EmptyState, Field, Modal, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { ensureOfficeUseCopy, loadPdfAttempt, reissueOfficeUseCopy } from "@/lib/assessment/pdfTemplate/api";
import { attemptDatesCorrect, awaitingLabel, doneLabel, officeUseConfirm, officeUseGet, officeUseQueue, type OfficeUseDetail, type OfficeUseFilters, type OfficeUseRow } from "@/pages/admin/lib/officeUse";
import SignatureInput from "@/components/signing/SignatureInput";

const fail = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const dayText = (d: string | null | undefined) => (d ? new Date(`${/[T ]\d{2}:/.test(d) ? isoDateIn(d) : d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—"); // MELBOURNE-DATES
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });

/**
 * ASM-OFFICE-USE (owner 2026-12-01): every final unit result waiting for office use (or done), with filters. Opening one shows its
 * attempts with their attempt and marking dates (editable at office use and later, ASM-ATTEMPT-DATE-RULES 2026-12-03: each changed attempt
 * with its reason, logged old -> new, a new official copy stored), initials, signature and the office-use date. The database keeps the
 * date order: marking n >= attempt n (not after today), attempt n+1 >= marking n, office-use date >= the final marking date.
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
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6" data-testid="office-use-filters">
        {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
        <div className="max-sm:col-span-2"><Field label="Status"><Select value={filters.status ?? "awaiting"} onChange={(e) => set("status", e.target.value)} data-testid="office-use-status"><option value="awaiting">Awaiting office use{data ? ` (${data.awaiting})` : ""}</option><option value="done">Done</option><option value="superseded">Replaced by a later result</option></Select></Field></div>
        <div className="max-sm:col-span-2"><Field label="Student"><TextInput value={filters.q ?? ""} onChange={(e) => set("q", e.target.value)} placeholder="Name or email" data-testid="office-use-q" /></Field></div>
        <Field label="Unit code or id"><TextInput value={filters.unitId ?? ""} onChange={(e) => set("unitId", e.target.value)} placeholder="unit id" /></Field>
        <Field label="Trainer"><TextInput value={filters.trainer ?? ""} onChange={(e) => set("trainer", e.target.value)} placeholder="Name" /></Field>
        <Field label="From"><TextInput type="date" value={filters.from ?? ""} onChange={(e) => set("from", e.target.value)} /></Field>
        <Field label="To"><TextInput type="date" value={filters.to ?? ""} onChange={(e) => set("to", e.target.value)} /></Field>
      </div>
      {error ? <p role="alert" className="text-sm text-primary-700">{error}</p> : null}
      {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
      {data === null ? (error ? null : <LoadingState variant="table" columns={5} label="Loading office use" />) : data.rows.length === 0 ? <EmptyState title={filters.status === "awaiting" ? "Nothing waits for office use" : "No results"} description="Change the filters to see more." /> : (
        // PHONE-APP (2026-12-19): on a phone each row is a card (no sideways scroll); the same table on a wider screen
        <div className="overflow-x-auto rounded-xl border border-background-200 bg-white"><table className="w-full text-left text-sm max-sm:block sm:min-w-[760px]" data-testid="office-use-table">
          <thead className="bg-background-100 text-xs uppercase text-foreground-600 max-sm:hidden"><tr><th className="p-2">Student</th><th className="p-2">Unit</th><th className="p-2">Result</th><th className="p-2">Trainer</th><th className="p-2">Signed off</th><th className="p-2">Office use</th><th className="p-2" /></tr></thead>
          <tbody className="max-sm:block">{data.rows.map((r) => (
            <tr key={r.id} className="border-t border-background-100 align-top max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1.5 max-sm:p-3 max-sm:first:border-t-0" data-testid="office-use-row">
              <td className="p-2 max-sm:basis-full max-sm:p-0"><b>{r.student?.name}</b><div className="text-xs text-foreground-500">{r.student?.email}{r.intake ? ` · ${r.intake}` : ""}</div></td>
              <td className="p-2 max-sm:basis-full max-sm:p-0"><b>{r.unit?.code}</b><div className="text-xs text-foreground-500">{r.assessment?.title}</div></td>
              <td className="p-2 max-sm:p-0"><Badge tone={r.outcome === "C" ? "success" : "warn"}>{r.outcome === "C" ? "Competent" : "Not Yet Competent"}</Badge></td>
              <td className="p-2 max-sm:p-0 max-sm:text-xs"><span className="text-foreground-500 sm:hidden">Trainer </span>{r.trainer ?? "—"}</td>
              <td className="p-2 tabular-nums max-sm:p-0 max-sm:text-xs"><span className="text-foreground-500 sm:hidden">Signed off </span>{dayText(r.signedAt)}</td>
              {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
              <td className="p-2 text-xs max-sm:basis-full max-sm:p-0">{r.status === "done" ? doneLabel(r) : r.status === "awaiting" ? <span className="font-semibold text-amber-800">{awaitingLabel(r)}</span> : "Replaced"}</td>
              {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
              <td className="p-2 text-right max-sm:basis-full max-sm:p-0 max-sm:text-left">{r.status !== "superseded" ? <Button size="sm" variant={r.status === "awaiting" ? "primary" : "outline"} onClick={() => setOpen(r.id)} data-testid="office-use-open">{r.status === "awaiting" ? "Office use" : "View / correct"}</Button> : null}</td>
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
  // ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): every attempt's dates are editable at office use and later; each changed attempt has its reason
  const [dates, setDates] = useState<Record<string, { attemptOn: string; markedOn: string; reason: string }>>({});
  const [initials, setInitials] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [officeDate, setOfficeDate] = useState(today());
  const [inPerson, setInPerson] = useState(false);
  const [note, setNote] = useState("");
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
      setDates(Object.fromEntries(x.attempts.map((t) => [t.id, { attemptOn: t.attemptOn ?? "", markedOn: t.markedOn ?? "", reason: "" }])));
      setStartDate(x.activity?.firstAttemptDate ?? "");
      setLocationId(x.activity?.suggestedLocationId ?? "");
    }).catch((e) => setError(fail(e)));
  }, [id]);
  if (!d) return <Modal open title="Office use" onClose={onClose} footer={<Button variant="outline" onClick={onClose}>Close</Button>}>{error ? <p role="alert" className="text-sm text-primary-700">{error}</p> : <LoadingState variant="spinner" label="Loading office use" />}</Modal>;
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
      if (m && m > today()) return `Attempt ${t.attemptNo}'s marking date cannot be after today.`;
      if (m) { prevMark = m; prevNo = t.attemptNo; }
    }
    return "";
  })();
  // rule-policy: technical asm-attempt-date-rules ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): every date edit needs a reason, also checked by the database; no value of its own.
  const reasonMissing = changed.filter((t) => (dates[t.id]?.reason ?? "").trim().length < 3);
  const set = (id: string, k: "attemptOn" | "markedOn" | "reason", v: string) => setDates((x) => ({ ...x, [id]: { ...x[id], [k]: v } }));
  const act = awaiting ? d.activity ?? null : null;
  const fillsRow = !!act && act.missing.length > 0 && !(act.missing.includes("unit_row") && act.axcelerateLinked);
  // the unit start: not after the first attempt date (as edited on screen)
  const firstOnScreen = d.attempts.map((t) => dates[t.id]?.attemptOn || t.attemptOn || "").filter(Boolean).sort()[0] ?? act?.firstAttemptDate ?? "";
  // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the unit start date order shown before saving, also checked by the database; no value of its own.
  const startError = fillsRow && act!.needsStart ? (!startDate ? "Enter the unit start date." : firstOnScreen && startDate > firstOnScreen ? `The unit start date cannot be after the first attempt date (${dayText(firstOnScreen)}).` : "") : "";
  const activityOk = !fillsRow || (!startError && (!act!.needsLocation || !!locationId));
  // ASM-OFFICE-IN-PERSON (owner 2026-12-02): the office-use date runs from the final marking date to today (Melbourne); the server checks it too
  const finalMark = d.attempts.map((t) => dates[t.id]?.markedOn || t.markedOn || "").filter(Boolean).sort().pop() ?? "";
  const dateError = awaiting && officeDate ? (officeDate > today() ? "The office-use date cannot be after today." : finalMark && officeDate < finalMark ? `The office-use date cannot be before the final marking date (${dayText(finalMark)}).` : "") : "";
  const datesOk = !orderError && reasonMissing.length === 0;
  const ready = awaiting ? /^[A-Za-z]{1,5}$/.test(initials.trim()) && !!signature && !!officeDate && !dateError && inPerson && activityOk && datesOk : changed.length > 0 && datesOk;
  const edits = changed.map((t) => ({ attemptId: t.id, attemptOn: dates[t.id].attemptOn, markedOn: dates[t.id].markedOn, reason: dates[t.id].reason.trim() }));
  const save = async () => {
    setBusy(true); setError("");
    try {
      if (awaiting) {
        await officeUseConfirm({ officeUseId: d.id, initials: initials.trim(), signature: `data:image/png;base64,${signature}`, officeDate, note: note.trim() || undefined, inPersonConfirmed: true, dates: edits.length ? edits : undefined,
          activity: fillsRow ? { startDate: act!.needsStart ? startDate : undefined, locationId: act!.needsLocation ? locationId : undefined } : undefined });
        push(`Office use done for ${d.student?.name} · ${d.unit?.code}.`);
        try { await storeOfficeCopy(d); push("The office-use copy of the final PDF is stored."); } catch (e) { push(`Office use is done, but its PDF copy was not stored: ${fail(e)} Open it again to retry.`); }
      } else {
        for (const e of edits) await attemptDatesCorrect(e);
        push(`Dates corrected for ${d.student?.name} · ${d.unit?.code}.`);
        // ASM-ATTEMPT-DATE-RULES: a correction produces a new stored official copy (the earlier copies stay)
        try { await storeOfficeCopy(d, `Dates corrected: ${edits.map((e) => e.reason).join("; ")}`); push("A new official copy with the corrected dates is stored."); }
        catch (e) { push(`The dates are corrected, but the new official copy was not stored: ${fail(e)} Open it again to retry.`); }
      }
      onDone();
    } catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`${awaiting ? "Office use" : "Office use record"}: ${d.student?.name ?? ""} · ${d.unit?.code ?? ""}`} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-testid="office-use-submit" disabled={!ready || busy} onClick={() => void save()}>{busy ? "Saving…" : awaiting ? "Confirm office use" : "Save corrected dates"}</Button></>}>
      <div className="space-y-3 text-sm" data-testid="office-use-dialog">
        <p className="text-foreground-700">{d.assessment?.title} · {d.outcome === "C" ? "Competent" : "Not Yet Competent"} signed off by {d.trainer ?? "the trainer"} on {dayText(d.signedAt)}.{!awaiting ? ` ${doneLabel(d)}.` : ""}</p>
        <div className="overflow-x-auto rounded-lg border border-background-200"><table className="w-full text-left text-sm max-sm:block" data-testid="office-use-attempts">
          <thead className="bg-background-50 text-xs text-foreground-600 max-sm:hidden"><tr><th className="p-2">Attempt</th><th className="p-2">Result</th><th className="p-2">Attempt date</th><th className="p-2">Marking date</th></tr></thead>
          <tbody className="max-sm:block">{d.attempts.map((t) => (
            <tr key={t.id} className="border-t border-background-100 align-top max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-2 max-sm:p-1 max-sm:first:border-t-0">
              <td className="p-2"><span className="sm:hidden">Attempt </span>{t.attemptNo}<div className="text-[11px] text-foreground-500">submitted {dayText(t.submittedAt)}</div></td>
              <td className="p-2">{t.outcome === "S" ? "Satisfactory" : t.outcome === "NYS" ? "Not yet satisfactory" : t.state}{t.markedBy ? <div className="text-[11px] text-foreground-500">by {t.markedBy}</div> : null}</td>
              {/* ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): the attempt and marking dates are editable at office use and later, each change with its reason */}
              <td className="p-2 max-sm:col-span-2 max-sm:pt-0"><span className="mb-1 block text-xs font-medium text-foreground-600 sm:hidden">Attempt date</span><TextInput type="date" value={dates[t.id]?.attemptOn ?? ""} onChange={(e) => set(t.id, "attemptOn", e.target.value)} data-testid="office-attempt-on" /></td>
              <td className="p-2 max-sm:col-span-2 max-sm:pt-0"><span className="mb-1 block text-xs font-medium text-foreground-600 sm:hidden">Marking date</span><TextInput type="date" value={dates[t.id]?.markedOn ?? ""} max={today()} onChange={(e) => set(t.id, "markedOn", e.target.value)} data-testid="office-marked-on" />
                {changed.some((c) => c.id === t.id) ? <TextInput className="mt-1" value={dates[t.id]?.reason ?? ""} placeholder={`Why attempt ${t.attemptNo}'s dates change`} onChange={(e) => set(t.id, "reason", e.target.value)} data-testid="office-date-reason" /> : null}
                {t.changes.length ? <ul className="mt-1 space-y-0.5 text-[11px] text-foreground-500">{t.changes.map((c, i) => <li key={i}>{c.field === "attempt_on" ? "Attempt" : "Marking"} {dayText(c.old)} → {dayText(c.new)} · {c.by ?? ""} {c.kind === "correction" ? `(correction: ${c.reason ?? ""})` : `(office use${c.reason ? `: ${c.reason}` : ""})`}</li>)}</ul> : null}</td>
            </tr>))}</tbody>
        </table></div>
        <p className="text-xs text-foreground-600">Attempt n+1 is on or after attempt n's marking date; a marking date is on or after its attempt date and not after today; the office-use date is on or after the final marking date. Each changed attempt needs a reason; the change is logged old → new and a new official copy is stored.</p>
        {orderError ? <p className="text-primary-700" role="alert" data-testid="office-order-error">{orderError}</p> : reasonMissing.length ? <p className="text-amber-800" data-testid="office-reason-missing">Say why attempt {reasonMissing.map((t) => t.attemptNo).join(", ")}'s dates change.</p> : null}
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
            {act.needsLocation ? <Field label="Delivery location" required hint={act.locations.length ? "Suggested: the course's campus." : "There is no delivery location yet. Add one in Learning Management System › Resources › Rooms, then open this again."}>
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
          <div><p className="mb-1.5 text-label font-medium text-foreground-800">Your signature<span className="ml-0.5 text-primary-600">*</span></p><SignatureInput testId="office-signature" onChange={(v) => setSignature(v?.png ?? null)} /></div>
          <Field label="Note (optional)"><TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
        </> : null}
        {error ? <p className="text-primary-700" role="alert" ref={(el) => el?.scrollIntoView({ block: "nearest" })}>{error}</p> : null}
      </div>
    </Modal>
  );
}

/**
 * ASM-OFFICE-USE: the office-use copy of the result's final attempt (stamped workbook), stored once. ASM-ATTEMPT-DATE-RULES (owner
 * 2026-12-03): after a date correction (the server says copyDue) the next revision is stored with the reason; earlier copies stay.
 */
async function storeOfficeCopy(d: OfficeUseDetail, reason?: string): Promise<void> {
  const final = [...d.attempts].reverse().find((t) => t.state === "final");
  if (!final) return;
  const bundle = await loadPdfAttempt(final.id);
  if (!bundle) return;
  if (await ensureOfficeUseCopy(bundle)) return;
  if (bundle.officeUse?.copyDue) await reissueOfficeUseCopy(bundle, reason ?? `Dates corrected: ${bundle.officeUse.copyDue.reason ?? ""}`.trim());
}

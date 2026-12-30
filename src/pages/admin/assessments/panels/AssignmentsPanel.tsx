import { brandText } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import AttemptPdfButton from "./AttemptPdfButton";
import { Badge, Button, Field, Modal, TextArea, TextInput } from "@/pages/admin/components/ui";
import { Empty } from "@/pages/admin/components/rto/overlay";
import { useToast } from "@/pages/admin/components/toastContext";
import { fmtDateTime, fromLocalInput, STATE_LABEL, toLocalInput } from "@/lib/assessment/api";
import { extensionLabel, extensionOf } from "@/lib/assessment/extension";
import { asmAdmin, ATTEMPT_REASON_PRESETS, notCountedLine, qualExclude, qualList, qualOverride, qualOverrideClear, type AssignmentRow, type AssignmentStudent, type AttemptChip, type QualRow, type ResetPreview } from "@/pages/admin/lib/assessments";
import { InheritSign } from "@/components/ui/InheritSign";
import { sign } from "@/components/ui/inheritSigns";

const fail = (e: unknown) => (e instanceof Error ? e.message : "Not done.");
const day = (v: string | null | undefined) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };
const loadLabel = (l: string | null) => (l === "coe" ? "CoE" : l === "voe" ? "VoE" : "");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "07–13 Dec", "28 Nov – 04 Dec", "28 Dec 2026 – 03 Jan 2027": the unit dates under an override, short. */
const shortRange = (from: string | null | undefined, to: string | null | undefined) => {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(from ?? ""), b = /^(\d{4})-(\d{2})-(\d{2})/.exec(to ?? "");
  if (!a || !b) return a ? `${a[3]} ${MONTHS[Number(a[2]) - 1]}` : "";
  if (a[1] !== b[1]) return `${a[3]} ${MONTHS[Number(a[2]) - 1]} ${a[1]} – ${b[3]} ${MONTHS[Number(b[2]) - 1]} ${b[1]}`;
  if (a[2] !== b[2]) return `${a[3]} ${MONTHS[Number(a[2]) - 1]} – ${b[3]} ${MONTHS[Number(b[2]) - 1]}`;
  return `${a[3]}–${b[3]} ${MONTHS[Number(b[2]) - 1]}`;
};
// rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): where a student's dates come from, as the Dates column says it; no configurable value.
const SOURCE_LABEL: Record<QualRow["source"], string> = { placement: "Batch week (placement)", unit: "Unit dates", master: "Dates from master calendar", none: "No unit dates yet" };

/**
 * ASM-QUAL-ASSIGN (owner, client decision 2026-12-02): assessments are not assigned through batches. Every student whose Qualification
 * includes the unit gets the published assessment: opens on their unit start date, due on their unit end date (their own unit dates,
 * else the unit's dates on their master calendar), late until = due + the grace days in Settings. Dates follow the unit unless an
 * admin overrides them for the student (reason required, logged). A student already Competent in the unit in another Qualification of
 * the course is listed as "Already competent" and gets no new assessment. Assessor: the trainer of the student's class for the unit,
 * else the named assessors (Settings).
 */
export default function AssignmentsPanel({ assessmentId, canAssign, onOpenAttempt }: {
  assessmentId: string; courseId?: string; assignments?: AssignmentRow[]; canAssign: boolean; onChanged?: () => void; onOpenAttempt: (attemptId: string) => void;
}) {
  const { push } = useToast();
  const [rows, setRows] = useState<QualRow[] | null>(null);
  const [error, setError] = useState("");
  const [override, setOverride] = useState<QualRow | null>(null);
  const [exclude, setExclude] = useState<QualRow | null>(null);
  const [clearing, setClearing] = useState<QualRow | null>(null);
  const [resetting, setResetting] = useState<QualRow | null>(null);
  const load = useCallback(async () => { try { setRows(await qualList(assessmentId)); setError(""); } catch (e) { setError(fail(e)); } }, [assessmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const include = async (r: QualRow) => { try { await qualExclude({ assessmentId, studentId: r.studentId, excluded: false }); push(`${r.name} is included again.`); await load(); } catch (e) { setError(fail(e)); } };
  return (
    <div className="space-y-3">
      <section className="overflow-hidden rounded-xl border border-background-200 bg-white">
        <div className="border-b border-background-200 bg-background-50 px-4 py-2.5">
          <p className="text-sm font-semibold text-foreground-900">Assignments <span className="font-normal text-foreground-500">· every student whose Qualification includes this unit, on their own unit dates</span></p>
          {!canAssign ? <p className="mt-0.5 text-xs text-foreground-600">Publish the assessment: students get it automatically from their Qualification.</p> : null}
        </div>
        {error ? <p className="px-4 py-2 text-sm text-primary-700" role="alert">{error}</p> : null}
        {rows === null ? (error ? null : <LoadingState variant="table" columns={5} label="Loading assignments" className="p-4" />) : rows.length === 0
          ? <div className="p-4"><Empty icon="ri-group-line" title="No students yet" text="Students appear here when their Qualification includes this unit." /></div>
          : <div className="overflow-x-auto"><table className="w-full text-left text-sm" data-testid="qual-assignments">
            <thead className="bg-background-50 text-xs text-foreground-600"><tr>
              {/* // rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value. */}
              <th className="px-3 py-2">Student</th><th className="px-3 py-2">Opens</th><th className="px-3 py-2">Due</th><th className="px-3 py-2">Late until</th><th className="px-3 py-2">Dates</th><th className="px-3 py-2">Assessor</th><th className="px-3 py-2">Status</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map((r) => <QualRowView key={r.studentId} r={r} published={canAssign} onOpenAttempt={onOpenAttempt} onOverride={() => setOverride(r)} onClearOverride={() => setClearing(r)} onExclude={() => setExclude(r)} onInclude={() => void include(r)} onReset={() => setResetting(r)} />)}</tbody>
          </table></div>}
      </section>
      {override ? <OverrideDialog assessmentId={assessmentId} row={override} onClose={() => setOverride(null)} onDone={async () => { setOverride(null); push(`New dates saved for ${override.name}.`); await load(); }} /> : null}
      {clearing ? <ClearOverrideDialog assessmentId={assessmentId} row={clearing} onClose={() => setClearing(null)} onDone={async () => { setClearing(null); push(`${clearing.name} is back on the unit dates.`); await load(); }} /> : null}
      {exclude ? <ExcludeDialog assessmentId={assessmentId} row={exclude} onClose={() => setExclude(null)} onDone={async () => { setExclude(null); push(`${exclude.name} is excluded.`); await load(); }} /> : null}
      {resetting && resetting.assignmentId && resetting.detail ? <ResetDialog assignmentId={resetting.assignmentId} student={resetting.detail} onClose={() => setResetting(null)}
        onDone={async (hard) => { setResetting(null); push(hard ? "Attempts reset (test student: earlier attempts deleted)." : "Attempts reset."); await load(); }} /> : null}
    </div>
  );
}

function QualRowView({ r, published, onOpenAttempt, onOverride, onClearOverride, onExclude, onInclude, onReset }: { r: QualRow; published: boolean; onOpenAttempt: (id: string) => void; onOverride: () => void; onClearOverride: () => void; onExclude: () => void; onInclude: () => void; onReset: () => void }) {
  const d = r.detail;
  // rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  const status = r.excluded ? <Badge tone="muted">Excluded{r.excludedReason ? `: ${r.excludedReason}` : ""}</Badge>
    : r.competentElsewhere ? <span data-testid="qual-already-competent"><Badge tone="success">Already competent</Badge>
        <span className="mt-0.5 block text-xs text-foreground-600">In {r.competentElsewhere.intake ?? "another Qualification"}{r.competentElsewhere.endDate ? ` · ${day(r.competentElsewhere.endDate)}` : ""}
          {r.competentElsewhere.attemptId ? <> · <button type="button" className="font-semibold text-primary-700 underline" onClick={() => onOpenAttempt(r.competentElsewhere!.attemptId!)} data-testid="qual-competent-result">the result</button></> : null}
          . No new assessment.</span>
        {d && d.attempts.length ? <AttemptChips student={d} onOpenAttempt={onOpenAttempt} /> : null}</span>
    : !r.assignmentId ? (published ? <Badge tone="warn">Waiting for unit dates</Badge> : <Badge tone="muted">Not published yet</Badge>)
    : d ? <AttemptChips student={d} onOpenAttempt={onOpenAttempt} /> : <span className="text-xs text-foreground-500">Not started</span>;
  // ASM-DATES-PLACEMENT (owner 2026-12-04): "Overridden: <reason> (unit dates 07–13 Dec)"; without an override, where the dates come from
  const source = r.override ? `Overridden${r.overrideReason ? `: ${r.overrideReason}` : ""}${r.unitStart ? ` (unit dates ${shortRange(r.unitStart, r.unitEnd)})` : ""}` : SOURCE_LABEL[r.source] ?? SOURCE_LABEL.none;
  // ASM-EXTENSION-SHOW (owner 2026-12-03): an override that moves the due date past the unit's end reads as an extension, the reason on hover
  // rule-policy: technical asm-extension-show ASM-EXTENSION-SHOW (owner 2026-12-03): an extension is read from the dates the database keeps; no configurable value.
  // INHERIT-SIGNS (owner 2026-12-17): the dates' source as the shared sign (inherited until it opens, kept once open, changed by an override)
  const SHORT: Record<string, string> = { placement: "Batch week", unit: "Unit dates", master: "Master calendar" };
  const inherit = r.override ? sign("changed", "Overridden", r.overrideReason ?? null)
    : r.opensAt && new Date(r.opensAt).getTime() <= Date.now() ? sign("kept", "Kept · open", "It has opened, so moving the unit's dates no longer moves it.")
    : SHORT[r.source] ? sign("inherited", SHORT[r.source], SOURCE_LABEL[r.source]) : null;
  const extension = extensionOf({ unitId: "", title: "", dueAt: r.dueAt, assignmentDueAt: null, fromQualification: true, override: r.override, reason: r.overrideReason }, r.unitEnd);
  return (
    <tr className="border-t border-background-100 align-top" data-testid="qual-row" data-student={r.studentId}>
      <td className="px-3 py-2"><span className="font-semibold text-foreground-900">{r.name}</span>
        <span className="block text-xs text-foreground-600">{[r.intake, loadLabel(r.studyLoad)].filter(Boolean).join(" · ")}</span></td>
      <td className="px-3 py-2 whitespace-nowrap">{r.opensAt ? fmtDateTime(r.opensAt) : r.unitStart ? day(r.unitStart) : "-"}</td>
      {/* // rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value. */}
      <td className="px-3 py-2 whitespace-nowrap">{r.dueAt ? fmtDateTime(r.dueAt) : r.unitEnd ? day(r.unitEnd) : "-"}</td>
      <td className="px-3 py-2 whitespace-nowrap">{r.lateUntil ? fmtDateTime(r.lateUntil) : "-"}</td>
      <td className="px-3 py-2 text-xs text-foreground-700" data-testid="qual-source">{extension ? <span className="block cursor-help font-semibold text-amber-900" title={extensionLabel(extension).hover} data-testid="qual-extended">{extensionLabel(extension).text}<span className="sr-only"> ({extensionLabel(extension).hover})</span></span> : null}{source}<InheritSign sign={inherit} />{r.override && r.unitStart ? <span className="block text-foreground-500">{SOURCE_LABEL[r.source] ?? ""}</span> : null}</td>
      <td className="px-3 py-2 text-xs text-foreground-700">{r.assessors.length ? r.assessors.join(", ") : r.namedAssessors.length ? <>{r.namedAssessors.join(", ")} <span className="text-foreground-500">(named)</span></> : <span className="text-amber-800">No class trainer or named assessor</span>}</td>
      {/* // rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value. */}
      <td className="px-3 py-2">{status}</td>
      <td className="px-3 py-2"><div className="flex flex-wrap justify-end gap-1.5">
        {!r.excluded && r.inQualification ? <Button size="sm" variant="outline" onClick={onOverride} data-testid="qual-override">Override dates</Button> : null}
        {r.override && r.assignmentId ? <Button size="sm" variant="ghost" icon="ri-eraser-line" onClick={onClearOverride} disabled={!r.unitStart} title={r.unitStart ? `Back to the unit dates ${shortRange(r.unitStart, r.unitEnd)}` : "No unit dates to go back to yet"} data-testid="qual-override-clear">Clear override</Button> : null}
        {r.excluded ? <Button size="sm" variant="ghost" onClick={onInclude} data-testid="qual-include">Include</Button> : <Button size="sm" variant="ghost" onClick={onExclude} data-testid="qual-exclude">Exclude</Button>}
        {d && d.attempts.length ? <Button size="sm" variant="ghost" icon="ri-restart-line" onClick={onReset} data-testid="student-reset">Reset attempts</Button> : null}
      </div></td>
    </tr>
  );
}

/** Override dates for one student (reason required, logged): their dates stop following the unit until changed again. */
function OverrideDialog({ assessmentId, row, onClose, onDone }: { assessmentId: string; row: QualRow; onClose: () => void; onDone: () => Promise<void> }) {
  const [from, setFrom] = useState(toLocalInput(row.opensAt ?? (row.unitStart ? `${row.unitStart}T00:00:00+11:00` : null)));
  // rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value.
  const [due, setDue] = useState(toLocalInput(row.dueAt ?? (row.unitEnd ? `${row.unitEnd}T23:59:00+11:00` : null)));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = !!from && !!due && reason.trim().length >= 3 && fromLocalInput(due) >= fromLocalInput(from);
  const save = async () => {
    setBusy(true); setError("");
    try { await qualOverride({ assessmentId, studentId: row.studentId, availableFrom: fromLocalInput(from), dueAt: fromLocalInput(due), reason: reason.trim() }); await onDone(); }
    catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Override dates: ${row.name}`} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-testid="qual-override-save" disabled={!ready || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save dates"}</Button></>}>
      <div className="space-y-3 text-sm" data-testid="qual-override-dialog">
        <p className="text-foreground-700">{row.unitStart ? <>Unit dates: <strong>{day(row.unitStart)} to {day(row.unitEnd)}</strong> ({SOURCE_LABEL[row.source] ?? ""}). </> : "This student has no unit dates yet. "}
          New dates apply to this student only and stop following the unit until changed again.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={brandText("Opens (Melbourne time)")}><TextInput type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="qual-override-from" /></Field>
          <Field label={brandText("Due (Melbourne time)")}><TextInput type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} data-testid="qual-override-due" /></Field>
        </div>
        {/* // rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value. */}
        <Field label="Reason" required hint="Recorded in the audit with the old and new dates."><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="qual-override-reason" /></Field>
        {error ? <p className="text-primary-700" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

/** Clear override (ASM-DATES-PLACEMENT, owner 2026-12-04): the student goes back to the dates their student drawer shows (batch week,
 *  unit row or master calendar). Reason required; logged with the old and new dates; at most one "dates changed" notice. */
function ClearOverrideDialog({ assessmentId, row, onClose, onDone }: { assessmentId: string; row: QualRow; onClose: () => void; onDone: () => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try { await qualOverrideClear({ assessmentId, studentId: row.studentId, reason: reason.trim() }); await onDone(); }
    catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Clear override: ${row.name}`} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-testid="qual-override-clear-save" disabled={reason.trim().length < 3 || busy} onClick={() => void save()}>{busy ? "Saving…" : "Clear override"}</Button></>}>
      <div className="space-y-3 text-sm" data-testid="qual-override-clear-dialog">
        {/* // rule-policy: technical asm-dates-placement 2026-12-04 owner (ASM-DATES-PLACEMENT): clear override and where the dates come from; fixed, no configurable value. */}
        <p className="text-foreground-700">Now: <strong>{row.opensAt ? fmtDateTime(row.opensAt) : "-"} to {row.dueAt ? fmtDateTime(row.dueAt) : "-"}</strong>{row.overrideReason ? <> (overridden: {row.overrideReason})</> : null}.</p>
        <p className="text-foreground-700">Back to: <strong>{day(row.unitStart)} to {day(row.unitEnd)}</strong> ({SOURCE_LABEL[row.source] ?? ""}). From then on the dates follow the unit again.</p>
        {/* // rule-policy: technical asm-dates-placement ASM-DATES-PLACEMENT (owner 2026-12-04): clearing an override needs a reason and is logged; no configurable value. */}
        <Field label="Reason" required hint="Recorded in the audit with the old and new dates."><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="qual-override-clear-reason" /></Field>
        {error ? <p className="text-primary-700" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

function ExcludeDialog({ assessmentId, row, onClose, onDone }: { assessmentId: string; row: QualRow; onClose: () => void; onDone: () => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try { await qualExclude({ assessmentId, studentId: row.studentId, excluded: true, reason: reason.trim() }); await onDone(); }
    catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Exclude: ${row.name}`} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-testid="qual-exclude-save" disabled={reason.trim().length < 3 || busy} onClick={() => void save()}>{busy ? "Saving…" : "Exclude"}</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-foreground-700">The student no longer gets this assessment; an open draft is voided. Attempts already made stay on record. Include them again at any time.</p>
        {/* // rule-policy: technical asm-qual-assign ASM-QUAL-ASSIGN (owner 2026-12-02): assessments assigned per student from the Qualification; fixed, no configurable value. */}
        <Field label="Reason" required><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="qual-exclude-reason" /></Field>
        {error ? <p className="text-primary-700" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

function AttemptChips({ student: s, onOpenAttempt }: { student: AssignmentStudent; onOpenAttempt: (id: string) => void }) {
  if (s.attempts.length === 0) return <div className="mt-1 text-xs text-foreground-500">Not started</div>;
  const rounds = new Map<number, AttemptChip[]>();
  for (const t of s.attempts) rounds.set(t.round ?? 1, [...(rounds.get(t.round ?? 1) ?? []), t]);
  const resets = s.resets ?? [];
  return (
    <div className="mt-1 space-y-1" data-testid="attempt-rounds">{[...rounds.entries()].map(([round, list]) => {
      const reset = round > 1 ? resets[round - 2] : undefined;
      return (
        <div key={round} className="flex flex-wrap items-center gap-1.5" data-testid="attempt-round" data-round={round}>
          {reset ? <span className="text-2xs font-semibold uppercase text-foreground-500" title={reset.reason ?? ""}>Reset {fmtDateTime(reset.at)}{reset.by ? ` by ${reset.by}` : ""} · {reset.mode === "keep" ? "kept" : "removed"} ·</span> : null}
          {list.map((t) => <button key={t.id} type="button" data-testid="attempt-chip" data-removed={t.removed ? "true" : "false"}
            className={`rounded border px-2 py-0.5 text-xs hover:bg-background-100 ${t.removed ? "border-dashed border-background-300 text-foreground-500 line-through" : "border-background-300 text-foreground-800"}`}
            title={[t.removed ? "Removed by a reset: hidden from the student and the trainer (kept on record)" : null, notCountedLine(t)].filter(Boolean).join(" · ") || undefined}
            onClick={() => onOpenAttempt(t.id)}>Attempt {t.attemptNo}: {STATE_LABEL[t.state] ?? t.state}{t.outcome ? ` · ${t.outcome}` : ""}{t.counted === false ? " · not counted" : ""}</button>)}
          {/* OFFICIAL-PDF-DOWNLOAD (owner 2026-12-02): next to the chips, the official PDF of a Final attempt, the attempt PDF of a returned one */}
          {list.filter((t) => !t.removed && (t.state === "final" || t.state === "returned")).map((t) =>
            <AttemptPdfButton key={`pdf-${t.id}`} attemptId={t.id} state={t.state} compact fileStem={`${s.name.replace(/\W+/g, "-")}`} />)}
        </div>
      );
    })}</div>
  );
}

/** ASM-END-DATE-RESET: an extension for one student (admin only). A date after their end date needs a reason and moves only their end date. */
/** ASM-END-DATE-RESET: reset one student's attempts (admin only): Keep (earlier attempts stay as history) or Remove (hidden; deleted only for a test student). */
function ResetDialog({ assignmentId, student, onClose, onDone }: { assignmentId: string; student: AssignmentStudent; onClose: () => void; onDone: (hardDeleted: boolean) => Promise<void> }) {
  const [preview, setPreview] = useState<ResetPreview | null>(null);
  const [mode, setMode] = useState<"keep" | "remove" | "">("");
  const [reason, setReason] = useState("");
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { void asmAdmin<ResetPreview>("assignment_attempt_reset_preview", { id: assignmentId, studentId: student.studentId }).then(setPreview).catch((e) => setError(fail(e))); }, [assignmentId, student.studentId]);
  const ready = !!preview && !preview.blocked && !!mode && reason.trim().length >= 3 && (mode === "keep" || word.trim().toUpperCase() === "RESET");
  const run = async () => {
    setBusy(true); setError("");
    try { const out = await asmAdmin<{ hardDeleted: boolean }>("assignment_attempt_reset", { id: assignmentId, studentId: student.studentId, mode, reason: reason.trim() }); await onDone(out.hardDeleted); }
    catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  const option = (value: "keep" | "remove", title: string, body: string) => (
    <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${mode === value ? "border-primary-500 bg-primary-50" : "border-background-200 bg-white hover:border-primary-300"}`}>
      <input type="radio" name="reset-mode" className="mt-1" checked={mode === value} onChange={() => setMode(value)} data-testid={`reset-mode-${value}`} />
      <span><span className="block font-semibold text-foreground-950">{title}</span><span className="block text-foreground-700">{body}</span></span>
    </label>
  );
  return (
    <Modal open title={`Reset attempts: ${student.name}`} width="max-w-xl" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-testid="reset-submit" disabled={busy || !ready} onClick={() => void run()}>{busy ? "Resetting…" : "Reset attempts"}</Button></>}>
      <div className="space-y-3 text-sm" data-testid="reset-dialog">
        {preview === null && !error ? <LoadingState variant="spinner" label="Loading attempts" /> : null}
        {/* // rule-policy: technical asm-reset-summary ASM-END-DATE-RESET (owner 2026-11-30): counts from the reset preview and the max_attempts setting; no value of its own. */}
        {preview ? <p className="text-foreground-700" data-testid="reset-summary">{preview.attempts} attempt{preview.attempts === 1 ? "" : "s"} on record ({preview.roundAttempts} in the current round, of {preview.maxAttempts} allowed){preview.files ? `, ${preview.files} file${preview.files === 1 ? "" : "s"}` : ""}. After the reset the student has a fresh {preview.maxAttempts} attempts; attempt 1 opens at once, due by their end date {fmtDateTime(preview.endAt)}.</p> : null}
        {preview?.blocked ? <p className="rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-primary-900" role="alert" data-testid="reset-blocked">{preview.blocked}</p> : null}
        {preview && !preview.blocked ? <>
          <div className="grid gap-2">
            {option("keep", "Keep as history", "Earlier attempts, answers, marks and files stay visible to the student and the trainer as history and no longer count. Attempt 1 starts from the latest answers.")}
            {option("remove", "Remove", preview.testStudent
              // rule-policy: technical asm-reset-remove-wording ASM-END-DATE-RESET (owner 2026-11-30 decision 3): what Remove does for a test student / a real student, from the server's preview.
              ? "Test student: earlier attempts, answers, marks, signatures, receipts and files are deleted permanently. Attempt 1 starts blank."
              : "Earlier attempts are hidden from the student and the trainer. Their records and files are kept on record (only administrators see them, struck through). Attempt 1 starts blank.")}
          </div>
          {/* // rule-policy: technical asm-reset-reason ASM-END-DATE-RESET (owner 2026-11-30): a reset needs a reason (checked by the server too); no configurable value. */}
          <Field label="Reason" required hint="Kept on the attempts it covers and in the audit, with who and when."><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="reset-reason" /></Field>
          <div className="flex flex-wrap gap-1.5 text-xs">{ATTEMPT_REASON_PRESETS.map((p) => <button key={p} type="button" className="rounded-full border border-background-300 px-2 py-0.5 hover:bg-background-100" onClick={() => setReason(p)}>{p}</button>)}</div>
          {/* // rule-policy: technical asm-reset-confirm-word ASM-END-DATE-RESET (owner 2026-11-30): typing RESET confirms a Remove; a UI safeguard, no configurable value. */}
          {mode === "remove" ? <Field label='Type RESET to confirm' required><TextInput value={word} onChange={(e) => setWord(e.target.value)} data-testid="reset-confirm-word" /></Field> : null}
        </> : null}
        {error ? <p className="text-primary-700" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

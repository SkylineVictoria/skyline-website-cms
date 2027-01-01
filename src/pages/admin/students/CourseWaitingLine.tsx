// MULTI-COURSE (owner 2026-12-23, MC-1): a Tentative course that may not start yet says what it waits for, e.g. "Certificate IV can't start
// yet: Certificate III is not finished (study done, $800 still owed)." The database refuses the start with the same words.
// MC-6: a course added with Add another course also says who added it, and an Admin / RTO Manager can cancel it when it was added by
// mistake (Tentative, nothing paid, a reason).
// rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
import { melDay } from "@/lib/annualReports";
import { useCallback, useEffect, useState } from "react";
import { cancelAddedCourse, formatQualificationDate, getQualification, type QualificationDetail } from "@/lib/qualification";
import { useDataChanged } from "@/lib/liveData";
import { Button, Modal } from "@/pages/admin/components/ui";

export default function CourseWaitingLine({ enrolmentId, onChanged }: { enrolmentId: string; onChanged?: () => void }) {
  const [q, setQ] = useState<QualificationDetail | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setQ(await getQualification(enrolmentId)); } catch { setQ(null); }
  }, [enrolmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const message = q?.startCheck?.message ?? null;
  const added = q?.added && !q.added.cancelledAt ? q.added : null;
  if (!message && !added) return null;
  const cancel = async () => {
    setBusy(true); setError("");
    // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    try { await cancelAddedCourse(enrolmentId, reason); setCancelling(false); setReason(""); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  return <div role="status" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid="course-waiting">
    {message ? <p className="flex items-start gap-2"><i className="ri-time-line mt-0.5" aria-hidden="true" /><span><b>Waiting:</b> {message}</span></p> : null}
    {added ? <div className="flex flex-wrap items-center justify-between gap-2 text-xs" data-testid="course-added">
      {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value. */}
      <span>Added by {added.addedByName} on {formatQualificationDate(melDay(added.addedAt))}{added.note ? `: ${added.note}` : ""}. Its material fee waits for the signed offer (no link, email or reminder).</span>
      {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): a course added by mistake is cancelled only while Tentative and unpaid, with a reason; no configurable value. */}
      <Button size="sm" variant="outline" disabled={!added.canCancel} title={added.canCancel ? undefined : "Only a Tentative course with nothing paid, by an Admin or RTO Manager"}
        onClick={() => setCancelling(true)} data-testid="course-added-cancel">Cancel (added by mistake)</Button>
    </div> : null}
    {cancelling ? <Modal open title="Cancel a course added by mistake" onClose={() => setCancelling(false)}
      footer={<><Button variant="outline" onClick={() => setCancelling(false)} disabled={busy}>Keep the course</Button>
        <Button onClick={() => void cancel()} disabled={busy || reason.trim().length < 5} data-testid="course-added-cancel-save">{busy ? "Cancelling…" : "Cancel the course"}</Button></>}>
      <p className="mb-2 text-sm">{q?.courseCode} {q?.courseName} is archived with its history; its material fee is cancelled. Nothing was paid for it.</p>
      <label className="mb-1 block text-xs font-medium text-foreground-600" htmlFor="course-added-reason">Reason</label>
      <textarea id="course-added-reason" rows={2} className="w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm" value={reason}
        onChange={(e) => setReason(e.target.value)} data-testid="course-added-reason" />
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </Modal> : null}
  </div>;
}

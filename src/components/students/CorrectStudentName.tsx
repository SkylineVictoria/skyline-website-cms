import { useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { usiStaffCanUse, usiVerify, UsiCallError, type UsiVerifyReply } from "@/lib/usi";

const FIELD = "w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm text-foreground-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100 disabled:opacity-60";
const LABEL = "mb-1 block text-xs font-semibold text-foreground-600";

interface Current { studentId: string; studentNumber: string | null; fullName: string | null; firstName: string; middleName: string; familyName: string }
interface Corrected { studentId: string; fullName: string; verifyApplicationId: string | null; usi: string | null; applications: string[] }

const VERIFY_TEXT: Record<UsiVerifyReply["outcome"], string> = {
  valid: "USI Verified: the name and date of birth match the USI Registry.",
  mismatch: "USI checked: the details still do not match. See the USI panel for which field.",
  not_found: "USI checked: the USI Registry has no record of this USI.",
  deactivated: "USI checked: this USI has been deactivated by the USI Registry.",
};

/**
 * STUDENT-NAME-CORRECT (owner 2026-12-08): "Correct student name" for an Admin or RTO Manager (never in Switch view), on submitted and
 * enrolled records too: first, middle and family name, or one name only, with a reason. public.student_name_correct changes the student
 * record and the application answers together and logs old -> new; then the USI is verified straight away. Documents already issued
 * (offer letter, CoE) stay as they are.
 */
export default function CorrectStudentName({ studentId, applicationId, onCorrected, compact = false }: {
  studentId?: string;
  applicationId?: string;
  /** After the correction (and the USI check). */
  onCorrected?: (result: Corrected, verify: UsiVerifyReply | null) => void;
  compact?: boolean;
}) {
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<Current | null>(null);
  const [first, setFirst] = useState("");
  const [middle, setMiddle] = useState("");
  const [family, setFamily] = useState("");
  const [single, setSingle] = useState("");
  const [only, setOnly] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "verify">("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);

  useEffect(() => { let live = true; void usiStaffCanUse().then((ok) => { if (live) setAllowed(ok); }); return () => { live = false; }; }, []);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(""); setDone(null); setReason("");
    void supabase.rpc("student_name_current", { p_student: studentId ?? null, p_application: applicationId ?? null }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      const c = data as Current;
      setCurrent(c);
      const isSingle = !c.firstName.trim() && !!c.familyName.trim();
      setOnly(isSingle); setSingle(isSingle ? c.familyName : ""); setFirst(c.firstName); setMiddle(c.middleName); setFamily(isSingle ? "" : c.familyName);
    });
    return () => { live = false; };
  }, [open, studentId, applicationId]);

  if (!allowed || (!studentId && !applicationId)) return null;

  const firstHasSpace = !only && /\S\s+\S/.test(first.trim());
  const ready = reason.trim() && (only ? single.trim() : first.trim() && family.trim());
  const submit = async () => {
    if (!ready || !current) return;
    setBusy("save"); setError(""); setDone(null);
    const { data, error: e } = await supabase.rpc("student_name_correct", {
      p_student: current.studentId, p_application: applicationId ?? null,
      p_first: only ? null : first, p_middle: only ? null : middle, p_family: only ? null : family, p_single: only ? single : null, p_reason: reason,
    });
    if (e) { setBusy(""); setError(e.message); return; }
    const result = data as Corrected;
    let reply: UsiVerifyReply | null = null;
    let text = `Name corrected to ${result.fullName}.`;
    let tone: "ok" | "warn" = "ok";
    if (result.verifyApplicationId && result.usi) {
      setBusy("verify");
      try {
        reply = await usiVerify(result.verifyApplicationId, result.usi);
        text += ` ${VERIFY_TEXT[reply.outcome]}`;
        tone = reply.outcome === "valid" ? "ok" : "warn";
      } catch (err) {
        text += ` The USI could not be checked now: ${(err as UsiCallError).message} It is checked again automatically.`;
        tone = "warn";
      }
    } else {
      text += " There is no USI to check yet.";
    }
    setBusy(""); setDone({ text, tone });
    onCorrected?.(result, reply);
  };

  return <>
    <Button variant="outline" size={compact ? "sm" : undefined} icon="ri-edit-2-line" onClick={() => setOpen(true)} data-testid="correct-name-open">Correct student name</Button>
    <Modal closable={!busy} open={open} title="Correct student name" width="max-w-lg" onClose={() => { if (!busy) setOpen(false); }}
      footer={<div className="flex justify-end gap-2">
        <Button variant="outline" disabled={!!busy} onClick={() => setOpen(false)}>{done ? "Close" : "Cancel"}</Button>
        {done ? null : <Button disabled={!!busy || !ready} onClick={() => void submit()} data-testid="correct-name-save">{busy === "save" ? "Saving…" : busy === "verify" ? "Checking the USI…" : "Correct and verify USI"}</Button>}
      </div>}>
      <div className="space-y-3 text-sm" data-testid="correct-name">
        <p className="text-foreground-600">
          Changes the name on the student record and the application answers together, then checks the USI. Documents already issued
          (offer letter, CoE) stay as they are. The change and the reason are kept in the audit log.
        </p>
        {current ? <p className="text-xs text-foreground-500" data-testid="correct-name-current">Now: <strong className="text-foreground-800">{current.fullName || "(no name)"}</strong>{current.studentNumber ? ` · ${current.studentNumber}` : ""}</p> : null}
        {only ? (
          <label className="block"><span className={LABEL}>Name (one name only)</span>
            <input className={FIELD} value={single} maxLength={60} disabled={!!busy || !!done} onChange={(e) => setSingle(e.target.value)} data-testid="correct-name-single" /></label>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block"><span className={LABEL}>First name</span>
              <input className={FIELD} value={first} maxLength={60} disabled={!!busy || !!done} onChange={(e) => setFirst(e.target.value)} data-testid="correct-name-first" /></label>
            <label className="block"><span className={LABEL}>Middle name</span>
              <input className={FIELD} value={middle} maxLength={100} disabled={!!busy || !!done} onChange={(e) => setMiddle(e.target.value)} data-testid="correct-name-middle" /></label>
            <label className="block"><span className={LABEL}>Family name</span>
              <input className={FIELD} value={family} maxLength={60} disabled={!!busy || !!done} onChange={(e) => setFamily(e.target.value)} data-testid="correct-name-family" /></label>
          </div>
        )}
        {firstHasSpace ? <p className="text-xs text-amber-800" data-testid="correct-name-space-hint">Put middle names in the Middle name field; the USI checks only the first given name.</p> : null}
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" className="h-3.5 w-3.5 accent-primary-500" checked={only} disabled={!!busy || !!done} onChange={(e) => setOnly(e.target.checked)} data-testid="correct-name-only" />
          The student has only one name
        </label>
        <label className="block"><span className={LABEL}>Reason (kept in the audit log)</span>
          <textarea className={FIELD} rows={2} maxLength={500} value={reason} disabled={!!busy || !!done} onChange={(e) => setReason(e.target.value)} data-testid="correct-name-reason" /></label>
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700" data-testid="correct-name-error">{error}</p> : null}
        {done ? <p role="status" className={`rounded-lg border p-3 ${done.tone === "ok" ? "border-green-200 bg-green-50 text-green-800" : "border-amber-200 bg-amber-50 text-amber-900"}`} data-testid="correct-name-done">{done.text}</p> : null}
      </div>
    </Modal>
  </>;
}

// STUDENT-STATUS-PICK (owner 2026-12-09: "give me status drop down for student and room"): the student's Active / Inactive drop-down on the
// student page (the Students lists already have it). Inactive asks first (all their applications are locked until they are active again);
// both go through admin_student_set_status, which checks the rules.
// rule-policy: technical student-status-pick 2026-12-09 owner (STUDENT-STATUS-PICK): status drop-down; the database decides. No configurable value.
import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { setStudentStatus } from "@/pages/admin/lib/businessData";
import SearchableSelect from "@/components/ui/SearchableSelect";

export default function StudentStatusPick({ studentId, name, onDone, onError }: {
  studentId: string; name: string; onDone: (message: string) => void; onError: (message: string) => void;
}) {
  const [status, setStatus] = useState<"Active" | "Inactive" | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    let live = true;
    void supabase.from("enrollment_students").select("status").eq("id", studentId).maybeSingle()
      .then(({ data }) => { if (live) setStatus(((data as { status?: string } | null)?.status ?? "Active") === "Inactive" ? "Inactive" : "Active"); });
    return () => { live = false; };
  }, [studentId]);

  const save = async (next: "Active" | "Inactive") => {
    setBusy(true);
    try {
      await setStudentStatus(studentId, next); setStatus(next);
      onDone(next === "Inactive" ? `${name} is inactive. Their applications are locked until they are active again.` : `${name} is active. Their applications can be worked on again.`);
    } catch (e) { onError(e instanceof Error ? e.message : "We could not change this student's status."); }
    finally { setBusy(false); setAsk(false); }
  };

  if (!status) return null;
  return <>
    <SearchableSelect aria-label="Student status" value={status} disabled={busy}
      onChange={(e) => { const v = e.target.value as "Active" | "Inactive"; if (v === status) return; if (v === "Inactive") setAsk(true); else void save("Active"); }}
      data-testid="student-detail-status"
      className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold ${status === "Active" ? "border-accent-300 bg-accent-50 text-accent-900" : "border-background-300 bg-background-100 text-foreground-700"}`}>
      <option value="Active">Active</option><option value="Inactive">Inactive</option>
    </SearchableSelect>
    <ConfirmDialog open={ask} title={`Make ${name} inactive?`}
      message="All their applications will be locked: nothing can be edited, uploaded, submitted or have its status changed. Their statuses are kept, and making the student active again unlocks everything."
      confirmLabel={busy ? "Saving…" : "Make inactive"} onConfirm={() => { if (!busy) void save("Inactive"); }} onCancel={() => { if (!busy) setAsk(false); }} />
  </>;
}

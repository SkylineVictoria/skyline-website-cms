// INDUCTION-SETUP-COMPLETE (owner 2026-12-21): every student who signed the induction and whose payment plan / training plan is still to
// do (public.induction_setup_pending), each with its checklist and buttons. Nothing when there is none.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { inductionSetupPending, auDay, type InductionSetup } from "@/lib/inductionSetup";
import InductionSetupChecklist from "@/components/shared/induction/InductionSetupChecklist";

export default function InductionSetupPendingList({ onCount }: { onCount?: (n: number) => void }) {
  const [rows, setRows] = useState<InductionSetup[] | null>(null);
  const load = useCallback(async () => {
    try { const r = await inductionSetupPending(); setRows(r); onCount?.(r.length); } catch { setRows([]); }
  }, [onCount]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  if (!rows?.length) return null;
  return <section className="rounded-xl border border-amber-200 bg-white" data-testid="induction-setup-pending">
    <h2 className="border-b border-amber-100 bg-amber-50/70 px-4 py-2 text-sm font-semibold text-foreground-900">
      Signed – setup pending <span className="font-normal text-foreground-600">· {rows.length} student{rows.length === 1 ? "" : "s"}: the induction completes once the payment plan is confirmed and the training plan allocated</span></h2>
    <ul className="divide-y divide-background-100">
      {rows.map((s) => <li key={s.applicationId} className="flex flex-wrap items-start justify-between gap-2 px-4 py-2.5" data-testid="induction-setup-pending-row">
        <span className="min-w-0">
          {s.studentId ? <Link to={`/admin/students/${s.studentId}`} className="font-medium text-foreground-900 hover:underline">{s.studentName ?? "Student"}</Link>
            : <span className="font-medium text-foreground-900">{s.studentName ?? "Student"}</span>}
          <span className="block text-xs text-foreground-500">{[s.reference, s.signedOn ? `signed ${auDay(s.signedOn)}` : null].filter(Boolean).join(" · ")}</span>
        </span>
        <InductionSetupChecklist applicationId={s.applicationId} setup={s} compact />
      </li>)}
    </ul>
  </section>;
}

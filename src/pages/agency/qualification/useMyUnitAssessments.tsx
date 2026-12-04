// ASM-WINDOW, the data and the drawer (owner, 2026-12-04: "Allow student to start assessment from this also"): in the student's own Units table each assessment of the
// unit shows its Start / End and an action (Start, Continue, Resubmit, View) that opens it in a drawer over the screen (?asm=<assignment>),
// as on My assessments. Start is greyed out until the student's opening time (the database refuses an early open as well).
// rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { asmStudent, fmtDate, fmtDateTime } from "@/lib/assessment/api";

const StudentAssessmentPage = lazy(() => import("@/pages/agency/assessments/detail/page"));

export type MyUnitAssessment = { assignmentId: string; assessmentId: string; title: string; unitCode: string | null; availableFrom: string; dueAt: string; lateUntil: string | null;
  status: string; attempts: { state: string }[] };

/** The student's assessments by unit code, and the drawer that opens one. */
export function useMyUnitAssessments(enabled: boolean) {
  const [byCode, setByCode] = useState<Record<string, MyUnitAssessment[]>>({});
  const [params, setParams] = useSearchParams();
  const load = useCallback(() => {
    if (!enabled) return;
    void asmStudent<MyUnitAssessment[]>("my_assessments").then((rows) => {
      const next: Record<string, MyUnitAssessment[]> = {};
      for (const r of rows) if (r.unitCode) (next[r.unitCode] ??= []).push(r);
      setByCode(next);
    }).catch(() => undefined);
  }, [enabled]);
  useEffect(() => { load(); }, [load]);
  const openId = params.get("asm");
  const open = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("asm", id); return n; });
  const close = () => { setParams((p) => { const n = new URLSearchParams(p); n.delete("asm"); return n; }); load(); };
  const title = Object.values(byCode).flat().find((a) => a.assignmentId === openId)?.title ?? "Assessment";
  const drawer = enabled && openId ? <Drawer title={title} onClose={close} testId="asm-drawer">
    <Suspense fallback={<p className="p-4 text-sm text-foreground-500">Loading…</p>}>
      <StudentAssessmentPage key={openId} id={openId} onClose={close} onSwitch={(id) => setParams((p) => { const n = new URLSearchParams(p); n.set("asm", id); return n; }, { replace: true })} />
    </Suspense></Drawer> : null;
  return { byCode, open, drawer };
}


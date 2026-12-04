// ASM-WINDOW (owner, 2026-12-04): the student's assessments per unit with the period they are open to them (data for AssessmentWindow.tsx).
// rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): read from the database; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

export interface AssessmentWindowItem {
  assessmentId: string; title: string; unitId: string;
  /** null when the student has no dates yet (no unit dates, not assigned). */
  opensAt: string | null; dueAt: string | null; lateUntil: string | null;
  override: boolean; overrideReason: string | null;
}

type AssignmentRow = { available_from: string | null; due_at: string | null; late_until: string | null; dates_source: string | null; assessment_id: string;
  asm_assignment_students: { student_id: string; available_from: string | null; due_at: string | null; late_until: string | null; dates_override: boolean | null; override_reason: string | null; excluded: boolean }[] };

/** Every live assessment of the student's units with the student's open period (their own row first, else the assignment's). */
export function useAssessmentWindows(studentId: string | undefined, unitIds: string[], enabled = true) {
  const [byUnit, setByUnit] = useState<Record<string, AssessmentWindowItem[]>>({});
  const key = unitIds.join(",");
  const load = useCallback(async () => {
    if (!studentId || !enabled || !key) return;
    const units = key.split(",");
    const { data: tests } = await supabase.from("asm_assessments").select("id, unit_id, title, archived_at, current_version_id").in("unit_id", units).is("archived_at", null);
    const list = ((tests ?? []) as { id: string; unit_id: string; title: string | null; current_version_id: string | null }[]).filter((t) => t.current_version_id);
    if (!list.length) { setByUnit({}); return; }
    const { data: rows } = await supabase.from("asm_assignments")
      .select("available_from, due_at, late_until, dates_source, assessment_id, asm_assignment_students(student_id, available_from, due_at, late_until, dates_override, override_reason, excluded)")
      // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
      .in("assessment_id", list.map((t) => t.id)).eq("only_student_id", studentId).eq("from_qualification", true).neq("status", "cancelled");
    const byTest = new Map(((rows ?? []) as AssignmentRow[]).map((r) => [r.assessment_id, r]));
    const next: Record<string, AssessmentWindowItem[]> = {};
    for (const t of list) {
      const a = byTest.get(t.id);
      const s = a?.asm_assignment_students.find((x) => x.student_id === studentId);
      if (s?.excluded) continue;
      (next[t.unit_id] ??= []).push({ assessmentId: t.id, title: t.title ?? "Assessment", unitId: t.unit_id,
        opensAt: s?.available_from ?? a?.available_from ?? null, dueAt: s?.due_at ?? a?.due_at ?? null, lateUntil: s?.late_until ?? a?.late_until ?? null,
        override: Boolean(s?.dates_override || a?.dates_source === "override"), overrideReason: s?.override_reason ?? null });
    }
    setByUnit(next);
  }, [studentId, enabled, key]);
  useEffect(() => { void load(); }, [load]);
  return { byUnit, reload: load };
}

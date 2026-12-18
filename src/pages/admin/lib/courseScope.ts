// SCOPE-END (owner 2026-12-18): a qualification on the RTO's scope of registration until a date (Training.gov.au, recorded by every scope read of
// the tga-course-import function). Once it ends, or it is superseded / no longer current, the course is hidden from the website and the enrolment
// form, takes no new enrolments and gets no new intakes (the database enforces it). Students already holding a Qualification on it carry on.
// The end date shows on the course; within 6 months of it the course is flagged in amber and listed in Needs attention.
// rule-policy: technical scope-end 2026-12-18 owner (SCOPE-END): display of the database rule; the 6-month warning is fixed; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";
import { institutionToday } from "@/lib/timeZone";

export interface CourseScope { endDate: string | null; onScope: boolean | null; status: string | null; checkedAt: string | null }
export type ScopeState = "unknown" | "ok" | "soon" | "ended";
const WARN_MONTHS = 6;

const longDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "2-digit", month: "short", year: "numeric" });
/** yyyy-mm-dd plus n months, worked out on the calendar date itself (UTC), never shifted by the browser's time zone. */
export const addMonths = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

/** The same rule as the database (course_scope_lapsed): ended when not on scope, or the end date is before today in Melbourne; unknown = on scope. */
export function scopeState(s: Pick<CourseScope, "endDate" | "onScope"> | null | undefined, today = institutionToday()): ScopeState {
  if (!s) return "unknown";
  if (s.onScope === false || (s.endDate && s.endDate < today)) return "ended";
  if (!s.endDate) return s.onScope == null ? "unknown" : "ok";
  return s.endDate <= addMonths(today, WARN_MONTHS) ? "soon" : "ok";
}
export const SCOPE_ENDED_TEXT = "Scope ended — hidden from website and enrolment form, no new enrolments or intakes";
export const scopeDay = (d: string | null | undefined) => (d ? longDay(d) : "");

export const fromRow = (r: Record<string, unknown>): CourseScope => ({ endDate: (r.tga_scope_end_date as string | null) ?? null, onScope: (r.tga_on_scope as boolean | null) ?? null,
  status: (r.tga_scope_status as string | null) ?? null, checkedAt: (r.tga_scope_checked_at as string | null) ?? null });

/** The stored scope of every course (staff read every course), by course id. */
export function useCourseScopes(): Record<string, CourseScope & { code: string }> {
  const [map, setMap] = useState<Record<string, CourseScope & { code: string }>>({});
  const version = useDataVersion();
  useEffect(() => {
    let live = true;
    void supabase.from("cms_courses").select("id,code,tga_scope_end_date,tga_on_scope,tga_scope_status,tga_scope_checked_at").then(({ data }) => {
      if (live && data) setMap(Object.fromEntries((data as Record<string, unknown>[]).map((r) => [r.id as string, { ...fromRow(r), code: String(r.code ?? "") }])));
    });
    return () => { live = false; };
  }, [version]);
  return map;
}


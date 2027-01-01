// SCOPE-END (owner 2026-12-18): the course's scope line; the rule and helpers are in lib/courseScope.ts.
import { rtoZone } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";
import { fromRow, SCOPE_ENDED_TEXT, scopeDay, scopeState, type CourseScope } from "@/pages/admin/lib/courseScope";

/** One course's scope line: "On scope until 04 Apr 2032 · checked …", amber within 6 months, the red banner once it has ended. */
export default function CourseScopeStatus({ courseId, className = "" }: { courseId: string; className?: string }) {
  const [scope, setScope] = useState<CourseScope | null>(null);
  const version = useDataVersion();
  useEffect(() => {
    let live = true;
    void supabase.from("cms_courses").select("tga_scope_end_date,tga_on_scope,tga_scope_status,tga_scope_checked_at").eq("id", courseId).maybeSingle()
      .then(({ data }) => { if (live) setScope(data ? fromRow(data as Record<string, unknown>) : null); });
    return () => { live = false; };
  }, [courseId, version]);
  if (!scope) return null;
  const state = scopeState(scope);
  const checked = scope.checkedAt ? ` · last checked ${new Date(scope.checkedAt).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: rtoZone() })}` : "";
  if (state === "ended") return <div role="alert" className={`rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 ${className}`} data-testid="course-scope-ended">
    <p className="font-semibold"><i className="ri-forbid-line mr-1" aria-hidden="true" />{SCOPE_ENDED_TEXT}</p>
    <p className="text-xs">{scope.endDate ? `On scope until ${scopeDay(scope.endDate)}` : "No longer on the RTO's scope"}{scope.status ? ` · ${scope.status} on Training.gov.au` : ""}{checked}. Students who already hold a Qualification on it carry on.</p>
  </div>;
  if (state === "unknown") return <p className={`text-xs text-foreground-500 ${className}`} data-testid="course-scope-unknown">Scope end date not checked yet: it is read from Training.gov.au each time Sync courses opens.</p>;
  return <p className={`text-xs ${state === "soon" ? "rounded-md border border-amber-300 bg-amber-50 px-2 py-1 font-semibold text-amber-900" : "text-foreground-600"} ${className}`} data-testid="course-scope-status">
    {scope.endDate ? `On scope until ${scopeDay(scope.endDate)}` : "On scope"}{state === "soon" ? " — ends within 6 months: no new intakes may start after it" : ""}{checked}</p>;
}

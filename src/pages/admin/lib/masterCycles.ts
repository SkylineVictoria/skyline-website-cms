// Qualification cycles of a course's master calendar (rto_master_cycles) and filling term breaks from the Victorian school calendar.
import { vicFetch } from "@/pages/admin/lib/vicTermsFetch";
import { supabase } from "@/pages/admin/lib/supabase";
import { fetchVicTerms, newBreaks, schoolBreaks } from "@/pages/admin/lib/schoolTerms";

import type { CyclePlan } from "./masterDates";
export * from "./masterDates";


/** The database has no cycle plan yet (migration 20261121020000 not installed): the master calendar still saves one cycle. */
export class CyclesUnavailable extends Error {}

export async function cyclesCall(action: "get" | "set" | "rebuild", data: Record<string, unknown>): Promise<CyclePlan> {
  const { data: out, error } = await supabase.rpc("rto_master_cycles", { p_action: action, p_data: data });
  if (error?.code === "PGRST202") throw new CyclesUnavailable("Qualification cycles are not installed on this database yet: only the current cycle was saved.");
  if (error) throw new Error(error.message);
  if (action !== "get" && typeof data.courseId === "string") await rollCourseIntakes(data.courseId);
  return out as CyclePlan;
}

/** BATCHES-ROLL-WITH-MASTER (owner, 2026-12-08: "it is a rolling calendar: when the start date moves to the past it must still pick up the
 *  future dates, since we just follow the master calendar"): after a master calendar save, every live intake of the course runs
 *  "Keep running" (intake_roll_forward): its Regular and Prerequisite batches get the master cycles they do not have yet, 18 months
 *  ahead, with their classes, so the application form has the coming start dates. A failure is not the save's: it is logged, and
 *  the intake card's Keep running still does it by hand. */
// rule-policy: technical batches-roll-with-master 2026-12-08 owner (BATCHES-ROLL-WITH-MASTER): the existing roll-forward after a master save; no configurable value.
export async function rollCourseIntakes(courseId: string): Promise<number> {
  const { data: groups } = await supabase.from("cohort_groups").select("id").eq("course_id", courseId).is("archived_at", null);
  let added = 0;
  for (const g of (groups ?? []) as { id: string }[]) {
    const { data: out, error } = await supabase.rpc("intake_roll_forward", { p_group: g.id, p_until: null });
    if (error) { console.warn("Keep running did not run for intake", g.id, error.message); continue; }
    added += Number((out as { units?: number } | null)?.units ?? 0);
  }
  return added;
}

/** Fills the Victorian school breaks for [from, to] as term breaks for every course; returns how many were added. */
/** Adds the Victorian school holidays for [from, to] as term breaks of THIS course only (owner, 2026-11-20: "not in all courses").
 *  A break already on the course (its own or one for every course) keeps those days. */
export async function fillSchoolBreaks(courseId: string, from: string, to: string): Promise<{ added: number; predicted: number; kept: number }> {
  const wanted = schoolBreaks(await fetchVicTerms(vicFetch), from, to);
  const { data, error } = await supabase.from("academic_breaks").select("start_date,end_date").or(`course_id.is.null,course_id.eq.${courseId}`)
    .lte("start_date", to).gte("end_date", from);
  if (error) throw new Error(error.message);
  const existing = ((data ?? []) as { start_date: string; end_date: string }[]).map(b => ({ startDate: b.start_date, endDate: b.end_date }));
  const adding = newBreaks(wanted, existing);
  if (adding.length) {
    const rows = adding.map(b => ({ label: b.label.slice(0, 80), start_date: b.startDate, end_date: b.endDate, course_id: courseId, source: b.predicted ? "predicted" : "vic_school" }));
    let { error: insertError } = await supabase.from("academic_breaks").insert(rows);
    // Before migration 20261121020000 there is no source column: the label still says "(predicted: check)".
    if (insertError?.code === "PGRST204") ({ error: insertError } = await supabase.from("academic_breaks").insert(rows.map(({ source: _source, ...row }) => row)));
    if (insertError) throw new Error(insertError.message);
  }
  return { added: adding.length, predicted: adding.filter(b => b.predicted).length, kept: wanted.length - adding.length };
}

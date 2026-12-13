// WEEKLY-HOURS-ONLY (owner 2026-12-12): a new batch's class days and times, exactly the side's hours a week (see lms/NewBatchWeek.tsx).
// rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a new batch's week totals exactly the side's hours; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { weekHours, type WeekRow } from "@/pages/admin/lib/weekClasses";

export type BatchSide = "coe" | "voe" | "coe_prereq" | "voe_prereq";

/** The week as placement_save / cohort_group_create_week take it. */
export const weekJson = (week: WeekRow[]) => week.map((w) => ({ weekday: w.weekday, startTime: w.start, endTime: w.end, type: w.type }));
// DAY-STAFF (owner 2026-12-13): a batch made with its first student sends each day's own trainer and room with its week (placement_save).
export const weekJsonWithStaff = (week: WeekRow[]) => week.map((w) => ({ weekday: w.weekday, startTime: w.start, endTime: w.end, type: w.type,
  ...(w.roomId ? { roomId: w.roomId } : {}), ...(w.trainerId ? { trainerId: w.trainerId } : {}) }));
/** Why the week cannot be used yet ("" when it adds up to exactly the hours). */
export const weekShort = (week: WeekRow[], hours: number | null) => {
  if (!week.length) return "Enter the class days and times.";
  if (hours == null) return "";
  const total = Math.round(weekHours(week) * 100) / 100;
  return Math.abs(total - hours) > 0.01 ? `The class times add up to ${total} h a week; they must add up to exactly ${hours} h.` : "";
};

/** Hours a week of a course side (course_weekly_hours), null while unknown. */
export function useSideHours(courseId: string | null, side: BatchSide | null) {
  const [hours, setHours] = useState<number | null>(null);
  useEffect(() => {
    if (!courseId || !side) { setHours(null); return; }
    let live = true;
    void supabase.rpc("course_weekly_hours", { p_course: courseId, p_side: side }).then(({ data }) => { if (live) setHours(data == null ? null : Number(data)); });
    return () => { live = false; };
  }, [courseId, side]);
  return hours;
}


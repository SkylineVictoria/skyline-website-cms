// PREREQ-START-SHOWN (owner 2026-12-14: "Enrollment form should show startdate as prereq date if it has not regular batch"; chose "Show PreReq
// date as start" on the student's own form): when the student starts with PreReq units and no Regular batch runs from the Regular start they
// picked, the form's Start date is the PreReq batch start (their first day); the Regular start is named after it.
// rule-policy: technical prereq-start-shown 2026-12-14 owner (PREREQ-START-SHOWN): display only; the PreReq date and the batches come from the database. No configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The Start date the form shows: the Regular start, or the PreReq start when no Regular batch runs from that start yet. */
export function useShownStart(courseId: string | null, regularLabel: string, joinDate: string, prereqDate: string): { text: string; prereq: boolean } {
  const [hasRegular, setHasRegular] = useState<boolean | null>(null);
  useEffect(() => {
    setHasRegular(null);
    if (!courseId || !prereqDate || !joinDate) return;
    let live = true;
    void Promise.all((["coe", "voe"] as const).map((l) => supabase.rpc("course_batch_choices", { p_course: courseId, p_load: l, p_join: joinDate })))
      .then((rs) => { if (live) setHasRegular(rs.some(({ data, error }) => !error && Array.isArray(data) && data.length > 0)); });
    return () => { live = false; };
  }, [courseId, joinDate, prereqDate]);
  if (!prereqDate || hasRegular) return { text: regularLabel, prereq: false };
  // START-RADIOS (owner 2026-12-14: "dont mention prereq wording at all"): the first day only.
  return { text: day(prereqDate), prereq: true };
}

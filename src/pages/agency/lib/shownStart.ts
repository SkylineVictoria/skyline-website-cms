// PREREQ-START-SHOWN (owner 2026-12-14: "Enrollment form should show startdate as prereq date if it has not regular batch"; chose "Show PreReq
// date as start" on the student's own form): a student who starts with PreReq units starts on the PreReq run's first day; the Regular start
// is named after it.
// START-SHOWN-FIRST-DAY (owner 2026-12-18: "she took jan 25 and that was prereq so u r picking regular batch time which is wrong"): the start is
// the first day everywhere, "25 Jan 2027 (PreReq, then Regular from 15 Feb 2027)": the saved PreReq start (prereq_join_date), else the PreReq
// run that leads into the saved Regular start (student_start_options, for applications saved without it). While that is read a loader
// shows, never the Regular date first.
// rule-policy: technical prereq-start-shown 2026-12-18 owner (START-SHOWN-FIRST-DAY): display only; the PreReq runs come from the database. No configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { intakeShownText } from "../../../../supabase/functions/_shared/notification/intake-shown";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shortDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The words for a start that begins with the PreReq run: its first day, then the Regular start. */
export const prereqStartText = (prereqDate: string, joinDate: string) =>
  joinDate ? `${day(prereqDate)} (PreReq, then Regular from ${shortDay(joinDate)})` : day(prereqDate);

/** The Intake the forms show (WIZARD-INTAKE-FIELD, owner 2026-12-21): the intake labelled with the PreReq run's first day when the student
 * starts with it, else with the Regular start (intakeShownText, the same words as the signed application PDF). */
export function useShownStart(courseId: string | null, regularLabel: string, joinDate: string, prereqDate: string): { text: string; prereq: boolean; loading: boolean } {
  const key = `${courseId ?? ""}|${joinDate}`;
  const [derived, setDerived] = useState<{ key: string; date: string | null } | null>(null);
  useEffect(() => {
    if (prereqDate || !courseId || !joinDate) return undefined;
    let live = true;
    void supabase.rpc("student_start_options", { p_course: courseId }).then(({ data, error }) => {
      if (!live) return;
      const list = error ? [] : ((data ?? []) as { date: string; prereq: boolean; classesFrom: string }[]);
      setDerived({ key, date: list.find((x) => x.prereq && x.classesFrom === joinDate)?.date ?? null });
    });
    return () => { live = false; };
  }, [courseId, joinDate, prereqDate, key]);
  const loading = !prereqDate && Boolean(courseId && joinDate) && derived?.key !== key;
  if (loading) return { text: "", prereq: false, loading: true };
  const pre = prereqDate || (derived?.key === key ? derived.date : null);
  if (!pre) return { text: intakeShownText(regularLabel, joinDate, ""), prereq: false, loading: false };
  return { text: intakeShownText(regularLabel, joinDate, pre), prereq: true, loading: false };
}

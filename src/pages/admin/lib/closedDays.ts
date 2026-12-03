// CLOSED-DAYS (owner, 2026-12-03: "the calendar needs to allow only available days, the catch-up batch too"): the public holidays and term
// breaks of a date range (rto_closed_days, the database's own teaching-day check), as one-day "breaks" for BreakDateField, which greys them out.
// rule-policy: technical closed-days 2026-12-03 owner (CLOSED-DAYS): date pickers offer only teaching days; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

export type ClosedDay = { label: string; startDate: string; endDate: string };
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

/** The closed days from `from` for `days` days (at most 400); empty until read. */
export function useClosedDays(from: string, days = 365, courseId?: string | null): ClosedDay[] {
  const [list, setList] = useState<ClosedDay[]>([]);
  useEffect(() => {
    if (!from) { setList([]); return; }
    let live = true;
    void supabase.rpc("rto_closed_days", { p_from: from, p_to: addDays(from, Math.min(400, days)), p_course: courseId ?? null }).then(({ data, error }) => {
      if (!live || error) return;
      setList(((data ?? []) as { date: string; label: string }[]).map((d) => ({ label: d.label, startDate: d.date, endDate: d.date })));
    });
    return () => { live = false; };
  }, [from, days, courseId]);
  return list;
}

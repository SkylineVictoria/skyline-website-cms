// PARALLEL-BATCHES (owner, 2026-12-02: "a second Regular / PreReq batch inheriting the master calendar when the room is full"): the new
// batch keeps its first batch's class days and units; here its room, trainer and times are chosen for each of those classes, offering only
// rooms and trainers free then (Bookings availability, other classes).
import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import { timesOnlyAvailability, useWeekAvailability, weekProblems, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { institutionToday } from "@/lib/timeZone";
import { addDays } from "@/lib/hrTime";

interface Source { sessions: { weekday: number; startTime: string; endTime: string; type: WeekRow["type"] }[] }
// rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the day in the organisation's own time zone instead of London's; the rule itself is unchanged.
const tomorrow = () => addDays(institutionToday(), 1);

export default function ParallelWeekForm({ sourceId, end, week, onChange, onProblems }: { sourceId: string; end: string | null; week: WeekRow[] | null;
  onChange: (w: WeekRow[]) => void; onProblems: (p: string[]) => void }) {
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void supabase.rpc("batch_week_get", { p_batch: sourceId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      // the first batch's classes of each day (a PreReq batch lists them per unit: each day and time once), room and trainer still to pick
      const seen = new Set<string>();
      const rows = ((data as Source | null)?.sessions ?? []).filter((s) => { const k = `${s.weekday}|${s.startTime}|${s.endTime}`; if (seen.has(k)) return false; seen.add(k); return true; })
        .sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime))
        .map((s) => ({ weekday: s.weekday, start: s.startTime, end: s.endTime, type: s.type, roomId: "", trainerId: "" }));
      onChange(rows);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once per source batch
  }, [sourceId]);
  // RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): days, times and type only; rooms and trainers are given when students join the batch.
  const av = timesOnlyAvailability(useWeekAvailability(week ?? [], week ? tomorrow() : "", end ?? "", []), week ?? []);
  const problems = week ? weekProblems(week, av, true) : [];
  const key = problems.join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reports when the list changes
  useEffect(() => { onProblems(problems); }, [key]);
  if (error) return <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>;
  if (!week) return <LoadingState variant="table" rows={3} columns={6} label="Loading the first batch week" />;
  return <div className="space-y-2">
    {/* // rule-policy: technical resources-follow-students 2026-12-08 owner (RESOURCES-FOLLOW-STUDENTS): days and times only, rooms and trainers given when students join; no configurable value. */}
    <p className="text-xs text-foreground-600">It keeps the first batch&rsquo;s class days and units (same unit on the same day). You can change its times; the room and trainer are given when students join the batch.</p>
    <WeekClassesTable week={week} onChange={onChange} av={av} course={{ batchId: sourceId }} timesOnly />
    {problems.length ? <ul className="list-disc rounded-md border border-amber-200 bg-amber-50 py-1.5 pl-7 pr-2 text-xs text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
  </div>;
}

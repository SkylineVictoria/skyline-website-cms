// WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule ... in batch we will connect it"): a new Regular or PreReq batch gets its
// own class days and times when it is made. They must add up to exactly the side's hours a week (CoE / CoE PreReq 20 h, VoE / VoE PreReq the
// course's VoE hours); the database checks it again (batch_week_check_side). "Copy times from another batch" fills it from a batch of the
// same course side (batch_week_copy_options).
// rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a new batch's week totals exactly the side's hours; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import { timesOnlyAvailability, useWeekAvailability, weekHours, weekProblems, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { useSideHours, weekShort, type BatchSide } from "@/pages/admin/lib/batchWeek";
import SearchableSelect from "@/components/ui/SearchableSelect";

const SIDE_LABEL: Record<BatchSide, string> = { coe: "CoE", voe: "VoE", coe_prereq: "CoE PreReq", voe_prereq: "VoE PreReq" };
type CopyOption = { batchId: string; name: string; active: boolean; sessions: { weekday: number; startTime: string; endTime: string; type: WeekRow["type"] }[] | null };

export default function NewBatchWeek({ courseId, side, week, onChange, disabled = false, from = "", testId = "new-batch-week" }: {
  courseId: string; side: BatchSide; week: WeekRow[]; onChange: (next: WeekRow[]) => void; disabled?: boolean; from?: string; testId?: string }) {
  const hours = useSideHours(courseId, side);
  const [copies, setCopies] = useState<CopyOption[] | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.rpc("batch_week_copy_options", { p_course: courseId, p_side: side }).then(({ data }) => { if (live) setCopies((data ?? []) as CopyOption[]); });
    return () => { live = false; };
  }, [courseId, side]);
  const bookings = useWeekAvailability(week, from, "", [], []);
  const av = timesOnlyAvailability(bookings, week);
  const problems = week.length ? weekProblems(week, av, true) : [];
  const short = weekShort(week, hours);
  const total = Math.round(weekHours(week) * 100) / 100;
  const copy = (id: string) => {
    const o = copies?.find((c) => c.batchId === id);
    if (o?.sessions) onChange(o.sessions.map((s) => ({ weekday: s.weekday, start: s.startTime.slice(0, 5), end: s.endTime.slice(0, 5), type: s.type, roomId: "", trainerId: "" })));
  };
  return <div className="space-y-2" data-testid={testId}>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className={`font-semibold ${short ? "text-amber-800" : "text-green-800"}`}>{total} h of {hours ?? "…"} h a week ({SIDE_LABEL[side]})</span>
      <label className="ml-auto flex items-center gap-1.5 text-xs font-semibold text-foreground-700">Copy times from another batch
        <SearchableSelect value="" disabled={disabled || !copies?.length} onChange={(e) => copy(e.target.value)} aria-label="Copy times from another batch"
          title={copies && !copies.length ? `No other ${SIDE_LABEL[side]} batch of this course has class times yet.` : undefined}
          className="rounded-md border border-background-300 bg-white px-2 py-1 text-xs font-normal disabled:opacity-50">
          <option value="">{copies === null ? "Loading…" : copies.length ? "Pick a batch…" : "No other batch yet"}</option>
          {(copies ?? []).map((c) => <option key={c.batchId} value={c.batchId}>{c.name}{c.active ? "" : " (disabled)"}</option>)}
        </SearchableSelect></label>
    </div>
    <WeekClassesTable week={week} onChange={onChange} av={av} disabled={disabled} timesOnly course={{ courseId }} />
    {short || problems.length ? <ul className="list-disc rounded-lg border border-amber-200 bg-amber-50 py-1.5 pl-6 pr-2 text-xs text-amber-900">
      {[...(short ? [short] : []), ...problems].map((p) => <li key={p}>{p}</li>)}</ul> : null}
  </div>;
}

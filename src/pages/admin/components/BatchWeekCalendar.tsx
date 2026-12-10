// CONFIRM-WEEK (owner 2026-12-10: "show the full weekly calendar with the course"): Add to batch's Confirm step shows the batch's week,
// Mon-Sun, each class with its time, trainer and room (a class's own, else the batch's), and the week's hours, under the course name.
// rule-policy: technical confirm-week 2026-12-10 owner (CONFIRM-WEEK): display of batch_week_get; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { courseTrainersList } from "@/pages/admin/lib/courseTrainers";
import { toMin } from "@/pages/admin/lib/weekClasses";
import { LOAD_HOURS } from "@/pages/admin/lib/rto";
import LoadingState from "@/components/ui/LoadingState";

type Session = { weekday: number; startTime: string; endTime: string; type: string; roomId?: string | null; trainerId?: string | null };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };

export default function BatchWeekCalendar({ batchId, courseId, courseLabel, room, trainer }: { batchId: string; courseId: string; courseLabel: string; room?: string | null; trainer?: string | null }) {
  const [week, setWeek] = useState<{ calendar: "coe" | "voe" | null; sessions: Session[] } | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data, error: e } = await supabase.rpc("batch_week_get", { p_batch: batchId });
      if (!live) return;
      if (e) { setError(e.message); return; }
      const w = data as { calendar: "coe" | "voe" | null; sessions: Session[] };
      setWeek(w);
      const roomIds = [...new Set([room, ...w.sessions.map((s) => s.roomId)].filter((x): x is string => !!x))];
      const [tr, rooms] = await Promise.all([courseTrainersList(courseId).catch(() => []),
        roomIds.length ? supabase.from("classrooms").select("id, name").in("id", roomIds).then((r) => (r.data ?? []) as { id: string; name: string }[]) : Promise.resolve([])]);
      if (!live) return;
      setNames(Object.fromEntries([...tr.map((t) => [t.staffId, t.name]), ...rooms.map((r) => [r.id, r.name])]));
    })();
    return () => { live = false; };
  }, [batchId, courseId, room]);

  if (error) return <p role="alert" className="text-xs text-red-700">{error}</p>;
  if (!week) return <LoadingState variant="spinner" label="Loading the week" />;
  const hours = week.sessions.reduce((n, s) => n + (toMin(s.endTime) - toMin(s.startTime)) / 60, 0);
  const target = week.calendar ? LOAD_HOURS[week.calendar] : null;
  return <section className="rounded-xl border border-background-200 bg-white p-3" data-testid="confirm-week">
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-sm font-semibold text-foreground-900">{courseLabel}: weekly classes</h3>
      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${target != null && hours > target ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-800"}`}>{hours} h a week{target != null ? ` of ${target} h` : ""}</span>
    </div>
    <div className="grid grid-cols-7 gap-1 text-[11px]">
      {DAYS.map((d, i) => { const list = week.sessions.filter((s) => s.weekday === i + 1).sort((a, b) => a.startTime.localeCompare(b.startTime));
        return <div key={d} className="min-w-0">
          <p className="mb-1 text-center font-semibold uppercase tracking-wide text-foreground-500">{d}</p>
          {list.length ? list.map((s) => { const t = s.trainerId || trainer, r = s.roomId || room;
            return <div key={s.startTime} className="mb-1 rounded-md border border-emerald-300 bg-emerald-50 p-1.5">
              <b className="block text-foreground-900">{clock(s.startTime)}–{clock(s.endTime)}</b>
              <span className="block truncate text-foreground-800" title={names[t ?? ""]}><i className="ri-user-star-line mr-0.5" aria-hidden="true" />{t ? names[t] ?? "Trainer" : "No trainer"}</span>
              <span className="block truncate text-foreground-800" title={names[r ?? ""]}><i className="ri-door-open-line mr-0.5" aria-hidden="true" />{r ? names[r] ?? "Room" : "No room"}</span>
            </div>; }) : <p className="rounded-md border border-dashed border-background-200 py-3 text-center text-foreground-400">No class</p>}
        </div>; })}
    </div>
  </section>;
}

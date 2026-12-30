import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import TrainerAttendanceDialog from "@/components/timetable/TrainerAttendanceDialog";

type Row = { sessionId: string; date: string; start: string; end: string; unitCode: string; unitName: string; room: string | null; students: number; state: "new" | "draft" | "final" };
type Home = { trainer: boolean; today: Row[]; due: Row[] };

const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const todayLabel = () => new Date().toLocaleDateString("en-AU", { timeZone: rtoZone(), weekday: "long", day: "numeric", month: "long" });

/**
 * Trainer › My classes (ATTENDANCE-VIEWS, owner 2026-12-02): one line for earlier classes not finished, then today's classes with one
 * Mark button each (✓ Done once finished). Tapping opens the register. Renders nothing for staff who are not trainers or have no classes.
 */
export default function TodayClasses({ className = "" }: { className?: string }) {
  const [home, setHome] = useState<Home | null>(null);
  const [open, setOpen] = useState<Row | null>(null);
  const [showDue, setShowDue] = useState(false);
  const load = useCallback(() => {
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): the trainer's own classes, read from trainer_attendance_home.
    void supabase.rpc("trainer_attendance_home").then(({ data, error }) => { if (!error) setHome(data as Home); });
  }, []);
  useEffect(load, [load]);
  if (!home || (!home.today.length && !home.due.length)) return null;
  const row = (r: Row, past: boolean) => (
    <li key={`${r.sessionId}:${r.date}`}>
      <button type="button" onClick={() => setOpen(r)} className="flex w-full items-center gap-4 border-b border-background-100 py-3.5 text-left hover:bg-background-50">
        <span className="w-14 shrink-0 tabular-nums"><span className="block text-[15px] font-bold text-foreground-950">{past ? new Date(`${r.date}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" }) : r.start}</span>
          <span className="block text-xs text-foreground-500">{past ? `${new Date(`${r.date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short" })} ${r.start}` : r.end}</span></span>
        <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-foreground-950">{r.unitCode} {r.unitName}</span>
          <span className="block text-xs text-foreground-500">{[r.room ? `Room ${r.room}` : "", `${r.students} student${r.students === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</span></span>
        {r.state === "final" ? <span className="text-sm font-bold text-green-700"><i className="ri-check-line" aria-hidden="true" /> Done</span>
          : <span className="rounded-full bg-primary-600 px-4 py-1.5 text-sm font-bold text-white">{r.state === "draft" ? "Finish" : "Mark"}</span>}
      </button>
    </li>
  );

  return (
    <section className={`rounded-2xl border border-background-200 bg-white p-5 ${className}`} data-testid="today-classes">
      <h2 className="font-heading text-xl font-bold text-foreground-950">My classes</h2>
      <p className="text-sm text-foreground-500">{todayLabel()}</p>
      {home.due.length ? <>
        {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
        <button type="button" onClick={() => setShowDue((v) => !v)} data-testid="attendance-due"
          className="mt-3 flex w-full items-center justify-between rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-700">
          {home.due.length} earlier class{home.due.length === 1 ? "" : "es"} not finished<span>{showDue ? "Hide" : "Finish ›"}</span></button>
        {showDue ? <ul>{home.due.map((r) => row(r, true))}</ul> : null}
      </> : null}
      {home.today.length ? <ul className="mt-1">{home.today.map((r) => row(r, false))}</ul> : <p className="mt-3 text-sm text-foreground-500">No classes today.</p>}
      {/* // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): attendance screens by intake, batch and unit batch; fixed, no configurable value. */}
      {open ? <TrainerAttendanceDialog sessionId={open.sessionId} title={`${open.unitCode} · ${open.date === home.today[0]?.date ? "today" : dayLabel(open.date)} ${open.start}`}
        onSaved={load} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

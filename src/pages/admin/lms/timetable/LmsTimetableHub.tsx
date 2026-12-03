// LMS > Timetable: Today strip + one calendar of every class (filter by course, intake, trainer, room or student). Classes are created in
// Timetable › Create timetable. TIMETABLE-TIDY (owner 2026-11-28: "tons of garbage calendars"): the Trainers, Rooms, Students and
// Intakes timeline tabs are gone (trainers', rooms' and students' weeks stay in Bookings › Availability; old ?view= links open the calendar).
import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/pages/admin/components/ui";
import { rto, timeRange, todayIso } from "@/pages/admin/lib/rto";
import ClassCalendar, { ClassDetails } from "./ClassCalendar";
import { courseColour, loadCalendar, loadPeople, trainerNames, type CalClass, type CalPeople } from "./calendarData";

export default function LmsTimetableHub() {
  const [me, setMe] = useState<{ rtoManager: boolean; admin: boolean } | null>(null);
  const [people, setPeople] = useState<CalPeople | null>(null);
  const [today, setToday] = useState<CalClass[] | null>(null);
  const [open, setOpen] = useState<CalClass | null>(null);
  const [reload, setReload] = useState(0);
  const allowed = !!me && (me.admin || me.rtoManager);

  useEffect(() => { rto<{ rtoManager: boolean; admin: boolean }>("me").then(setMe).catch(() => setMe({ rtoManager: false, admin: false })); }, []);
  useEffect(() => {
    if (!allowed) return;
    loadPeople().then(setPeople).catch(() => setPeople(null));
    loadCalendar(todayIso(), todayIso()).then(setToday).catch(() => setToday([]));
  }, [allowed, reload]);

  const strip = useMemo(() => {
    const list = today ?? [];
    const now = new Date().toTimeString().slice(0, 5);
    return [
      { label: "Classes today", value: list.length },
      { label: "Trainers teaching", value: new Set(list.flatMap((c) => c.trainers.map((t) => t.id))).size },
      { label: "Rooms in use", value: new Set(list.map((c) => c.roomId).filter(Boolean)).size },
      { label: "Students in class", value: list.reduce((s, c) => s + c.students, 0) },
      { label: "Waiting for attendance", value: list.filter((c) => c.end <= now && c.attendance !== "final").length, warn: true },
    ];
  }, [today]);

  if (me && !allowed) return <div><PageHeader title="Timetable" /><p className="text-sm text-foreground-600">The timetable is for Admins and RTO Managers.</p></div>;

  return (
    <div className="space-y-4">
      <PageHeader title="Timetable & attendance" description="Today's classes and their registers, then every class across courses and cohorts: who teaches, who studies, which room, and when." />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="Today">
        {strip.map((s) => (
          <div key={s.label} className={`rounded-card border px-3 py-2 ${s.warn && s.value ? "border-amber-300 bg-amber-50" : "border-background-200 bg-background-50"}`}>
            <p className="text-xs text-foreground-500">{s.label}</p>
            <p className={`font-heading text-2xl font-bold ${s.warn && s.value ? "text-amber-800" : "text-foreground-950"}`}>{today ? s.value : "…"}</p>
          </div>
        ))}
      </div>
      {today && today.length ? (
        <section className="rounded-lg border border-background-200 bg-background-50 p-3" aria-label="Today's classes" data-testid="admin-today-classes">
          <h3 className="mb-2 text-sm font-semibold text-foreground-900">Today's classes</h3>
          <ul className="divide-y divide-background-200">
            {today.map((c) => {
              // rule-policy: technical register-badge Shows the stored register state of today's classes; marking stays with the attendance functions.
              const due = c.end <= new Date().toTimeString().slice(0, 5) && c.attendance !== "final" && c.status !== "cancelled";
              return (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <button type="button" onClick={() => setOpen(c)} className="flex min-w-0 items-center gap-2 text-left">
                    <span className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-semibold ${courseColour(c.courseId)}`}>{timeRange(c.start, c.end)}</span>
                    <span className="min-w-0 truncate text-sm"><span className="font-semibold text-foreground-950">{c.courseCode} {c.batch}</span>
                      <span className="text-foreground-600"> · {c.unitCode ?? "No unit"} · {c.room ?? "No room"} · {trainerNames(c)} · {c.students} student{c.students === 1 ? "" : "s"}</span></span>
                  </button>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${c.status === "cancelled" ? "bg-background-200 text-foreground-600" : c.attendance === "final" ? "bg-green-100 text-green-800" : due ? "bg-amber-100 text-amber-800" : "bg-background-200 text-foreground-700"}`}>
                    {c.status === "cancelled" ? "Cancelled" : c.attendance === "final" ? "Register done" : c.attendance === "draft" ? "Register draft" : due ? "Register due" : "Not marked yet"}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {open ? <ClassDetails c={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); setReload((n) => n + 1); }} /> : null}
      {!me ? <LoadingState variant="table" rows={6} columns={6} label="Loading the timetable" /> : <ClassCalendar people={people} />}
    </div>
  );
}


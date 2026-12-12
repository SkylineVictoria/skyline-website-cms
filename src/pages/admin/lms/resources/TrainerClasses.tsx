// TRAINER-CLASSES-HERE (owner, 2026-12-10: "classes should open allocated classes view drawer ... so his all classes (sessions) can be
// managed from here, same in teaching and available hours"): the trainer drawer's Classes tab. The week's classes of one trainer, by day,
// each with Open batch, Reschedule / change room or trainer (RescheduleClassDialog) and Can't run (CantRunDialog); the database checks
// rooms, trainers, students, holidays and unit dates as everywhere else.
// rule-policy: technical trainer-classes-here 2026-12-10 owner (TRAINER-CLASSES-HERE): display of resource_calendar classes and existing actions; no configurable value.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { todayIso } from "@/pages/admin/lib/rto";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import CantRunDialog from "@/pages/admin/components/rto/CantRunDialog";
import { KIND_STYLE, Meter, classHours, clock, dayName, fmtH, nowTime, type WeekClass } from "./kit";

const btn = "inline-flex items-center gap-1 rounded-lg border border-background-300 bg-white px-2 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100";

export default function TrainerClasses({ classes, available, weekLabel, canEdit, onShift, onSetHours, onChanged, onAssign, onTakeOff }: {
  classes: WeekClass[]; available: number; weekLabel: string; canEdit: boolean; onShift: (n: number) => void; onSetHours: () => void; onChanged: (message: string) => void;
  /** TRAINER-ALL-HERE: give the trainer a class / take them off one (AssignClassDialog) */ onAssign?: () => void; onTakeOff?: (c: WeekClass) => void;
}) {
  const navigate = useNavigate();
  const [moving, setMoving] = useState("");
  const [cantRun, setCantRun] = useState("");
  const today = todayIso(), now = nowTime();
  const list = [...classes].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  // rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): busy means busy, nothing is shared or tentative; display only, no configurable value.
  const teaching = list.reduce((s, c) => s + classHours(c), 0);
  const days = [...new Set(list.map((c) => c.date))];
  const upcoming = (c: WeekClass) => c.date > today || (c.date === today && c.start > now);

  return <div className="space-y-3" data-testid="trainer-classes">
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center rounded-lg border border-background-300 bg-white text-sm">
        <button type="button" aria-label="Previous week" onClick={() => onShift(-1)} className="grid h-8 w-8 place-items-center"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
        <span className="px-1 text-xs font-semibold">{weekLabel}</span>
        <button type="button" aria-label="Next week" onClick={() => onShift(1)} className="grid h-8 w-8 place-items-center"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
      </div>
      {canEdit && onAssign ? <button type="button" className={`${btn} ml-auto`} onClick={onAssign} data-testid="trainer-assign-class"><i className="ri-add-circle-line" aria-hidden="true" />Assign a class</button> : null}
      {/* // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value. */}
      {canEdit ? <button type="button" className={`${btn} ${onAssign ? "" : "ml-auto"}`} onClick={onSetHours}><i className="ri-time-line" aria-hidden="true" />Set available hours</button> : null}
    </div>
    <dl className="grid grid-cols-3 gap-2 text-center" data-testid="trainer-classes-summary">
      <div className="rounded-xl border border-background-200 bg-white p-2"><dt className="text-[11px] font-semibold uppercase text-foreground-500">Classes</dt><dd className="text-lg font-bold tabular-nums">{list.length}</dd></div>
      <div className="rounded-xl border border-background-200 bg-white p-2"><dt className="text-[11px] font-semibold uppercase text-foreground-500">Teaching</dt><dd className={`text-lg font-bold tabular-nums ${available && teaching > available ? "text-red-700" : ""}`}>{fmtH(teaching)}</dd></div>
      <div className="rounded-xl border border-background-200 bg-white p-2"><dt className="text-[11px] font-semibold uppercase text-foreground-500">Available</dt><dd className="text-lg font-bold tabular-nums">{available ? fmtH(available) : "No hours"}</dd></div>
    </dl>
    <Meter value={teaching} max={available} tone="auto" />
    {!list.length ? <p className="rounded-xl border border-dashed border-background-300 px-3 py-6 text-center text-sm text-foreground-600">No classes allocated in this week.</p>
      : days.map((d) => <section key={d} aria-label={dayName(d)}>
        <h3 className={`mb-1.5 text-sm font-bold ${d === today ? "text-primary-700" : "text-foreground-900"}`}>{dayName(d)}{d === today ? " · today" : ""}</h3>
        <ul className="space-y-1.5">{list.filter((c) => c.date === d).map((c) => <li key={c.id} className="rounded-xl border border-background-200 bg-white p-2.5" data-testid="trainer-class">
          <div className="flex flex-wrap items-start gap-2">
            <span className="w-24 shrink-0 text-xs font-semibold tabular-nums text-foreground-700">{clock(c.start)}–{clock(c.end)}<br /><span className="font-normal text-foreground-500">{fmtH(classHours(c))}</span></span>
            <span className="min-w-0 flex-1">
              <b className="block truncate text-foreground-950">{c.unitCode ?? c.courseCode}{c.unitName ? ` · ${c.unitName}` : ""}</b>
              <span className="block truncate text-xs text-foreground-600">{c.cohortName ?? c.batch} · {c.room ?? "No room"} · {c.students} student{c.students === 1 ? "" : "s"}</span>
              <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${KIND_STYLE[c.kind].chip}`}>{KIND_STYLE[c.kind].label}</span>
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {c.cohortId ? <button type="button" className={btn} onClick={() => navigate(`/admin/lms/batch/${c.cohortId}?tab=classes&class=${c.id}`)}><i className="ri-group-line" aria-hidden="true" />Open batch</button> : null}
            {canEdit && upcoming(c) ? <>
              <button type="button" className={btn} onClick={() => setMoving(c.id)} data-testid="trainer-class-reschedule"><i className="ri-calendar-event-line" aria-hidden="true" />Reschedule / change trainer or room</button>
              {onTakeOff ? <button type="button" className={btn} onClick={() => onTakeOff(c)} data-testid="trainer-class-take-off"><i className="ri-user-unfollow-line" aria-hidden="true" />Take off this class</button> : null}
              <button type="button" className={btn} onClick={() => setCantRun(c.id)}><i className="ri-close-circle-line" aria-hidden="true" />Can&rsquo;t run</button></> : null}
          </div>
        </li>)}</ul>
      </section>)}
    {moving ? <RescheduleClassDialog sessionId={moving} onClose={() => setMoving("")} onDone={(m) => { setMoving(""); onChanged(m); }} /> : null}
    {cantRun ? <CantRunDialog sessionId={cantRun} onClose={() => setCantRun("")} onDone={(m) => { setCantRun(""); onChanged(m); }} /> : null}
  </div>;
}

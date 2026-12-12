// QUICK-CALENDARS (owner, 2026-12-01: "after this screen in the wizard, or when creating the master calendar, show one screen telling the user
// we are creating the master calendars for CoE and VoE and the PreReq CoE and VoE; we need a start date and how many cycles; the calendar then
// repeats automatically, so the user only inputs 2 values"). One step: the start date (a Monday) and the cycles; it saves the CoE master
// calendar (units in the course order, your RTO hours / 20 a week) with its cycles and the VoE master calendar (automatic allocation, same start,
// same cycles). The CoE and VoE PreReq calendars follow those cycles by themselves (a run of the prerequisite units at each cycle's start).
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import { supabase } from "@/pages/admin/lib/supabase";
import { rtoFlow, shortDate, type LocationRooms } from "@/pages/admin/lib/rto";
import { CyclesUnavailable, MAX_YEARS, cyclesCall, maxCyclesFor as cyclesThatFit, planTill, rollCourseIntakes } from "@/pages/admin/lib/masterCycles";
import { VOE_MAX_HOURS, VOE_MAX_UNITS, voeLayout, type VoeUnit } from "@/pages/admin/lib/masterDates";
import { OFF_LABELS, OFF_PANE, prereqFill, masterWeekCall, sessionsOf, weekFromSessions, weeklyTarget, type MasterCalendar, type MasterWeekSet } from "@/pages/admin/lib/masterWeek";
import { autoWeek, sessionsOverlap, timesOnlyAvailability, toMin, useWeekAvailability, type Reserved, type WeekRow } from "@/pages/admin/lib/weekClasses";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import WeekPickDialog from "@/pages/admin/lms/WeekPickDialog";
import UnitSchedulePanel from "@/pages/admin/lms/UnitSchedulePanel";
import BreaksStep from "@/pages/admin/lms/HolidaysStep";

type MasterRow = { unitId: string; code: string; hours: number | null; weeks: number; prerequisites: string[] };
type Break = { label: string; startDate: string; endDate: string };
const addDay = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

interface Props {
  course: { id: string; code: string };
  stepLabel?: string;
  onDone: () => void;
  /** Set the calendars unit by unit: the start date and cycles picked here go with it. */
  onDetailed: (start: string, cycles: number) => void;
  /** SCHEDULE-LAST (owner 2026-12-09: "only weekly CoE and VoE here, the unit schedule at the last"): Weekly timetables, Holidays, then the
   *  Unit schedule with Finish; its Change buttons open a master calendar through this, which comes back to the Unit schedule. */
  onChangeCalendar?: (cal: string) => void;
  /** Open on the Unit schedule (back from a master calendar). */
  startOnSchedule?: boolean;
  backStep?: { label: string; onClick: () => void };
  /** SAVE-LATER (owner 2026-12-02: "each screen: save and finish later"): saves what this screen holds and leaves the wizard; Continue setup comes back. */
  later?: () => void;
  onClose: () => void;
  /** QUICK-REMEMBER (owner, 2026-12-01: "we already picked the start date and cycles, we can't insert them once more"): what was picked
   *  last time (shown again), and each change (kept by the wizard for the Master CoE calendar). */
  picked?: { start: string; cycles: number };
  onPick?: (start: string, cycles: number) => void;
  /** UNIT-SCHEDULE: open one calendar's editor to change its unit dates (the CoE master goes through onDetailed). */
  onOpenCalendar?: (cal: MasterCalendar) => void;
  /** FIX-CLASHES (owner 2026-12-08): why Finish was refused (rooms / trainers already booked), listed above the weekly timetables. */
  clashes?: string[];
}

// CALENDARS-ONE-SCREEN (owner, 2026-12-03: "the calendar wizard takes long: one screen asking the start date and cycles, and on the same page
// the weekly timetables of CoE, PreReq CoE, VoE and PreReq VoE, with AI"): each weekly timetable is the session grid (one open at a time),
// filled by hand or by AI (free rooms and trainers from Bookings, not clashing with the other three), checked on the week's hours only.
// rule-policy: technical calendars-one-screen 2026-12-03 owner (CALENDARS-ONE-SCREEN): the four weekly timetables on the calendars step; no configurable value.
const WEEK_CALS: { cal: MasterCalendar; name: string; pre: boolean }[] = [
  { cal: "coe", name: "Weekly CoE timetable", pre: false }, { cal: "coe_prereq", name: "Weekly CoE PreReq timetable", pre: true },
  { cal: "voe", name: "Weekly VoE timetable", pre: false }, { cal: "voe_prereq", name: "Weekly VoE PreReq timetable", pre: true },
];
const isVoeCal = (cal: MasterCalendar) => cal === "voe" || cal === "voe_prereq";
const weekHrs = (w: WeekRow[]) => w.reduce((n, x) => n + (x.start && x.end && x.end > x.start ? (toMin(x.end) - toMin(x.start)) / 60 : 0), 0);
// WEEK-FULL-NO-ADD: a session just added is cut to what the week still has room for.
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const trimAdded = (prev: WeekRow[], next: WeekRow[], room: number): WeekRow[] => {
  if (next.length !== prev.length + 1) return next;
  const extra = Math.round((weekHrs(next) - room) * 60);
  const i = next.findIndex((r) => !prev.includes(r));
  const r = next[i];
  if (extra <= 0 || !r?.start || !r.end || toMin(r.end) - extra <= toMin(r.start)) return next;
  return next.map((x, j) => (j === i ? { ...x, end: clock(toMin(r.end) - extra) } : x));
};
const fmtH = (h: number) => (Math.round(h * 100) / 100).toString();
/** The week's hours against its calendar: CoE exactly 20, VoE exactly 40 (Business Rules lms.coe / voe_weekly_study_hours; WEEK-HOURS-EXACT). */
// rule-policy: technical week-hours-exact 2026-12-03 owner (WEEK-HOURS-EXACT): a CoE week (Regular and PreReq) is exactly lms.coe_weekly_study_hours (20) h, a VoE week exactly lms.voe_weekly_study_hours (40) h; no value of its own.
// PICK-ROOM-TRAINER (owner 2026-12-08: "select room and trainer with validation"): every session needs a room and a trainer before the
// calendars are made; `missing` counts the sessions without one.
// rule-policy: technical pick-room-trainer 2026-12-08 owner (PICK-ROOM-TRAINER): a session without a room or trainer holds Create back; no configurable value.
/** PREREQ-SAME-ROOM: the regular calendar of each PreReq calendar. */
const REGULAR_OF: Partial<Record<MasterCalendar, MasterCalendar>> = { coe_prereq: "coe", voe_prereq: "voe" };
// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): the weekly timetables take days, times and type only; rooms and trainers are given when
// students join the batch, so no session is missing one here.
const NONE_MISSING = 0;
/** RESOURCES-FOLLOW-STUDENTS: a week laid out by Fill with AI or Pick the week keeps its days and times only. */
const timesOf = (w: WeekRow[]) => w.map((x) => ({ ...x, roomId: "", trainerId: "" }));
// COE-VOE-APART (owner 2026-12-12: "For coe and voe when ai is picking time don't use same time for coe and for voe"): Fill with AI and an
// empty card at Finish lay a week out only at times the other weekly timetable does not use.
// rule-policy: technical coe-voe-apart 2026-12-12 owner (COE-VOE-APART): AI never puts the CoE and VoE weeks at the same times; no configurable value.
const asAvoid = (list: Reserved[]): WeekRow[] => list.map((x) => ({ weekday: x.weekday, start: x.start, end: x.end, type: "theory", roomId: "", trainerId: "" }));
// rule-policy: technical coe-voe-apart 2026-12-12 owner (COE-VOE-APART): AI never puts the CoE and VoE weeks at the same times; no configurable value.
const aiTimesWeek = (cal: MasterCalendar, avoid: WeekRow[]): WeekRow[] =>
  timesOf(autoWeek(timesOnlyAvailability({} as Parameters<typeof timesOnlyAvailability>[0], [], avoid), weeklyTarget(cal)));
const weekCheck = (cal: MasterCalendar, w: WeekRow[]) => {
  const h = weekHrs(w), target = weeklyTarget(cal);
  const missing = NONE_MISSING;
  if (!w.length) return { h, target, ok: false, block: false, missing };
  const ok = Math.abs(h - target) < 0.01;
  return { h, target, ok, block: !ok || missing > 0, missing };
};

function WeekCard({ cal, name, rows, onChange, open, onToggle, from, reserved, fillNow, onFilled, disabled, courseId, regular = [] }: {
  cal: MasterCalendar; name: string; rows: WeekRow[]; onChange: (w: WeekRow[]) => void; open: boolean; onToggle: () => void;
  from: string; reserved: Reserved[]; fillNow: boolean; onFilled: () => void; disabled: boolean; courseId: string;
  /** PREREQ-SAME-ROOM: the regular week of a PreReq week (its rooms and trainers are tried first, at other times). */ regular?: WeekRow[];
}) {
  const bookings = useWeekAvailability(rows, from, "", reserved);
  const av = timesOnlyAvailability(bookings, rows);
  const chk = weekCheck(cal, rows);
  // WEEK-HOURS-CAP (owner 2026-12-08): a change that takes the week over its hours (CoE 20, VoE 40) is refused, not just flagged; a change
  // that brings an over-long week down is always allowed.
  const [capMsg, setCapMsg] = useState("");
  const change = (raw: WeekRow[]) => {
    const next = trimAdded(rows, raw, chk.target);
    const h = weekHrs(next);
    if (h > chk.target + 0.01 && h > chk.h + 0.01) {
      setCapMsg(`A ${isVoeCal(cal) ? "VoE" : "CoE"} week can have at most ${fmtH(chk.target)} h. That change would make it ${fmtH(h)} h, so it was not made.`);
      return;
    }
    setCapMsg("");
    onChange(next);
  };
  // RESOURCES-FOLLOW-STUDENTS: Fill with AI lays out the week's hours (a PreReq week around its regular week's times).
  const prereq = cal === "coe_prereq" || cal === "voe_prereq";
  // COE-VOE-APART: a Regular week is laid out around the other Regular week's times (reserved).
  // rule-policy: technical coe-voe-apart 2026-12-12 owner (COE-VOE-APART): AI never puts the CoE and VoE weeks at the same times; no configurable value.
  const aiWeek = () => timesOf(prereq ? prereqFill(timesOnlyAvailability(bookings, [], regular), regular, chk.target) : autoWeek(timesOnlyAvailability(bookings, rows, asAvoid(reserved)), chk.target));
  const fill = () => { onChange(aiWeek()); };
  const leftMin = Math.max(0, Math.round((chk.target - chk.h) * 60));
  const fullNote = leftMin <= 0 ? `This week already has its ${fmtH(chk.target)} h. Shorten or remove a session to add another.` : "";
  const [picking, setPicking] = useState(false);
  useEffect(() => { if (fillNow && av.loaded) { onChange(aiWeek()); onFilled(); } },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when this card's turn in "Fill all four" comes and Bookings are read
    [fillNow, av.loaded]);
  return <section className="rounded-xl border border-background-200 bg-white" data-testid={`week-card-${cal}`}>
    <header className="flex flex-wrap items-center gap-2 px-3 py-2.5">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <i className={(open ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line") + " text-lg text-foreground-500"} aria-hidden="true" />
        <span className="min-w-0"><span className="block font-semibold text-foreground-950">{name}</span>
          <span className="block text-xs text-foreground-500">{isVoeCal(cal) ? `VoE · ${fmtH(chk.target)} h a week` : `CoE · ${fmtH(chk.target)} h a week`} · {rows.length} session{rows.length === 1 ? "" : "s"}</span></span>
      </button>
      <span className={"rounded-full px-2.5 py-1 text-xs font-bold " + (!rows.length ? "bg-background-100 text-foreground-500" : chk.block ? "bg-red-100 text-red-800" : chk.ok ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900")}>
        {!rows.length ? "Not set" : chk.ok && chk.missing ? `${fmtH(chk.h)} h · ${chk.missing} to finish` : chk.ok ? `${fmtH(chk.h)} h ✓` : `${fmtH(chk.h)} h of ${fmtH(chk.target)}`}</span>
      <button type="button" disabled={disabled || !av.loaded} onClick={fill} title="Lay out the week's hours"
        className="inline-flex items-center gap-1 rounded-md border border-primary-300 bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-800 hover:bg-primary-100 disabled:opacity-50"><i className="ri-magic-line" aria-hidden="true" />Fill with AI</button>
      {/* PICK-THE-WEEK (owner 2026-12-08): pick the week's hours in a popup, free blocks only. */}
      <button type="button" disabled={disabled || !from} onClick={() => setPicking(true)} data-testid={`week-pick-open-${cal}`} title={from ? `Lay out the week's hours: pick the ${fmtH(chk.target)} h` : "Pick the start date first"}
        className="inline-flex items-center gap-1 rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"><i className="ri-calendar-check-line" aria-hidden="true" />Pick the week ({fmtH(chk.target)} h)</button>
    </header>
    {picking ? <WeekPickDialog av={av} target={chk.target} kindLabel={isVoeCal(cal) ? "VoE" : "CoE"} current={rows} course={{ courseId }} timesOnly onClose={() => setPicking(false)}
      onUse={(next) => { setCapMsg(""); onChange(timesOf(next)); setPicking(false); if (!open) onToggle(); }} /> : null}
    {open ? <div className="border-t border-background-200 p-2.5">
      {!rows.length ? <p className="mb-2 rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900">Empty: tap + on a day, or <b>Fill with AI</b>. Left empty, AI fills it at Finish, at times the other weekly timetable does not use.</p> : null}
      {chk.block && !chk.ok ? <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">A {isVoeCal(cal) ? "VoE" : "CoE"} week is {fmtH(chk.target)} h: this one has {fmtH(chk.h)} h. {chk.h > chk.target ? "Shorten or remove" : "Lengthen or add"} a session to save.</p> : null}
      {rows.length && chk.missing ? <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800" data-testid={`week-missing-${cal}`}>{chk.missing} session{chk.missing === 1 ? " has" : "s have"} no room or trainer yet. Tap a session marked in red and pick them.</p> : null}
      {capMsg ? <p role="alert" className="mb-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid={`week-cap-${cal}`}>{capMsg}</p> : null}
      {/* WEEK-FULL-NO-ADD: a full week shows + as off, with the reason; a new session is cut to fit. */}
      <WeekClassesTable week={rows} onChange={change} av={av} autoFit={false} readOnly={disabled} course={{ courseId }} noAdd={fullNote} timesOnly />
    </div> : null}
  </section>;
}

export default function QuickCalendarsSetup({ course, stepLabel, onDone, onDetailed, backStep, onClose, picked, onPick , later, onOpenCalendar, clashes = [], onChangeCalendar, startOnSchedule }: Props) {
  const [start, setStart] = useState(picked?.start ?? "");
  const [cycles, setCycles] = useState(picked?.cycles ?? 10);
  useEffect(() => { onPick?.(start, cycles); }, [start, cycles, onPick]);
  const [breaks, setBreaks] = useState<Break[]>([]);
  const [prereq, setPrereq] = useState<{ code: string }[] | null>(null);
  // PREREQ-REQUIRED (owner 2026-12-10: "if training.gov.au says prereq, we must finish the prereq; we can't give this option to the user"):
  // the "No PreReq batch" switch (PREREQ-BATCH-OFF) is gone; a course whose units list a prerequisite always has its PreReq batch.
  const [busy, setBusy] = useState("");
  // BUSY-COVER: the Holidays pane's own work (reading Victoria, saving or removing a holiday) covers the step too.
  const [holidaysBusy, setHolidaysBusy] = useState("");
  // HOLIDAYS-STEP (owner 2026-12-08): after the weekly timetables, a clean step for the course's holidays; the calendars are rebuilt around
  // any change before the batches are made.
  const [pane, setPane] = useState<"main" | typeof OFF_PANE | "schedule">(startOnSchedule ? "schedule" : "main");
  const [offChanged, setOffChanged] = useState(false);
  // CALENDARS-ONE-SCREEN: the four weekly timetables (saved ones, else empty) and what each calendar already keeps (units' own, changed days).
  const [weeks, setWeeks] = useState<Partial<Record<MasterCalendar, WeekRow[]>>>({});
  const [weekSets, setWeekSets] = useState<Partial<Record<MasterCalendar, MasterWeekSet>>>({});
  const [weeksDirty, setWeeksDirty] = useState(false);
  const [openCal, setOpenCal] = useState<MasterCalendar | "">(""); // WEEKS-FOLDED (owner 2026-12-09): both weekly cards start folded
  const [fillQueue, setFillQueue] = useState<MasterCalendar[]>([]);
  // rule-policy: technical ai-fills-by-default 2026-12-12 owner (AI-FILLS-BY-DEFAULT): empty weekly timetables are filled by AI once; no configurable value.
  const [weeksLoaded, setWeeksLoaded] = useState(false);
  const autoFilled = useRef(false);
  // A timetable whose Bookings cannot be read (no rooms or trainers yet) does not hold "Fill all" up for ever.
  useEffect(() => { if (!fillQueue.length) return; const t = window.setTimeout(() => setFillQueue([]), 20000); return () => window.clearTimeout(t); }, [fillQueue]);
  useEffect(() => {
    let live = true;
    void Promise.all(WEEK_CALS.map((c) => masterWeekCall("get", { courseId: course.id, calendar: c.cal }).catch(() => null))).then((sets) => {
      if (!live) return;
      setWeekSets(Object.fromEntries(WEEK_CALS.map((c, i) => [c.cal, sets[i] ?? undefined])));
      setWeeks(Object.fromEntries(WEEK_CALS.map((c, i) => [c.cal, sets[i]?.week ? sessionsOf(sets[i]!.week!).map((x) => ({ ...x })) : []])));
      setWeeksLoaded(true);
    });
    return () => { live = false; };
  }, [course.id]);
  const [error, setError] = useState("");
  const [cyclesFitNote, setCyclesNote] = useState("");
  const [result, setResult] = useState<{ coeEnd: string; voeEnd: string } | null>(null);
  // KEEP-START-EDITABLE (owner 2026-12-09: "the edit window came and was lost; it has to stay, we want the user to edit"): the start date
  // and cycles the calendars were made with; changing either shows Update the calendars.
  const [made, setMade] = useState<{ start: string; cycles: number } | null>(null);
  const [rows, setRows] = useState<MasterRow[]>([]);
  // CYCLES-LIMIT (owner, 2026-12-01: "display the max cycles allowed for the start date and when the calendar will end, so the start date can be
  // changed"): one CoE cycle's end for the start on screen (preview, nothing saved), the cycles that fit in lms.master_plan_max_years, and the
  // CoE and VoE calendars' last day for the cycles chosen.
  const [cycleEnd, setCycleEnd] = useState<string | null>(null);
  useEffect(() => {
    if (!start || !rows.length) { setCycleEnd(null); return; }
    let live = true;
    // rule-policy: technical master-plan-years The quick master calendar screen works out cycles and end dates as the master calendar editors do.
    void supabase.rpc("rto_master_timetable", { p_action: "preview", p_data: { courseId: course.id, startDate: start, rows: rows.map((r) => ({ unitId: r.unitId, weeks: r.weeks })) } })
      .then(({ data }) => { if (live) setCycleEnd(((data as { endDate?: string | null } | null)?.endDate) ?? null); });
    return () => { live = false; };
  }, [start, rows, course.id]);

  useEffect(() => {
    let live = true;
    void Promise.all([
      supabase.from("academic_breaks").select("label,start_date,end_date").or(`course_id.is.null,course_id.eq.${course.id}`).order("start_date"),
      supabase.rpc("course_prereq_units", { p_course: course.id }),
      supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: course.id } }),
    ]).then(([b, p, m]) => {
      if (!live) return;
      setBreaks(((b.data ?? []) as { label: string; start_date: string; end_date: string }[]).map((x) => ({ label: x.label, startDate: x.start_date, endDate: x.end_date })));
      setPrereq(((p.data ?? []) as { code: string }[]));
      setRows(((m.data as { rows?: MasterRow[] } | null)?.rows) ?? []);
      // Calendars already created (Back from the CoE batch): shown as created, with Next.
      const got = m.data as { saved?: boolean; startDate?: string | null } | null;
      if (got?.saved && got.startDate) {
        const savedStart = got.startDate;
        void Promise.all([
          supabase.rpc("master_last_end", { p_course: course.id, p_calendar: "coe" }),
          supabase.rpc("master_last_end", { p_course: course.id, p_calendar: "voe" }),
          cyclesCall("get", { courseId: course.id }).then((x) => x.cyclesPlanned || 0).catch(() => 0),
        ]).then(([c, v, n]) => { if (live && v.data) { setStart(savedStart); if (n) setCycles(n); setMade({ start: savedStart, cycles: n || 0 }); setResult({ coeEnd: (c.data as string | null) ?? "", voeEnd: (v.data as string | null) ?? "" }); } });
      }
    });
    return () => { live = false; };
  }, [course.id]);

  const notMonday = !!start && new Date(start + "T00:00:00Z").getUTCDay() !== 1;
  // rule-policy: technical master-plan-years One cycle's length from the start shown, as the master calendar editor works it out.
  const { cycleDays: cycleLength, till: coeTill } = planTill(start, cycleEnd, cycles);
  const cycleCap = cycleLength > 0 ? Math.min(60, cyclesThatFit(cycleLength)) : 60;
  const badCycles = !Number.isInteger(cycles) || cycles < 1 || cycles > cycleCap;
  const cyclesNote = start && cycleLength > 0 ? " for this start date" : "";
  // rule-policy: technical master-plan-years The cycles allowed are those that fit in lms.master_plan_max_years from the start date (as the master calendar editor).
  // rule-policy: technical master-plan-years Explains how many cycles fit in lms.master_plan_max_years from the start date shown.
  const fitText = `From ${start ? shortDate(start) : "—"}: one CoE cycle is about ${Math.round(cycleLength / 7)} weeks (to ${cycleEnd ? shortDate(cycleEnd) : "—"}), so up to ${cycleCap} cycles fit in ${MAX_YEARS} years.`;
  const showFit = !!start && cycleLength > 0;
  // CYCLES-FILL (owner, 2026-12-01: "must be filled with the max cycles the system can take for the start date"): a start date fills the cycles
  // with the most that fit; staff can lower it.
  useEffect(() => { if (showFit && !made) setCycles(cycleCap); }, [showFit, cycleCap, made]);
  const cyclesProblem = badCycles ? `Choose between 1 and ${cycleCap} cycles${cyclesNote}.` : "";
  const isBreakDay = useMemo(() => (d: string) => breaks.some((b) => d >= b.startDate && d <= b.endDate), [breaks]);
  /** The VoE calendar's last day for the start and cycles on screen (automatic allocation, as it will be saved). */
  const voeTill = useMemo(() => {
    if (!start || !rows.length || badCycles) return "";
    // rule-policy: technical master-plan-years The quick master calendar screen works out cycles and end dates as the master calendar editors do.
    const rate = VOE_MAX_HOURS / Math.max(1, VOE_MAX_UNITS);
    // rule-policy: technical master-plan-years The quick master calendar screen works out cycles and end dates as the master calendar editors do.
    const units: VoeUnit[] = rows.filter((r) => (r.hours ?? 0) > 0).map((r) => ({ unitId: r.unitId, code: r.code, hours: r.hours ?? 0, rate, prerequisites: r.prerequisites ?? [] }));
    let from = start, end = "";
    for (let k = 1; k <= cycles; k++) {
      end = voeLayout(units, from, isBreakDay, "automatic").rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
      if (!end) break;
      from = addDay(end, 1);
    }
    return end;
  }, [start, rows, cycles, badCycles, isBreakDay]);

  const pairRows = (cal: MasterCalendar): WeekRow[] => { const r = REGULAR_OF[cal]; return r ? weeks[r] ?? [] : []; };
  // PREREQ-FOLLOWS-REGULAR (owner 2026-12-12: "coe pre req and coe weekly prereq must follow coe weekly calender and voe master calender"):
  // the PreReq weeks are not set here: the database gives each PreReq week its Regular week (days, times and type) when that is saved.
  // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
  const shownCals = WEEK_CALS.filter((c) => !c.pre);
  const hasPrereq = !!prereq?.length;
  // AI-FILLS-BY-DEFAULT (owner 2026-12-12: "Default let ai selected values, admin can change it but let ai fill it up"): when the step opens,
  // every weekly timetable not saved yet is laid out by Fill with AI (once, after the start date is known); staff change it as they like.
  // rule-policy: technical ai-fills-by-default 2026-12-12 owner (AI-FILLS-BY-DEFAULT): empty weekly timetables are filled by AI once; no configurable value.
  useEffect(() => {
    if (autoFilled.current || !weeksLoaded || !start || fillQueue.length) return;
    autoFilled.current = true;
    const empty = shownCals.filter((c) => !(weeks[c.cal] ?? []).length).map((c) => c.cal);
    if (empty.length) setFillQueue(empty);
  }, [weeksLoaded, start, fillQueue.length, shownCals, weeks]);
  // WEEKLY-IS-BATCH-WEEK (owner 2026-12-08): the weekly timetables are the batch weeks, so this step finishes the setup.
  const changed = weeksDirty;
  const listKey = result ? [result.coeEnd, result.voeEnd].join("|") : "";
  const finishLabel = changed ? "Save and finish: make the course ready" : "Finish: make the course ready";
  const stale = !!made && (made.start !== start || (made.cycles > 0 && made.cycles !== cycles));
  const weekBlock = shownCals.some((c) => weekCheck(c.cal, weeks[c.cal] ?? []).block);
  const weekNotes = shownCals.filter((c) => { const k = weekCheck(c.cal, weeks[c.cal] ?? []); return !(weeks[c.cal] ?? []).length || !k.ok || k.missing > 0; })
    .map((c) => { const k = weekCheck(c.cal, weeks[c.cal] ?? []); return `${c.name.replace("Weekly ", "").replace(" timetable", "")} ${!(weeks[c.cal] ?? []).length ? "not set" : !k.ok ? "hours off" : "needs rooms / trainers"}`; });
  const reservedFor = (cal: MasterCalendar): Reserved[] => shownCals.filter((c) => c.cal !== cal).flatMap((c) => (weeks[c.cal] ?? []).map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, roomId: w.roomId, trainerId: w.trainerId })));
  /** Saves every weekly timetable that has sessions (each calendar's units' own timetables and changed days kept). */
  const saveWeeks = async () => saveWeeksOf(weeks);
  const saveWeeksOf = async (weeks: Partial<Record<MasterCalendar, WeekRow[]>>) => {
    for (const c of shownCals) {
      const rows = (weeks[c.cal] ?? []).filter((w) => w.start && w.end && w.end > w.start);
      if (!rows.length) continue;
      const set = weekSets[c.cal];
      if (set?.missing) continue;
      setBusy(`Saving the ${c.name}…`);
      const saved = await masterWeekCall("save", { courseId: course.id, calendar: c.cal, week: weekFromSessions(rows), units: set?.units ?? [], days: set?.days ?? {} });
      setWeekSets((m) => ({ ...m, [c.cal]: saved }));
      // PREREQ-FOLLOWS-REGULAR (owner 2026-12-12): the PreReq weekly timetable is saved as the same days, times and types.
      const pc = c.cal === "coe" ? "coe_prereq" : c.cal === "voe" ? "voe_prereq" : null;
      if (pc && hasPrereq && !weekSets[pc]?.missing) {
        // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
        const pre = rows.map((x) => ({ ...x, roomId: "", trainerId: "" }));
        const savedPre = await masterWeekCall("save", { courseId: course.id, calendar: pc, week: weekFromSessions(pre), units: weekSets[pc]?.units ?? [], days: weekSets[pc]?.days ?? {} });
        setWeekSets((m) => ({ ...m, [pc]: savedPre }));
      }
    }
    setWeeksDirty(false);
  };
  // SAVE-LATER-WEEKS (owner 2026-12-09: "I filled the timetable and came back"): Save and finish later and the X save the weekly timetables first.
  const exitLater = later ? async () => {
    setError("");
    // AUTO-UPDATE-DATES (owner 2026-12-09: "start date and cycles always editable, no Update the calendars line"): a changed start date or
    // cycles rebuild the calendars when the step is left (Next, Save and finish later, the X).
    try { if (stale && !(await create(cycles))) return; if (weeksDirty) await saveWeeks(); later(); } catch (e) { setError(e instanceof Error ? e.message : "The weekly timetables were not saved."); } finally { setBusy(""); }
  } : undefined;
  const next = async (go: () => void = onDone) => {
    if (!weeksDirty) { go(); return; }
    setError("");
    try { await saveWeeks(); go(); } catch (e) { setError(e instanceof Error ? e.message : "The weekly timetables were not saved."); } finally { setBusy(""); }
  };
  // BATCH-AT-FIRST-STUDENT (owner 2026-12-11, replaces STAFF-BEFORE-FINISH): Finish saves the weekly timetables (days and times only) and
  // makes the course ready; no trainer or room is asked in the wizard: they are picked when a batch's first student is assigned.
  // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): no trainer or room in the wizard; no configurable value.
  const finish = async () => {
    setError("");
    try {
      // EMPTY-WEEK-IS-DEFAULT (AUR30620, 2026-12-12): a weekly timetable left empty "stays Mon–Fri" as the card says, so it is saved as that
      // default week now; before, nothing was saved and Finish stopped with "Set the CoE and VoE batch week first".
      // rule-policy: technical empty-week-is-default 2026-12-12 owner (WEEKLY-IS-BATCH-WEEK): an empty week is the card's default week; no configurable value.
      const unsaved = shownCals.filter((c) => !(weeks[c.cal] ?? []).length && !(weekSets[c.cal]?.week && sessionsOf(weekSets[c.cal]!.week!).length));
      if (unsaved.length) {
        const filled = { ...weeks };
        // COE-VOE-APART: an empty card is laid out by AI around the other weekly timetable's times (no longer Mon–Fri from 09:00 for both).
        // rule-policy: technical coe-voe-apart 2026-12-12 owner (COE-VOE-APART): AI never puts the CoE and VoE weeks at the same times; no configurable value.
        for (const c of unsaved) filled[c.cal] = aiTimesWeek(c.cal, shownCals.filter((o) => o.cal !== c.cal).flatMap((o) => filled[o.cal] ?? []));
        setWeeks(filled);
        await saveWeeksOf(filled);
      } else if (weeksDirty) await saveWeeks();
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : "The weekly timetables were not saved."); } finally { setBusy(""); }
  };

  const create = async (n: number = cycles, orderIds?: string[]) => {
    setError(""); setBusy("Creating the Master CoE calendar…");
    try {
      const got = await supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: course.id } });
      if (got.error) throw new Error(got.error.message);
      // SCHEDULE-DATES: a unit's gap / extension days (set on the Unit schedule) are kept when the calendars are made again.
      const order = ((got.data as { rows: (MasterRow & { block?: number | null; hoursWeek?: number | null; gapDays?: number; extDays?: number })[] }).rows ?? [])
        .map((r) => ({ unitId: r.unitId, weeks: r.weeks, block: r.block ?? null, hoursWeek: r.hoursWeek ?? null, gapDays: r.gapDays ?? 0, extDays: r.extDays ?? 0 }));
      // SCHEDULE-REORDER: a new unit order from the Unit schedule (units it does not list keep their place at the end).
      if (orderIds?.length) { const at = (id: string) => { const i = orderIds.indexOf(id); return i < 0 ? orderIds.length : i; }; order.sort((a, b) => at(a.unitId) - at(b.unitId)); }
      const saved = await supabase.rpc("rto_master_timetable", { p_action: "save", p_data: { courseId: course.id, startDate: start, rows: order } });
      if (saved.error) throw new Error(saved.error.message);
      const master = saved.data as { rows: MasterRow[]; endDate: string | null };
      // CYCLES-THAT-FIT (owner 2026-12-09: "only allow the most cycles you can handle"): holidays push the plan later; when the cycles asked
      // for no longer fit in the plan years, one fewer is tried until they fit (each refused try is undone by the database), and shown.
      // rule-policy: technical master-plan-years 2026-12-09 owner (CYCLES-THAT-FIT): the most cycles that fit in lms.master_plan_max_years; no configurable value.
      for (;;) {
        try { await cyclesCall("set", { courseId: course.id, cycles: n }); break; } catch (e) {
          if (e instanceof CyclesUnavailable) break;
          if (n > 1 && e instanceof Error && /too many cycles/i.test(e.message)) { n -= 1; setBusy(`Fitting the plan: trying ${n} cycles…`); continue; }
          throw e;
        }
      }
      // rule-policy: technical master-plan-years 2026-12-09 owner (CYCLES-THAT-FIT): the cycles that fit, shown; no configurable value.
      if (n !== cycles) { setCycles(n); setCyclesNote(`With these holidays ${n} cycles fit in ${MAX_YEARS} years, so the plan has ${n}.`); }

      setBusy("Creating the Master VoE calendar…");
      const isBreak = (d: string) => breaks.some((b) => d >= b.startDate && d <= b.endDate);
      const rate = VOE_MAX_HOURS / Math.max(1, VOE_MAX_UNITS);
      const units: VoeUnit[] = master.rows.filter((r) => (r.hours ?? 0) > 0).map((r) => ({ unitId: r.unitId, code: r.code, hours: r.hours ?? 0, rate, prerequisites: r.prerequisites ?? [] }));
      const all: { cycle: number; rows: ReturnType<typeof voeLayout>["rows"] }[] = [];
      let from = start;
      for (let k = 1; k <= n; k++) {
        const laid = voeLayout(units, from, isBreak, "automatic").rows;
        all.push({ cycle: k, rows: laid });
        const end = laid.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
        if (!end) break;
        from = addDay(end, 1);
      }
      const voe = await supabase.rpc("rto_voe_calendar", { p_action: "save", p_data: { courseId: course.id, method: "automatic", startDate: start, cyclesPlanned: n,
        rows: all.flatMap((c) => c.rows.map((r) => ({ unitId: r.unitId, cycle: c.cycle, rates: r.rates, startDate: r.startDate, endDate: r.endDate }))) } });
      if (voe.error) throw new Error(voe.error.message);
      await rollCourseIntakes(course.id); // BATCHES-ROLL-WITH-MASTER
      const voeEnd = all.flatMap((c) => c.rows).reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
      await saveWeeks();
      const coeEnd = (await supabase.rpc("master_last_end", { p_course: course.id, p_calendar: "coe" })).data as string | null;
      setResult({ coeEnd: coeEnd ?? master.endDate ?? "", voeEnd });
      setMade({ start, cycles: n });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "The calendars were not created.");
      return false;
    } finally { setBusy(""); }
  };

  const finishAfterBreaks = async (go: () => void = onDone) => {
    if (!offChanged) { await next(go); return; }
    setError("");
    let n = cycles;
    try { n = (await cyclesCall("get", { courseId: course.id })).cyclesPlanned || cycles; } catch { /* the cycles on screen */ }
    if (!(await create(n))) return;
    setOffChanged(false);
    go();
  };


  // FOOTER (owner, 2026-12-01: "move Back: hours to the left; the other two are fine; rename to Create Master Calendars with AI").
  const footer = <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="flex flex-wrap gap-2">{pane === "schedule" ? <Button variant="outline" icon="ri-arrow-left-line" disabled={!!busy} onClick={() => setPane(OFF_PANE)}>Back: holidays</Button>
      : pane === OFF_PANE ? <Button variant="outline" icon="ri-arrow-left-line" disabled={!!busy} onClick={() => setPane("main")}>Back: weekly timetables</Button>
      : backStep ? <Button variant="outline" icon="ri-arrow-left-line" disabled={!!busy} onClick={backStep.onClick}>{backStep.label}</Button> : null}
      {later ? <Button variant="outline" icon="ri-time-line" disabled={!!busy} onClick={() => void exitLater?.()}>Save and finish later</Button> : null}</div>
    <div className="flex flex-wrap items-center gap-3">
      {/* REVIEW-CALENDARS (owner, 2026-12-01: "after the AI screen I can't open the master calendars; allow each screen going back"). */}
      {/* CHECK-AFTER-HOLIDAYS (owner, 2026-12-09: "remove this and move it after Holidays"): once the calendars exist, the master-calendar link shows on the holidays screen only. */}
      {!result ? <button type="button" className="text-sm font-semibold text-primary-700 hover:underline disabled:opacity-50" disabled={!!busy} onClick={() => onDetailed(start, cycles)}>{result ? "Check or change them: CoE master calendar ›" : "Set the calendars unit by unit instead"}</button> : null}
      {weekNotes.length && !result ? <span className="text-xs text-amber-800">{weekNotes.join(" · ")}</span> : null}
      {/* // rule-policy: technical master-plan-years 2026-12-09 owner (CYCLES-THAT-FIT): wording only, no configurable value. */}
      {result && pane === "schedule" ? <Button icon="ri-check-line" disabled={!!busy || weekBlock} onClick={() => void finish()}>{finishLabel}</Button>
        : result && pane === OFF_PANE ? <Button icon="ri-arrow-right-line" disabled={!!busy || weekBlock} onClick={() => void finishAfterBreaks(() => setPane("schedule"))}>Next: unit schedule</Button>
        : result ? <Button icon="ri-arrow-right-line" disabled={!!busy || weekBlock || (stale && (!start || !showFit || notMonday || badCycles))} onClick={() => void (async () => { if (stale && !(await create(cycles))) return; setPane(OFF_PANE); })()}>{OFF_LABELS.next}</Button>
        : <Button icon="ri-magic-line" disabled={!!busy || !start || !showFit || notMonday || badCycles || weekBlock} onClick={() => void create()}>{busy ? "Creating…" : "Create the calendars"}</Button>}
    </div>
  </div>;

  // rule-policy: technical busy-cover 2026-12-12 owner (BUSY-COVER): a drawer that is working is covered; no configurable value.
  return <Modal open busy={busy || holidaysBusy} keepOpen closable={(!stepLabel || !!exitLater) && !busy && !holidaysBusy} title={`${stepLabel ? stepLabel + " · " : ""}${pane === OFF_PANE ? OFF_LABELS.title : pane === "schedule" ? "Unit schedule" : "Calendars"} · ${course.code}`} width={pane === OFF_PANE ? "max-w-2xl" : "max-w-5xl"} onClose={() => { if (busy) return; if (stepLabel && exitLater) void exitLater(); else onClose(); }} footer={footer}>
    {pane === "schedule" ? <div className="space-y-4">
      {result ? <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
        <p className="font-semibold">The calendars are created from {shortDate(start)}, {cycles} cycle{cycles === 1 ? "" : "s"}.</p>
        <p>Master CoE calendar until {result.coeEnd ? shortDate(result.coeEnd) : "—"} · Master VoE calendar until {result.voeEnd ? shortDate(result.voeEnd) : "—"}{prereq?.length ? " · the PreReq calendars follow them" : ""}.</p>
        <p className="mt-1 text-xs">Check every unit&rsquo;s dates and change them here if you need to, then press Finish: the course is made ready with its intakes. Its batches are made when the first student is assigned, with the trainer and room picked then.</p>
      </div> : null}
      {/* // rule-policy: technical master-plan-years 2026-12-09 owner (CYCLES-THAT-FIT): wording only, no configurable value. */}
      {cyclesFitNote ? <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{cyclesFitNote}</p> : null}
      {busy ? <p role="status" className="text-sm text-foreground-600">{busy}</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {result ? <UnitSchedulePanel courseId={course.id} reloadKey={listKey} disabled={!!busy}
        onReorder={async (ids) => { let n = cycles; try { n = (await cyclesCall("get", { courseId: course.id })).cyclesPlanned || cycles; } catch { /* the cycles on screen */ } return create(n, ids); }}
        onChange={(cal) => { if (onChangeCalendar) onChangeCalendar(cal); else if (cal === "coe" || !onOpenCalendar) onDetailed(start, cycles); else onOpenCalendar(cal); }} /> : null}
    </div> : pane === OFF_PANE ? <div className="space-y-3">
      {/* // rule-policy: technical busy-cover 2026-12-12 owner (BUSY-COVER): a drawer that is working is covered; no configurable value. */}
      <BreaksStep onBusy={setHolidaysBusy} courseId={course.id} courseCode={course.code} from={start} to={[result?.coeEnd ?? "", result?.voeEnd ?? ""].sort().pop() || undefined} onChanged={(rows) => { setBreaks(rows.map((r) => ({ label: r.label, startDate: r.startDate, endDate: r.endDate }))); setOffChanged(true); }} />
      {offChanged ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{OFF_LABELS.rebuilt}</p> : null}
      {/* // rule-policy: technical master-plan-years 2026-12-09 owner (CYCLES-THAT-FIT): wording only, no configurable value. */}
      {cyclesFitNote ? <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{cyclesFitNote}</p> : null}
      {busy ? <p aria-live="polite" className="text-sm text-foreground-600">{busy}</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    </div> : <div className="space-y-4">
      {/* CALENDARS-TIDY (owner 2026-12-09: "still the UI looks clutter, fix it"): once the calendars exist, one summary strip; before, one card
          with the start date, the cycles and where they end; no long intros. */}
      {<div className="rounded-xl border border-background-200 bg-white p-4">
        <div className="flex flex-wrap items-start gap-6">
          <label className="text-sm font-semibold text-foreground-800">Start date
            <span className="mt-1 block"><BreakDateField label="Start date of the master calendars" className="border-2 border-primary-300 font-semibold" value={start} disabled={!!busy} breaks={breaks} mondaysOnly
              breakNote="the calendars cannot start in a term break" onChange={setStart} /></span>
            <span className="mt-1 block text-xs font-normal text-foreground-500">A Monday</span></label>
          {/* CYCLES-AFTER-START (owner, 2026-12-01): the cycles show once the start date is picked, filled with the most that fit. */}
          <label className="text-sm font-semibold text-foreground-800">Cycles
            <input type="number" min={1} max={cycleCap} disabled={!!busy || !showFit} value={cycles} onChange={(e) => setCycles(Number(e.target.value))}
              className="mt-1 block w-24 rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm font-normal disabled:bg-background-100" />
            <span className="mt-1 block text-xs font-normal text-foreground-500">{showFit ? `Up to ${cycleCap}` : start ? "Working out…" : "Pick the start date first"}</span></label>
          {showFit && !badCycles ? <div className="ml-auto grid grid-cols-2 gap-4 text-sm" aria-live="polite">
            <div><p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Master CoE ends</p><p className="font-semibold text-foreground-950">{coeTill ? shortDate(coeTill) : "—"}</p></div>
            <div><p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Master VoE ends</p><p className="font-semibold text-foreground-950">{voeTill ? shortDate(voeTill) : "—"}</p></div>
          </div> : null}
        </div>
        {showFit ? <p className="mt-3 border-t border-background-100 pt-2 text-xs text-foreground-500">{fitText}</p> : null}
      </div>}
      {/* CALENDARS-NO-LOCATIONS (owner 2026-12-08): the theory / practical location pickers are not on this screen (start date and cycles
          only); they stay on the course's Locations tab. */}
      {clashes.length ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="week-clashes">
        {/* // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): batch made with its first student, trainer and room picked then; no configurable value. */}
        <p className="font-semibold">The course was not made ready: change the days or times below, then press Finish again.</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">{clashes.map((c) => <li key={c}>{c}</li>)}</ul></div> : null}
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-foreground-800">Weekly timetables</h3>
        <span className="text-xs text-foreground-500">CoE {fmtH(weeklyTarget("coe"))} h · VoE {fmtH(weeklyTarget("voe"))} h a week</span>
        <button type="button" disabled={!!busy || !start || fillQueue.length > 0} onClick={() => setFillQueue(shownCals.map((c) => c.cal))} title={start ? "Lay out the week's hours" : "Pick the start date first"}
          className="ml-auto inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"><i className="ri-magic-line" aria-hidden="true" />{fillQueue.length ? "Filling…" : "Fill both with AI"}</button>
      </div>
      <div className="space-y-2">{shownCals.map((c) => <WeekCard key={c.cal} courseId={course.id} cal={c.cal} name={c.name} rows={weeks[c.cal] ?? []} disabled={!!busy}
        onChange={(w) => { setWeeks((m) => ({ ...m, [c.cal]: w })); setWeeksDirty(true); }} open={openCal === c.cal} onToggle={() => setOpenCal((o) => (o === c.cal ? "" : c.cal))}
        from={start} reserved={reservedFor(c.cal)} fillNow={fillQueue[0] === c.cal} onFilled={() => setFillQueue((q) => q.slice(1))}
        regular={pairRows(c.cal)} />)}</div>
      {/* // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value. */}
      {hasPrereq ? <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900" data-testid="prereq-follows-note">The CoE PreReq and VoE PreReq weeks follow the
        Weekly CoE and Weekly VoE timetables (same days, times and class types); their dates follow the CoE and VoE master calendars.</p> : null}
      {notMonday ? <p role="alert" className="text-sm font-semibold text-red-700">Pick a Monday.</p> : null}
      {cyclesProblem ? <p role="alert" className="text-sm font-semibold text-red-700">{cyclesProblem}</p> : null}
      {busy ? <p role="status" className="text-sm text-foreground-600">{busy}</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    </div>}
  </Modal>;
}

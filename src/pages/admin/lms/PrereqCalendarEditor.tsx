// CoE / VoE PreReq master calendar (owner, 2026-12-01: "if the course has prereqs, create a CoE PreReq and a VoE PreReq master calendar,
// attach them to the Prerequisite batches and create these batches' daily schedule like the CoE and VoE batches"). The prerequisite units back
// to back from a Monday, cycle after cycle (laid out like the master calendar; term-break days not counted), and the week of classes of the
// Prerequisite batch (only free times, rooms and trainers). Saving fills the intake's Prerequisite batch when it has no units yet.
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import InheritsFrom from "@/pages/admin/lms/InheritsFrom";
import { Link } from "react-router-dom";
import { timesOnlyAvailability, useWeekAvailability, weekHours, type Reserved, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { masterWeekCall, sessionsOf } from "@/pages/admin/lib/masterWeek";

type Calendar = "coe" | "voe";
type PlanRow = { cycle: number; unitId: string; code: string; name: string; hours: number | null; weeks: number; startDate: string; endDate: string };
type Saved = { saved: boolean; startDate?: string | null; endDate?: string | null; cycles?: number; week?: WeekRow[]; rows?: PlanRow[] };
// rule-policy: technical prereq-pace The PreReq calendars lay their units out as the master calendars do: your RTO hours over 20 (CoE) or 40 (VoE) a week.
const LOOK: Record<Calendar, { name: string; chip: string; pace: string }> = {
  coe: { name: "CoE PreReq master calendar", chip: "bg-primary-600 text-white", pace: "Your RTO hours ÷ 20 a week" },
  // rule-policy: technical prereq-pace VoE PreReq units run at the VoE weekly study hours (40), as the VoE master calendar does.
  voe: { name: "VoE PreReq master calendar", chip: "bg-sky-700 text-white", pace: "Your RTO hours ÷ 40 a week" },
};
const NONE: Reserved[] = [];
const blankWeek = (): WeekRow[] => [{ weekday: 1, start: "09:00", end: "13:00", type: "theory", roomId: "", trainerId: "" }];

interface Props {
  course: { id: string; code: string };
  calendar: Calendar;
  /** In the course setup wizard: the step's label, and Next / Back. Without it the calendar shows on its own page (inline). */
  stepLabel?: string;
  nextStep?: { label: string; onClick: (week?: WeekRow[]) => void };
  backStep?: { label: string; onClick: () => void };
  inline?: boolean;
  onClose?: () => void;
  /** PREREQ-BATCH-PAGES (owner, 2026-12-01): "calendar" (Calendars › Master CoE / VoE PreReq calendar) shows the dates only; "batch" (Cohort /
   *  Intake › CoE / VoE PreReq batches, and the setup wizard) shows what it inherits and sets the batch's week of classes. */
  mode?: "calendar" | "batch";
  /** Classes already planned elsewhere in the wizard (the CoE and VoE batch weeks, not booked yet): their rooms and trainers are taken. */
  reserved?: Reserved[];
  /** WIZARD-TEMP (owner 2026-12-02: "don't create intake or batch before the wizard is finished; make all temp"): in the setup wizard the week is
   *  only handed back (onDraft) and saved at Finish; `initial` is the week kept from an earlier visit. */
  draft?: { initial?: WeekRow[] | null; onDraft: (week: WeekRow[]) => void };
  /** SAVE-LATER (owner 2026-12-02: "each screen: save and finish later"): saves what this screen holds and leaves the wizard; Continue setup comes back. */
  later?: () => void;
}

// rule-policy: technical prereq-batch-page The editor opens as the batch page (week of classes) unless a page asks for the read-only calendar view.
export default function PrereqCalendarEditor({ course, calendar, stepLabel, nextStep, backStep, inline = false, onClose, mode = "batch", reserved = NONE, draft, later }: Props) {
  const asBatch = mode === "batch";
  const look = LOOK[calendar];
  const [units, setUnits] = useState<{ unitId: string; code: string; name: string }[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  // PREREQ-FOLLOWS-MASTER (owner, 2026-12-01): the start and end come from the CoE / VoE master calendar; PREREQ-ROLLING (owner, 2026-12-01):
  // the prerequisite units run back to back, a new run each week, from the intake's start to the master calendar's end; only the week is set here.
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [cycles, setCycles] = useState(0);
  const [week, setWeek] = useState<WeekRow[]>(blankWeek);
  const [rows, setRows] = useState<PlanRow[]>([]);
  // PREREQ-DATES-ORDER (owner 2026-12-02: "same in the PreReq start and end dates": like the CoE master calendar, a unit's start or end date
  // moves the PreReq calendar and the arrows change the units' order; saved at once, the PreReq batches' future empty runs follow).
  const [breaks, setBreaks] = useState<{ id: string; label: string; startDate: string; endDate: string }[]>([]);
  useEffect(() => {
    void supabase.from("academic_breaks").select("id,label,start_date,end_date").or(`course_id.is.null,course_id.eq.${course.id}`).order("start_date")
      .then(({ data }) => setBreaks(((data ?? []) as { id: string; label: string; start_date: string; end_date: string }[]).map((x) => ({ id: x.id, label: x.label, startDate: x.start_date, endDate: x.end_date }))));
  }, [course.id]);
  // rule-policy: technical prereq-dates-order 2026-12-02 owner (PREREQ-DATES-ORDER): the PreReq calendar's start date and unit order, saved at once; fixed.
  const setDatesOrder = useCallback(async (nextStart: string | null, order: string[] | null) => {
    setBusy(true); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("prereq_calendar_dates", { p_course: course.id, p_calendar: calendar, p_start: nextStart, p_order: order });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { startDate: string; rows: PlanRow[]; runsCancelled: number; runsMade: number };
    setStart(r.startDate); setRows(r.rows ?? []);
    setNotice(`Saved.${r.runsMade || r.runsCancelled ? ` The ${calendar.toUpperCase()} PreReq batch follows it: ${r.runsMade} run(s) made again from the new dates (runs with students or already started stay).` : ""}`);
  }, [course.id, calendar]);
  const [savedAt, setSavedAt] = useState(false);
  const [regular, setRegular] = useState<WeekRow[] | null>(null);
  const [otherWeek, setOtherWeek] = useState<Reserved[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    void supabase.rpc("prereq_calendar", { p_action: "get", p_data: { courseId: course.id } }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setUnits([]); return; }
      const d = data as { units: { unitId: string; code: string; name: string }[]; canEdit: boolean } & Record<Calendar, Saved>;
      setUnits(d.units); setCanEdit(d.canEdit);
      const s = d[calendar];
      if (s) { setStart(s.startDate ?? ""); setEnd(s.endDate ?? ""); setCycles(s.cycles ?? 0); setRows(s.rows ?? []); }
      if (s?.saved) { setWeek(s.week?.length ? s.week : blankWeek()); setSavedAt(true); }
      // PREREQ-FOLLOWS-REGULAR (owner 2026-12-12): the PreReq week is the Weekly CoE / VoE timetable (days, times and type), read here.
      // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
      void masterWeekCall("get", { courseId: course.id, calendar }).catch(() => null).then((set) => {
        if (!live) return;
        const reg: WeekRow[] = set?.week ? sessionsOf(set.week).filter((x) => x.start && x.end && x.end > x.start).map((x) => ({ ...x, roomId: "", trainerId: "" })) : [];
        setRegular(reg);
        if (!reg.length) return;
        const same = JSON.stringify((s?.week ?? []).map((x) => [x.weekday, x.start, x.end, x.type ?? "theory"])) === JSON.stringify(reg.map((x) => [x.weekday, x.start, x.end, x.type ?? "theory"]));
        setWeek(reg);
        if (!s?.saved || !same) setDirty(true);
      });
      // The other PreReq batch's saved week (not booked as classes yet): its rooms and trainers are taken too.
      setOtherWeek((d[calendar === "coe" ? "voe" : "coe"]?.week ?? []).map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, roomId: w.roomId, trainerId: w.trainerId })));
    });
    return () => { live = false; };
  }, [course.id, calendar]);

  // PREREQ-FOLLOWS-REGULAR (owner 2026-12-12: "Admin can't change prereq batch time it must follow unit"): the PreReq dates and order are
  // worked out from the units and the master calendar; shown, not edited.
  // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): PreReq dates follow the units; no configurable value.
  const datesEditable = false;
  const lastEnd = rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
  const firstCycle = rows.filter((r) => r.cycle === 1);
  const runStart = firstCycle.reduce((m, r) => (!m || r.startDate < m ? r.startDate : m), "");
  /** A unit's start or end date chosen: the PreReq calendar starts so that the unit lands there (its weeks stay). */
  const moveUnitTo = (r: PlanRow, edge: "start" | "end", date: string) => {
    if (!date || !runStart) return;
    const delta = Math.round((Date.parse(date) - Date.parse(edge === "start" ? r.startDate : r.endDate)) / 86400000);
    void setDatesOrder(new Date(Date.parse(runStart + "T00:00:00Z") + delta * 86400000).toISOString().slice(0, 10), null);
  };
  const moveUnit = (i: number, by: -1 | 1) => {
    const ids = firstCycle.map((x) => x.unitId); const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void setDatesOrder(null, ids);
  };
  const today = new Date().toISOString().slice(0, 10);
  // each run's start (its first unit), from today
  const nextRuns = Object.values(rows.reduce<Record<number, string>>((m, r) => ({ ...m, [r.cycle]: !m[r.cycle] || r.startDate < m[r.cycle] ? r.startDate : m[r.cycle] }), {}))
    .filter((d) => d >= today).sort();
  const taken = useMemo(() => [...reserved, ...otherWeek], [reserved, otherWeek]);
  // RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): the PreReq week takes days, times and type only; rooms and trainers are given when
  // students join the batch.
  const bookings = useWeekAvailability(week, start, lastEnd || start, taken);
  const av = timesOnlyAvailability(bookings, week);
  // AUTO-WEEK (owner, 2026-12-01): the batch's week picked from what is free in Bookings: CoE 20 hours a week, VoE 40 (its pace).
  // rule-policy: technical prereq-pace The PreReq week aims at the calendar's weekly study load: CoE 20, VoE lms.voe_weekly_study_hours (40).
  const target = calendar === "voe" ? 40 : 20;
  const weekLoad = `${weekHours(week)} of ${target} h a week`;
  const problems = useMemo(() => {
    const out: string[] = [];
    if (!start) out.push(`Save the ${calendar === "coe" ? "CoE" : "VoE"} master calendar first: this calendar follows its cycles.`);
    if (regular !== null && !regular.length) out.push(`Set the Weekly ${calendar === "coe" ? "CoE" : "VoE"} timetable first: the PreReq week follows it.`);
    // rule-policy: technical week-hours-exact 2026-12-03 owner (WEEK-HOURS-EXACT): a CoE week (Regular and PreReq) is exactly lms.coe_weekly_study_hours (20) h, a VoE week exactly lms.voe_weekly_study_hours (40) h; no value of its own.
    if (week.length && Math.abs(weekHours(week) - target) > 0.01) out.push(`A ${calendar === "voe" ? "VoE" : "CoE"} PreReq week is ${target} h: this one has ${weekHours(week)} h.`);
    return out;
  }, [start, week, regular, calendar, target]);

  /** Saves the calendar; true when saved. */
  const save = async () => {
    if (busy || problems.length) return false;
    setBusy(true); setError(""); setNotice("");
    // BATCH-AT-FIRST-STUDENT (owner 2026-12-11): days and times only; the PreReq batch's trainer and room are picked with its first student.
    // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): no trainer or room on the PreReq week; no configurable value.
    const p_week = week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: null, trainerId: null }));
    const { data, error: e } = await supabase.rpc("prereq_calendar", { p_action: "save", p_data: { courseId: course.id, calendar, week: p_week } });
    setBusy(false);
    if (e) { setError(e.message); return false; }
    const r = data as { rows: PlanRow[]; batchFilled: { units: number; classes: number } | null };
    setRows(r.rows ?? []); setSavedAt(true); setDirty(false);
    setNotice(`Saved.${r.batchFilled ? ` The ${calendar.toUpperCase()} intake's Prerequisite batch now follows it: ${r.batchFilled.units} unit run(s), ${r.batchFilled.classes} classes.` : ""}`);
    return true;
  };

  const body = units === null ? <LoadingState variant="table" rows={4} columns={4} label="Loading the units" /> : !units.length
    ? <p className="rounded-lg border border-background-200 bg-background-100 p-3 text-sm text-foreground-700">{course.code} has no prerequisite units (units another unit needs first), so it has no PreReq master calendar.</p>
    : <div className="space-y-4">
      {asBatch ? <InheritsFrom courseId={course.id} calendar={calendar} prereq /> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      {/* // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): batch made with its first student, trainer and room picked then; no configurable value. */}
      {draft ? <p className="rounded-lg border border-background-200 bg-background-100 p-3 text-xs text-foreground-700">Nothing is saved yet: this week (days and times) is kept with the course setup and saved when you finish. The PreReq batch is made when the first student who needs it is assigned, with the trainer and room picked then.</p> : null}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${look.chip}`}>{calendar === "coe" ? "CoE" : "VoE"} PreReq</span>
        <span className="text-sm text-foreground-800">Starts <b>{start ? shortDate(start) : "—"}</b> <span className="text-xs text-foreground-500">{asBatch ? "(the PreReq calendar's start)" : "(change a unit's start or end date below to move it)"}</span></span>
        <span className="text-sm text-foreground-800">Ends <b>{end ? shortDate(end) : "—"}</b> <span className="text-xs text-foreground-500">(the master calendar's end)</span></span>
        {/* // rule-policy: technical prereq-rolling 2026-12-01 owner (PREREQ-ROLLING): "the prereq batch is rolling, like the regular timetable"; runs back to back; no configurable value. */}
        <span className="text-sm text-foreground-800"><b>{cycles}</b> run{cycles === 1 ? "" : "s"} <span className="text-xs text-foreground-500">(rolling: a new run {nextRuns.length > 1 ? `every ${Math.round((Date.parse(nextRuns[1]) - Date.parse(nextRuns[0])) / 86400000)} days` : "back to back"}, students join any run)</span></span>
        {nextRuns.length ? <span className="text-xs text-foreground-600">Next runs: {nextRuns.slice(0, 4).map((d) => shortDate(d)).join(" · ")}</span> : null}
        <span className="text-xs text-foreground-500">Prerequisite units only, back to back ({look.pace}).</span>
      </div>
      {/* WIZARD-ORDER (owner, 2026-12-01): the units table is the calendar page's; the batch page sets only the week. */}
      {asBatch ? null : <section>
        <h3 className="mb-1 text-sm font-bold text-foreground-950">Units (first cycle)</h3>
        <div className="overflow-x-auto rounded-lg border border-background-200">
          <table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-background-100 text-xs uppercase text-foreground-500"><tr>
              {/* // rule-policy: technical prereq-dates-order 2026-12-02 owner (PREREQ-DATES-ORDER): editable PreReq unit dates and order; fixed, no configurable value. */}
            <th className="px-2 py-1.5">#</th><th className="px-2 py-1.5">Unit</th><th className="px-2 py-1.5 text-right">Your RTO hours</th><th className="px-2 py-1.5 text-right">Weeks</th><th className="px-2 py-1.5">Start</th><th className="px-2 py-1.5">End</th>{datesEditable ? <th /> : null}</tr></thead>
            <tbody>{(firstCycle.length ? firstCycle : units.map((u) => ({ ...u, hours: null, weeks: 0, startDate: "", endDate: "", cycle: 1 }))).map((r, i, all) => <tr key={r.unitId} className="border-t border-background-100">
              <td className="px-2 py-1.5 text-foreground-500">{i + 1}</td>
              <td className="px-2 py-1.5"><b>{r.code}</b> <span className="text-xs text-foreground-500">{r.name}</span></td>
              <td className="px-2 py-1.5 text-right">{r.hours ?? "—"}</td><td className="px-2 py-1.5 text-right">{r.weeks ? Number(r.weeks) : "—"}</td>
              <td className="whitespace-nowrap px-2 py-1">{datesEditable && r.startDate ? <BreakDateField label={`Start date for ${r.code}`} value={r.startDate} disabled={busy} breaks={breaks} breakNote="a unit cannot start in a term break"
                onChange={(d) => moveUnitTo(r as PlanRow, "start", d)} /> : r.startDate ? shortDate(r.startDate) : "—"}</td>
              <td className="whitespace-nowrap px-2 py-1">{datesEditable && r.endDate ? <BreakDateField label={`End date for ${r.code}`} value={r.endDate} disabled={busy} breaks={breaks} breakNote="a unit cannot end in a term break"
                onChange={(d) => moveUnitTo(r as PlanRow, "end", d)} /> : r.endDate ? shortDate(r.endDate) : "—"}</td>
              {datesEditable ? <td className="whitespace-nowrap px-1 py-1.5 text-right">
                <button type="button" disabled={busy || i === 0 || !firstCycle.length} onClick={() => moveUnit(i, -1)} aria-label={`Move ${r.code} up`} className="rounded p-1 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
                <button type="button" disabled={busy || i === all.length - 1 || !firstCycle.length} onClick={() => moveUnit(i, 1)} aria-label={`Move ${r.code} down`} className="rounded p-1 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
              </td> : null}</tr>)}</tbody></table>
        </div>
        {lastEnd ? <p className="mt-1 text-xs text-foreground-600">The last run ends {shortDate(lastEnd)}.</p> : null}
      </section>}
      {!asBatch ? <p className="rounded-lg border border-background-200 bg-background-100 p-3 text-sm text-foreground-700">The {calendar === "coe" ? "CoE" : "VoE"} PreReq batch follows these dates; its week of classes is set on{" "}
        <Link className="font-semibold text-primary-700 hover:underline" to={`/admin/lms/setup-slots?course=${encodeURIComponent(course.id)}&load=${calendar}-prereq`}>Cohorts › {calendar === "coe" ? "CoE" : "VoE"} PreReq batches</Link>.</p> : <>
      <section>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-foreground-950">Prerequisite batch: classes each week <span className="font-normal text-foreground-500">({weekLoad})</span></h3>
        </div>
        {/* // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value. */}
        <p className="mb-1 rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900" data-testid="prereq-week-follows">This week follows the Weekly {calendar === "coe" ? "CoE" : "VoE"} timetable
          (same days, times and class types); change it there.</p>
        <WeekClassesTable week={week} onChange={() => undefined} av={av} disabled course={{ courseId: course.id }} timesOnly />
      </section>
      {problems.length && (dirty || !savedAt) ? <ul className="list-disc rounded-lg bg-amber-50 p-3 pl-7 text-sm text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      </>}
    </div>;

  const blocked = busy || !canEdit || !units?.length || problems.length > 0;
  // SETUP-CLOSE-X (owner, 2026-12-09: "add a cancel icon to the popup, it should save and exit"): the X does what Save and finish later does.
  const exitLater = later ? () => { if (draft && units?.length) draft.onDraft(week); later(); } : undefined;
  const footer = <div className="flex flex-wrap items-center justify-end gap-2">
    {later ? <Button variant="outline" icon="ri-time-line" disabled={busy} onClick={exitLater}>Save and finish later</Button> : null}
    {backStep ? <Button variant="outline" icon="ri-arrow-left-line" disabled={busy} onClick={backStep.onClick}>{backStep.label}</Button> : null}
    {nextStep && !asBatch ? <Button icon="ri-arrow-right-line" onClick={() => nextStep.onClick()}>{nextStep.label}</Button>
      : nextStep
      ? draft
        // rule-policy: technical wizard-temp 2026-12-02 owner (WIZARD-TEMP): in the wizard the week is kept, not saved, until Finish; fixed.
        ? <Button icon="ri-arrow-right-line" disabled={busy || (units !== null && units.length > 0 && problems.length > 0)}
            // FINISH-LAST-WEEK (hosted e2e 2026-12-03): the week on screen goes to the next step too; the parent's kept copy updates only on its next render.
            onClick={() => { if (units?.length) draft.onDraft(week); nextStep.onClick(units?.length ? week : undefined); }}>{nextStep.label}</Button>
      : <Button icon="ri-save-line" disabled={busy || (units !== null && units.length > 0 && (blocked && (dirty || !savedAt)))}
          onClick={() => { if (!units?.length || (savedAt && !dirty)) nextStep.onClick(); else void save().then((ok) => { if (ok) nextStep.onClick(); }); }}>{busy ? "Saving…" : nextStep.label}</Button>
      : asBatch ? <Button icon="ri-save-line" disabled={blocked || (!dirty && savedAt)} onClick={() => void save()}>{busy ? "Saving…" : `Save the ${calendar === "coe" ? "CoE" : "VoE"} PreReq batch week`}</Button> : null}
  </div>;

  if (inline) return <div className="space-y-4">{asBatch ? footer : null}{body}</div>;
  return <Modal open keepOpen={!!stepLabel} closable={(!stepLabel || !!exitLater) && !busy} title={`${stepLabel ? stepLabel + " · " : ""}${asBatch ? `${calendar === "coe" ? "CoE" : "VoE"} PreReq batch` : look.name} · ${course.code}`} width="max-w-5xl" onClose={() => { if (busy) return; if (stepLabel && exitLater) exitLater(); else onClose?.(); }} footer={footer}>{body}</Modal>;
}

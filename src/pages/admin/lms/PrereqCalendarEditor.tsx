// CoE / VoE PreReq master calendar (owner, 2026-12-01: "if the course has prereqs, create a CoE PreReq and a VoE PreReq master calendar,
// attach them to the Prerequisite batches and create these batches' daily schedule like the CoE and VoE batches"). The prerequisite units back
// to back from a Monday, cycle after cycle (laid out like the master calendar; term-break days not counted), and the week of classes of the
// Prerequisite batch (only free times, rooms and trainers). Saving fills the intake's Prerequisite batch when it has no units yet.
import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import { useWeekAvailability, weekHours, weekProblems, type WeekRow } from "@/pages/admin/lib/weekClasses";

type Calendar = "coe" | "voe";
type PlanRow = { cycle: number; unitId: string; code: string; name: string; hours: number | null; weeks: number; startDate: string; endDate: string };
type Saved = { saved: boolean; startDate?: string; cycles?: number; week?: WeekRow[]; rows?: PlanRow[] };
const LOOK: Record<Calendar, { name: string; chip: string; hours: string }> = {
  coe: { name: "CoE PreReq master calendar", chip: "bg-primary-600 text-white", hours: "SLIT hours ÷ 20 a week" },
  voe: { name: "VoE PreReq master calendar", chip: "bg-sky-700 text-white", hours: "SLIT hours ÷ 40 a week" },
};
const blankWeek = (): WeekRow[] => [{ weekday: 1, start: "09:00", end: "13:00", type: "theory", roomId: "", trainerId: "" }];

interface Props {
  course: { id: string; code: string };
  calendar: Calendar;
  /** In the course setup wizard: the step's label, and Next / Back. Without it the calendar shows on its own page (inline). */
  stepLabel?: string;
  nextStep?: { label: string; onClick: () => void };
  backStep?: { label: string; onClick: () => void };
  inline?: boolean;
  onClose?: () => void;
}

export default function PrereqCalendarEditor({ course, calendar, stepLabel, nextStep, backStep, inline = false, onClose }: Props) {
  const look = LOOK[calendar];
  const [units, setUnits] = useState<{ unitId: string; code: string; name: string }[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [start, setStart] = useState("");
  const [cycles, setCycles] = useState(calendar === "voe" ? 20 : 10);
  const [week, setWeek] = useState<WeekRow[]>(blankWeek);
  const [rows, setRows] = useState<PlanRow[]>([]);
  const [savedAt, setSavedAt] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [breaks, setBreaks] = useState<{ label: string; startDate: string; endDate: string }[]>([]);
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
      if (s?.saved) { setStart(s.startDate ?? ""); setCycles(s.cycles ?? cycles); setWeek(s.week?.length ? s.week : blankWeek()); setRows(s.rows ?? []); setSavedAt(true); }
    });
    void supabase.from("academic_breaks").select("label,start_date,end_date,course_id").or(`course_id.is.null,course_id.eq.${course.id}`).then(({ data }) => {
      if (live) setBreaks(((data ?? []) as { label: string; start_date: string; end_date: string }[]).map((b) => ({ label: b.label, startDate: b.start_date, endDate: b.end_date })));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once per course and calendar
  }, [course.id, calendar]);

  // The dates for the start date and cycles on screen (nothing is saved).
  useEffect(() => {
    if (!start || !units?.length || !dirty) return;
    let live = true;
    void supabase.rpc("prereq_calendar", { p_action: "preview", p_data: { courseId: course.id, calendar, startDate: start, cycles } }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      setError(""); setRows(((data as { rows: PlanRow[] }).rows) ?? []);
    });
    return () => { live = false; };
  }, [start, cycles, units, dirty, course.id, calendar]);

  const lastEnd = rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
  const firstCycle = rows.filter((r) => r.cycle === 1);
  const av = useWeekAvailability(week, start, lastEnd || start);
  const notMonday = !!start && new Date(start + "T00:00:00Z").getUTCDay() !== 1;
  const problems = useMemo(() => {
    const out: string[] = [];
    if (!start) out.push("Pick the start date (a Monday).");
    if (notMonday) out.push(`The ${look.name} starts on a Monday.`);
    if (!Number.isInteger(cycles) || cycles < 1 || cycles > 60) out.push("Choose between 1 and 60 cycles.");
    out.push(...weekProblems(week, av));
    if (calendar === "voe" && weekHours(week) > 40) out.push("A VoE week has 40 hours at most.");
    return out;
  }, [start, notMonday, cycles, week, av, calendar, look.name]);

  /** Saves the calendar; true when saved. */
  const save = async () => {
    if (busy || problems.length) return false;
    setBusy(true); setError(""); setNotice("");
    const p_week = week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: w.roomId || null, trainerId: w.trainerId || null }));
    const { data, error: e } = await supabase.rpc("prereq_calendar", { p_action: "save", p_data: { courseId: course.id, calendar, startDate: start, cycles, week: p_week } });
    setBusy(false);
    if (e) { setError(e.message); return false; }
    const r = data as { rows: PlanRow[]; batchFilled: { units: number; classes: number } | null };
    setRows(r.rows ?? []); setSavedAt(true); setDirty(false);
    setNotice(`Saved.${r.batchFilled ? ` The ${calendar.toUpperCase()} intake's Prerequisite batch now follows it: ${r.batchFilled.units} unit run(s), ${r.batchFilled.classes} classes.` : ""}`);
    return true;
  };

  const body = units === null ? <p className="text-sm text-foreground-500">Loading…</p> : !units.length
    ? <p className="rounded-lg border border-background-200 bg-background-100 p-3 text-sm text-foreground-700">{course.code} has no prerequisite units (units another unit needs first), so it has no PreReq master calendar.</p>
    : <div className="space-y-4">
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${look.chip}`}>{calendar === "coe" ? "CoE" : "VoE"} PreReq</span>
        <label className="flex items-center gap-2 text-sm font-semibold text-foreground-800">Starts
          <BreakDateField label={`${look.name} start date`} className="border-2 border-primary-300 font-semibold" value={start} disabled={!canEdit || busy} breaks={breaks} mondaysOnly
            breakNote="a PreReq calendar cannot start in a term break" onChange={(d) => { setStart(d); setDirty(true); }} /></label>
        <label className="flex items-center gap-2 text-sm font-semibold text-foreground-800">Cycles
          <input type="number" min={1} max={60} disabled={!canEdit || busy} value={cycles} onChange={(e) => { setCycles(Number(e.target.value)); setDirty(true); }}
            className="w-20 rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-sm font-normal" /></label>
        <span className="text-xs text-foreground-500">Prerequisite units only, back to back ({look.hours}); then they start again.</span>
      </div>
      <section>
        <h3 className="mb-1 text-sm font-bold text-foreground-950">Units (first cycle)</h3>
        <div className="overflow-x-auto rounded-lg border border-background-200">
          <table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-background-100 text-xs uppercase text-foreground-500"><tr>
            <th className="px-2 py-1.5">Unit</th><th className="px-2 py-1.5 text-right">SLIT hours</th><th className="px-2 py-1.5 text-right">Weeks</th><th className="px-2 py-1.5">Start</th><th className="px-2 py-1.5">End</th></tr></thead>
            <tbody>{(firstCycle.length ? firstCycle : units.map((u) => ({ ...u, hours: null, weeks: 0, startDate: "", endDate: "", cycle: 1 }))).map((r) => <tr key={r.unitId} className="border-t border-background-100">
              <td className="px-2 py-1.5"><b>{r.code}</b> <span className="text-xs text-foreground-500">{r.name}</span></td>
              <td className="px-2 py-1.5 text-right">{r.hours ?? "—"}</td><td className="px-2 py-1.5 text-right">{r.weeks ? Number(r.weeks) : "—"}</td>
              <td className="whitespace-nowrap px-2 py-1.5">{r.startDate ? shortDate(r.startDate) : "—"}</td><td className="whitespace-nowrap px-2 py-1.5">{r.endDate ? shortDate(r.endDate) : "—"}</td></tr>)}</tbody></table>
        </div>
        {lastEnd ? <p className="mt-1 text-xs text-foreground-600">{cycles} cycle{cycles === 1 ? "" : "s"} until {shortDate(lastEnd)}.</p> : null}
      </section>
      <section>
        <h3 className="mb-1 text-sm font-bold text-foreground-950">Prerequisite batch: classes each week <span className="font-normal text-foreground-500">({weekHours(week)} h a week)</span></h3>
        <WeekClassesTable week={week} onChange={(w) => { setWeek(w); setDirty(true); }} av={av} disabled={!canEdit || busy} />
      </section>
      {problems.length && (dirty || !savedAt) ? <ul className="list-disc rounded-lg bg-amber-50 p-3 pl-7 text-sm text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
    </div>;

  const blocked = busy || !canEdit || !units?.length || problems.length > 0;
  const footer = <div className="flex flex-wrap items-center justify-end gap-2">
    {backStep ? <Button variant="outline" icon="ri-arrow-left-line" disabled={busy} onClick={backStep.onClick}>{backStep.label}</Button> : null}
    {nextStep
      ? <Button icon="ri-save-line" disabled={busy || (units !== null && units.length > 0 && (blocked && (dirty || !savedAt)))}
          onClick={() => { if (!units?.length || (savedAt && !dirty)) nextStep.onClick(); else void save().then((ok) => { if (ok) nextStep.onClick(); }); }}>{busy ? "Saving…" : nextStep.label}</Button>
      : <Button icon="ri-save-line" disabled={blocked || (!dirty && savedAt)} onClick={() => void save()}>{busy ? "Saving…" : `Save ${look.name}`}</Button>}
  </div>;

  if (inline) return <div className="space-y-4">{footer}{body}</div>;
  return <Modal open keepOpen={!!stepLabel} closable={!busy} title={`${stepLabel ? stepLabel + " · " : ""}${look.name} · ${course.code}`} width="max-w-5xl" onClose={() => { if (!busy) onClose?.(); }} footer={footer}>{body}</Modal>;
}

// QUICK-CALENDARS (owner, 2026-12-01: "after this screen in the wizard, or when creating the master calendar, show one screen telling the user
// we are creating the master calendars for CoE and VoE and the PreReq CoE and VoE; we need a start date and how many cycles; the calendar then
// repeats automatically, so the user only inputs 2 values"). One step: the start date (a Monday) and the cycles; it saves the CoE master
// calendar (units in the course order, your RTO hours / 20 a week) with its cycles and the VoE master calendar (automatic allocation, same start,
// same cycles). The CoE and VoE PreReq calendars follow those cycles by themselves (a run of the prerequisite units at each cycle's start).
import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import { CyclesUnavailable, MAX_YEARS, cyclesCall, maxCyclesFor as cyclesThatFit, planTill } from "@/pages/admin/lib/masterCycles";
import { VOE_MAX_HOURS, VOE_MAX_UNITS, voeLayout, type VoeUnit } from "@/pages/admin/lib/masterDates";

type MasterRow = { unitId: string; code: string; hours: number | null; weeks: number; prerequisites: string[] };
type Break = { label: string; startDate: string; endDate: string };
const addDay = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

interface Props {
  course: { id: string; code: string };
  stepLabel?: string;
  onDone: () => void;
  /** Set the calendars unit by unit: the start date and cycles picked here go with it. */
  onDetailed: (start: string, cycles: number) => void;
  backStep?: { label: string; onClick: () => void };
  /** SAVE-LATER (owner 2026-12-02: "each screen: save and finish later"): saves what this screen holds and leaves the wizard; Continue setup comes back. */
  later?: () => void;
  onClose: () => void;
  /** QUICK-REMEMBER (owner, 2026-12-01: "we already picked the start date and cycles, we can't insert them once more"): what was picked
   *  last time (shown again), and each change (kept by the wizard for the Master CoE calendar). */
  picked?: { start: string; cycles: number };
  onPick?: (start: string, cycles: number) => void;
}

export default function QuickCalendarsSetup({ course, stepLabel, onDone, onDetailed, backStep, onClose, picked, onPick , later }: Props) {
  const [start, setStart] = useState(picked?.start ?? "");
  const [cycles, setCycles] = useState(picked?.cycles ?? 10);
  useEffect(() => { onPick?.(start, cycles); }, [start, cycles, onPick]);
  const [breaks, setBreaks] = useState<Break[]>([]);
  const [prereq, setPrereq] = useState<{ code: string }[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ coeEnd: string; voeEnd: string } | null>(null);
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
        ]).then(([c, v]) => { if (live && v.data) { setStart(savedStart); setResult({ coeEnd: (c.data as string | null) ?? "", voeEnd: (v.data as string | null) ?? "" }); } });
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
  useEffect(() => { if (showFit) setCycles(cycleCap); }, [showFit, cycleCap]);
  const atMost = start && cycleLength > 0 ? `; up to ${cycleCap} from this start` : "";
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

  const create = async () => {
    setError(""); setBusy("Creating the Master CoE calendar…");
    try {
      const got = await supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: course.id } });
      if (got.error) throw new Error(got.error.message);
      const order = ((got.data as { rows: MasterRow[] }).rows ?? []).map((r) => ({ unitId: r.unitId, weeks: r.weeks }));
      const saved = await supabase.rpc("rto_master_timetable", { p_action: "save", p_data: { courseId: course.id, startDate: start, rows: order } });
      if (saved.error) throw new Error(saved.error.message);
      const master = saved.data as { rows: MasterRow[]; endDate: string | null };
      try { await cyclesCall("set", { courseId: course.id, cycles }); } catch (e) { if (!(e instanceof CyclesUnavailable)) throw e; }

      setBusy("Creating the Master VoE calendar…");
      const isBreak = (d: string) => breaks.some((b) => d >= b.startDate && d <= b.endDate);
      const rate = VOE_MAX_HOURS / Math.max(1, VOE_MAX_UNITS);
      const units: VoeUnit[] = master.rows.filter((r) => (r.hours ?? 0) > 0).map((r) => ({ unitId: r.unitId, code: r.code, hours: r.hours ?? 0, rate, prerequisites: r.prerequisites ?? [] }));
      const all: { cycle: number; rows: ReturnType<typeof voeLayout>["rows"] }[] = [];
      let from = start;
      for (let k = 1; k <= cycles; k++) {
        const laid = voeLayout(units, from, isBreak, "automatic").rows;
        all.push({ cycle: k, rows: laid });
        const end = laid.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
        if (!end) break;
        from = addDay(end, 1);
      }
      const voe = await supabase.rpc("rto_voe_calendar", { p_action: "save", p_data: { courseId: course.id, method: "automatic", startDate: start, cyclesPlanned: cycles,
        rows: all.flatMap((c) => c.rows.map((r) => ({ unitId: r.unitId, cycle: c.cycle, rates: r.rates, startDate: r.startDate, endDate: r.endDate }))) } });
      if (voe.error) throw new Error(voe.error.message);
      const voeEnd = all.flatMap((c) => c.rows).reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
      const coeEnd = (await supabase.rpc("master_last_end", { p_course: course.id, p_calendar: "coe" })).data as string | null;
      setResult({ coeEnd: coeEnd ?? master.endDate ?? "", voeEnd });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The calendars were not created.");
    } finally { setBusy(""); }
  };

  const list = [
    { name: "Master CoE calendar", text: "the course's units in order, 20 hours a week" },
    { name: "Master VoE calendar", text: "the same units, up to 40 hours a week (automatic allocation)" },
    ...(prereq?.length ? [
      { name: "Master CoE PreReq calendar", text: `${prereq.map((p) => p.code).join(", ")} at the start of each CoE cycle` },
      { name: "Master VoE PreReq calendar", text: `${prereq.map((p) => p.code).join(", ")} at the start of each VoE cycle` },
    ] : []),
  ];

  // FOOTER (owner, 2026-12-01: "move Back: hours to the left; the other two are fine; rename to Create Master Calendars with AI").
  const footer = <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="flex flex-wrap gap-2">{backStep ? <Button variant="outline" icon="ri-arrow-left-line" disabled={!!busy} onClick={backStep.onClick}>{backStep.label}</Button> : null}
      {later ? <Button variant="outline" icon="ri-time-line" disabled={!!busy} onClick={later}>Save and finish later</Button> : null}</div>
    <div className="flex flex-wrap items-center gap-3">
      {/* REVIEW-CALENDARS (owner, 2026-12-01: "after the AI screen I can't open the master calendars; allow each screen going back"). */}
      <button type="button" className="text-sm font-semibold text-primary-700 hover:underline disabled:opacity-50" disabled={!!busy} onClick={() => onDetailed(start, cycles)}>{result ? "Check or change them: CoE master calendar ›" : "Set the calendars unit by unit instead"}</button>
      {result ? <Button icon="ri-arrow-right-line" onClick={onDone}>Next: CoE batch</Button>
        : <Button icon="ri-magic-line" disabled={!!busy || !start || !showFit || notMonday || badCycles} onClick={() => void create()}>{busy ? "Creating…" : "Create Master Calendars with AI"}</Button>}
    </div>
  </div>;

  return <Modal open keepOpen closable={!stepLabel && !busy} title={`${stepLabel ? stepLabel + " · " : ""}Master calendars · ${course.code}`} width="max-w-3xl" onClose={() => { if (!busy) onClose(); }} footer={footer}>
    <div className="space-y-4">
      <p className="text-sm text-foreground-700">We are creating the master calendars of <b>{course.code}</b>. Its batches inherit them, and they repeat cycle after cycle, so only two things are needed:</p>
      <ul className="grid gap-2 sm:grid-cols-2">{list.map((c) => <li key={c.name} className="rounded-lg border border-background-200 bg-background-50 p-2.5">
        <p className="text-sm font-semibold text-foreground-900"><i className="ri-calendar-schedule-line mr-1 text-primary-600" aria-hidden="true" />{c.name}</p>
        <p className="text-xs text-foreground-600">{c.text}</p></li>)}</ul>
      {prereq && !prereq.length ? <p className="text-xs text-foreground-500">{course.code} has no prerequisite units, so it has no PreReq calendars.</p> : null}
      <div className="flex flex-wrap items-end gap-6 rounded-lg border border-primary-200 bg-primary-50/60 p-4">
        <label className="text-sm font-semibold text-foreground-800">1. Start date
          <span className="mt-1 block"><BreakDateField label="Start date of the master calendars" className="border-2 border-primary-300 font-semibold" value={start} disabled={!!busy || !!result} breaks={breaks} mondaysOnly
            breakNote="the calendars cannot start in a term break" onChange={setStart} /></span>
          <span className="mt-1 block text-xs font-normal text-foreground-500">A Monday; the intakes start then.</span></label>
        {/* CYCLES-AFTER-START (owner, 2026-12-01): the cycles show once the start date is picked, filled with the most that fit. */}
        {showFit ? <label className="text-sm font-semibold text-foreground-800">2. Cycles
          <input type="number" min={1} max={cycleCap} disabled={!!busy || !!result} value={cycles} onChange={(e) => setCycles(Number(e.target.value))}
            className="mt-1 block w-24 rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm font-normal" />
          <span className="mt-1 block text-xs font-normal text-foreground-500">How many times the units run{atMost}.</span></label>
          : <p className="text-sm font-semibold text-foreground-800">2. Cycles<span className="mt-1 block max-w-56 text-xs font-normal text-foreground-500">{start ? "Working out how many cycles fit…" : "Pick the start date first: the cycles that fit show then."}</span></p>}
      </div>
      {showFit ? <div className="rounded-lg border border-background-200 bg-background-50 p-3 text-sm text-foreground-800" aria-live="polite">
        <p>{fitText}</p>
        {!badCycles ? <p className="mt-1">With {cycles} cycle{cycles === 1 ? "" : "s"} the <b>Master CoE calendar ends {coeTill ? shortDate(coeTill) : "—"}</b> and the <b>Master VoE calendar ends {voeTill ? shortDate(voeTill) : "—"}</b>.</p> : null}
        <p className="mt-1 text-xs text-foreground-500">Change the start date or the cycles to move the end.</p>
      </div> : start && !cycleEnd ? <p className="text-xs text-foreground-500">Working out the dates…</p> : null}
      {notMonday ? <p role="alert" className="text-sm font-semibold text-red-700">Pick a Monday.</p> : null}
      {cyclesProblem ? <p role="alert" className="text-sm font-semibold text-red-700">{cyclesProblem}</p> : null}
      {busy ? <p role="status" className="text-sm text-foreground-600">{busy}</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {result ? <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
        <p className="font-semibold">The calendars are created from {shortDate(start)}, {cycles} cycle{cycles === 1 ? "" : "s"}.</p>
        <p>Master CoE calendar until {result.coeEnd ? shortDate(result.coeEnd) : "—"} · Master VoE calendar until {result.voeEnd ? shortDate(result.voeEnd) : "—"}{prereq?.length ? " · the PreReq calendars follow them" : ""}.</p>
        <p className="mt-1 text-xs">Next: each batch's week of classes (CoE, VoE, then the PreReq batches). The calendars are under Cohort / Intake › batches if you want to check them.</p>
      </div> : null}
    </div>
  </Modal>;
}

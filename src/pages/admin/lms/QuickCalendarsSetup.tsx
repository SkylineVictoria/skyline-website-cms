// QUICK-CALENDARS (owner, 2026-12-01: "after this screen in the wizard, or when creating the master calendar, show one screen telling the user
// we are creating the master calendars for CoE and VoE and the PreReq CoE and VoE; we need a start date and how many cycles; the calendar then
// repeats automatically, so the user only inputs 2 values"). One step: the start date (a Monday) and the cycles; it saves the CoE master
// calendar (units in the course order, your RTO hours / 20 a week) with its cycles and the VoE master calendar (automatic allocation, same start,
// same cycles). PreReq runs start just before their units, in their own batches (WEEKLY-HOURS-ONLY: no PreReq master calendars).
import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import { CyclesUnavailable, MAX_YEARS, cyclesCall, maxCyclesFor as cyclesThatFit, planTill, rollCourseIntakes } from "@/pages/admin/lib/masterCycles";
import { VOE_MAX_HOURS, VOE_MAX_UNITS, voeLayout, type VoeUnit } from "@/pages/admin/lib/masterDates";
import { OFF_LABELS, OFF_PANE, weeklyTarget, type MasterCalendar } from "@/pages/admin/lib/masterWeek";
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
  /** FIX-CLASHES (owner 2026-12-08): why Finish was refused, listed on the calendars step. */
  clashes?: string[];
}

const fmtH = (h: number) => (Math.round(h * 100) / 100).toString();
// WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule"): no weekly timetables in the setup; the master calendars keep only the
// hours a week (CoE fixed 20 h; VoE per course, at most 40 h). Each batch gets its class days and times when it is made with its first student.
// rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the VoE hours a week asked on the calendars step; at most lms.voe_weekly_study_hours.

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
  const [voeHours, setVoeHours] = useState<string>("");
  useEffect(() => {
    let live = true;
    void supabase.rpc("course_weekly_hours", { p_course: course.id, p_side: "voe" }).then(({ data }) => { if (live) setVoeHours(String(data ?? VOE_MAX_HOURS)); });
    return () => { live = false; };
  }, [course.id]);
  const voeNum = Number(voeHours);
  const voeBad = !(voeNum > 0) || voeNum > VOE_MAX_HOURS;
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
    const rate = (voeBad ? VOE_MAX_HOURS : voeNum) / Math.max(1, VOE_MAX_UNITS);
    // rule-policy: technical master-plan-years The quick master calendar screen works out cycles and end dates as the master calendar editors do.
    const units: VoeUnit[] = rows.filter((r) => (r.hours ?? 0) > 0).map((r) => ({ unitId: r.unitId, code: r.code, hours: r.hours ?? 0, rate, prerequisites: r.prerequisites ?? [] }));
    let from = start, end = "";
    for (let k = 1; k <= cycles; k++) {
      end = voeLayout(units, from, isBreakDay, "automatic").rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
      if (!end) break;
      from = addDay(end, 1);
    }
    return end;
  }, [start, rows, cycles, badCycles, isBreakDay, voeBad, voeNum]);

  const hasPrereq = !!prereq?.length;
  const listKey = result ? [result.coeEnd, result.voeEnd].join("|") : "";
  const finishLabel = "Finish: make the course ready";
  const stale = !!made && (made.start !== start || (made.cycles > 0 && made.cycles !== cycles));
  /** The VoE hours a week on screen, saved on the course (the VoE master and its batches follow it). */
  const saveVoeHours = async () => {
    const { data: cur } = await supabase.rpc("course_weekly_hours", { p_course: course.id, p_side: "voe" });
    if (cur != null && Number(cur) === voeNum) return;
    setBusy("Saving the VoE hours a week…");
    const { error: e } = await supabase.rpc("course_voe_hours_set", { p_course: course.id, p_hours: voeNum });
    if (e) throw new Error(e.message);
  };
  const exitLater = later ? async () => {
    setError("");
    // AUTO-UPDATE-DATES (owner 2026-12-09: "start date and cycles always editable, no Update the calendars line"): a changed start date or
    // cycles rebuild the calendars when the step is left (Next, Save and finish later, the X).
    try { if (stale && !(await create(cycles))) return; if (!voeBad) await saveVoeHours(); later(); } catch (e) { setError(e instanceof Error ? e.message : "The calendars were not saved."); } finally { setBusy(""); }
  } : undefined;
  const next = async (go: () => void = onDone) => { go(); };
  // BATCH-AT-FIRST-STUDENT (owner 2026-12-11): Finish makes the course ready; a batch's days, times, trainer and room are entered when its
  // first student is assigned.
  // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): no trainer or room in the wizard; no configurable value.
  const finish = async () => {
    setError("");
    try { await saveVoeHours(); onDone(); } catch (e) { setError(e instanceof Error ? e.message : "The VoE hours a week were not saved."); } finally { setBusy(""); }
  };

  const create = async (n: number = cycles, orderIds?: string[]) => {
    setError(""); setBusy("Creating the Master CoE calendar…");
    try {
      await saveVoeHours();
      setBusy("Creating the Master CoE calendar…");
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
      const rate = voeNum / Math.max(1, VOE_MAX_UNITS);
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
      // WEEKLY-HOURS-ONLY: both masters laid by their hours (a public holiday or term-break day takes its share; units end on a Sunday).
      setBusy("Laying the units by their hours…");
      const relaid = await supabase.rpc("master_relay_apply", { p_course: course.id });
      if (relaid.error) throw new Error(relaid.error.message);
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
      : pane === OFF_PANE ? <Button variant="outline" icon="ri-arrow-left-line" disabled={!!busy} onClick={() => setPane("main")}>Back: calendars</Button>
      : backStep ? <Button variant="outline" icon="ri-arrow-left-line" disabled={!!busy} onClick={backStep.onClick}>{backStep.label}</Button> : null}
      {later ? <Button variant="outline" icon="ri-time-line" disabled={!!busy} onClick={() => void exitLater?.()}>Save and finish later</Button> : null}</div>
    <div className="flex flex-wrap items-center gap-3">
      {/* REVIEW-CALENDARS (owner, 2026-12-01: "after the AI screen I can't open the master calendars; allow each screen going back"). */}
      {/* CHECK-AFTER-HOLIDAYS (owner, 2026-12-09: "remove this and move it after Holidays"): once the calendars exist, the master-calendar link shows on the holidays screen only. */}
      {!result ? <button type="button" className="text-sm font-semibold text-primary-700 hover:underline disabled:opacity-50" disabled={!!busy} onClick={() => onDetailed(start, cycles)}>{result ? "Check or change them: CoE master calendar ›" : "Set the calendars unit by unit instead"}</button> : null}
      {voeBad && !result ? <span className="text-xs text-amber-800">Enter the VoE hours a week (up to {VOE_MAX_HOURS} h)</span> : null}
      {/* // rule-policy: technical master-plan-years 2026-12-09 owner (CYCLES-THAT-FIT): wording only, no configurable value. */}
      {result && pane === "schedule" ? <Button icon="ri-check-line" disabled={!!busy || voeBad} onClick={() => void finish()}>{finishLabel}</Button>
        : result && pane === OFF_PANE ? <Button icon="ri-arrow-right-line" disabled={!!busy || voeBad} onClick={() => void finishAfterBreaks(() => setPane("schedule"))}>Next: unit schedule</Button>
        : result ? <Button icon="ri-arrow-right-line" disabled={!!busy || voeBad || (stale && (!start || !showFit || notMonday || badCycles))} onClick={() => void (async () => { if (stale && !(await create(cycles))) return; setPane(OFF_PANE); })()}>{OFF_LABELS.next}</Button>
        : <Button icon="ri-magic-line" disabled={!!busy || !start || !showFit || notMonday || badCycles || voeBad} onClick={() => void create()}>{busy ? "Creating…" : "Create the calendars"}</Button>}
    </div>
  </div>;

  // rule-policy: technical busy-cover 2026-12-12 owner (BUSY-COVER): a drawer that is working is covered; no configurable value.
  return <Modal open busy={busy || holidaysBusy} keepOpen closable={(!stepLabel || !!exitLater) && !busy && !holidaysBusy} title={`${stepLabel ? stepLabel + " · " : ""}${pane === OFF_PANE ? OFF_LABELS.title : pane === "schedule" ? "Unit schedule" : "Calendars"} · ${course.code}`} width={pane === OFF_PANE ? "max-w-2xl" : "max-w-5xl"} onClose={() => { if (busy) return; if (stepLabel && exitLater) void exitLater(); else onClose(); }} footer={footer}>
    {pane === "schedule" ? <div className="space-y-4">
      {result ? <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
        <p className="font-semibold">The calendars are created from {shortDate(start)}, {cycles} cycle{cycles === 1 ? "" : "s"}.</p>
        <p>Master CoE calendar until {result.coeEnd ? shortDate(result.coeEnd) : "—"} · Master VoE calendar until {result.voeEnd ? shortDate(result.voeEnd) : "—"}{prereq?.length ? " · PreReq runs start just before their units, in their own batches" : ""}.</p>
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
      <div className="rounded-xl border border-background-200 bg-white p-4" data-testid="setup-weekly-hours">
        <h3 className="text-sm font-semibold text-foreground-800">Hours a week</h3>
        <div className="mt-2 flex flex-wrap items-end gap-6 text-sm">
          <p><span className="block text-[11px] font-semibold uppercase tracking-wide text-foreground-500">CoE</span><b>{fmtH(weeklyTarget("coe"))} h</b> <span className="text-xs text-foreground-500">fixed</span></p>
          <label className="font-semibold text-foreground-800"><span className="block text-[11px] uppercase tracking-wide text-foreground-500">VoE</span>
            <input type="number" min={0.5} max={VOE_MAX_HOURS} step={0.5} value={voeHours} disabled={!!busy} aria-label="VoE hours a week" onChange={(e) => setVoeHours(e.target.value)}
              className="w-20 rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm font-normal" /> <span className="text-xs font-normal text-foreground-500">h, at most {VOE_MAX_HOURS}</span></label>
        </div>
        <p className="mt-2 text-xs text-foreground-500">Each unit is laid week by week by its hours; a public holiday or term-break day takes that day&rsquo;s share, so every unit still gets its full hours. Class days and times are entered on each batch when it is made with its first student{hasPrereq ? "; a PreReq run starts just before its unit, in its own batch" : ""}.</p>
      </div>
      {notMonday ? <p role="alert" className="text-sm font-semibold text-red-700">Pick a Monday.</p> : null}
      {cyclesProblem ? <p role="alert" className="text-sm font-semibold text-red-700">{cyclesProblem}</p> : null}
      {busy ? <p role="status" className="text-sm text-foreground-600">{busy}</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    </div>}
  </Modal>;
}

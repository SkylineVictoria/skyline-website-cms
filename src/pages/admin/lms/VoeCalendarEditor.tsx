// VoE master calendar (owner, 2026-11-20; on its own since 2026-11-30): the course's units and order with its own start date, cycles and
// unit dates (term breaks are the course's, shared with the CoE calendar), but a VoE student may study up to 40 hours a week: at most two units at the same time,
// their weekly hours adding up to 40 or less. Allocation: Automatic (every week filled to 40 h: one unit 40 h, or two 20 h + 20 h)
// or Manual (staff choose each unit's hours a week); over 40 h is blocked either way. The dates and the week-by-week check follow
// (voeLayout / voeWeeks) and are saved as the course's VoE calendar (rto_voe_calendar, migration 20261121021000).
import LoadingState from "@/components/ui/LoadingState";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import { VOE_MAX_HOURS, VOE_MAX_UNITS, voeLayout, voeWeeks, type VoeMethod, type VoePlan, type VoeRow } from "@/pages/admin/lib/masterDates";
import MasterCyclesPanel, { FillSchoolBreaksButton } from "./MasterCyclesPanel";
import { planTill, rollCourseIntakes } from "@/pages/admin/lib/masterCycles";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { listHolidays } from "@/lib/hrmsApi";
import { addDays as addIso, defaultWeekFor, masterWeekCall, sessionClasses, shareDay, type DaySession, type MasterWeek } from "@/pages/admin/lib/masterWeek";
import MasterDayDialog from "./MasterDayDialog";
import { UnitClassesPanel } from "./MasterWeekBar";

interface Row { unitId: string; code: string; name: string; hours: number | null; prerequisites: string[]; endDate: string | null }
interface Master { saved: boolean; startDate: string | null; endDate: string | null; rows: Row[] }
/** Hours-a-week choices: 10 to the VoE weekly hours (Business Rule lms.voe_weekly_study_hours) in steps of 5, plus the default rate. */
const rateChoices = () => [...new Set([...Array.from({ length: Math.max(0, Math.floor((VOE_MAX_HOURS - 10) / 5) + 1) }, (_, i) => 10 + i * 5), defaultRate(), VOE_MAX_HOURS])].sort((a, b) => a - b);
/** A unit's starting hours a week: the VoE hours shared by the units that may run together (40 / 2 = 20 today). */
const defaultRate = () => VOE_MAX_HOURS / Math.max(1, VOE_MAX_UNITS);
const th = "px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500";
const addDay = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000) + 1;
/** The plan with these rows: the per-day log (units and their hours on each teaching day) is built again from the rows. */
function planOf(laid: VoePlan, rows: VoeRow[], moved: Set<string>, isBreak: (d: string) => boolean): VoePlan {
  // VOE-40 (owner, 2026-11-30: "40h is max for VoE"): the laid-out days keep their own hours (20 h while sharing, 40 h alone);
  // only units whose dates were picked by hand are placed again, at 40 h alone or 20 h when another unit runs that day.
  if (!moved.size) return { rows, log: laid.log };
  const log = new Map<string, { code: string; rate: number }[]>();
  for (const [d, list] of laid.log) { const keep = list.filter(x => !moved.has(x.code)); if (keep.length) log.set(d, keep); }
  for (const r of rows) {
    if (!moved.has(r.code)) continue;
    for (let d = r.startDate; d <= r.endDate; d = addDay(d, 1)) {
      if (isBreak(d)) continue;
      const others = log.get(d) ?? [];
      log.set(d, [...others, { code: r.code, rate: others.length ? Math.min(...r.rates) : Math.max(...r.rates) }]);
    }
  }
  return { rows, log };
}
const weeksLabel = (days: number) => { const w = Math.round((days / 7) * 10) / 10; return Number.isInteger(w) ? String(w) : w.toFixed(1); };

// rule-policy: technical save-later 2026-12-02 owner (SAVE-LATER): each setup screen can be saved and finished later; fixed, no configurable value.
export default function VoeCalendarEditor({ course, stepLabel, onClose, nextStep, backStep, inline = false, onSavedChange, dailyStep, later }: {
  course: { id: string; code: string }; stepLabel?: string; onClose: () => void;
  /** Shown in the course's VoE Weekly Calendar tab instead of a dialog (owner, 2026-11-20). */
  inline?: boolean; onSavedChange?: () => void;
  /** After the VoE master calendar (owner, 2026-11-21): the daily timetables wizard (CoE weekly classes, then VoE). */
  dailyStep?: { label: string; onClick: () => void };
  nextStep?: { label: string; onClick: () => void }; backStep?: { label: string; onClick: () => void };
  /** SAVE-LATER (owner 2026-12-02: "each screen: save and finish later"): saves what this screen holds and leaves the wizard; Continue setup comes back. */
  later?: () => void;
}) {
  const [master, setMaster] = useState<Master | null>(null);
  const [breaks, setBreaks] = useState<{ id: string; label: string; startDate: string; endDate: string }[]>([]);
  // VOE-CYCLES (owner, 2026-11-30): the VoE calendar's own cycles (20 for a new plan; owner 2026-11-30), and each unit's dates picked by hand (first cycle).
  const [cycles, setCycles] = useState(20);
  const [dates, setDates] = useState<Record<string, { startDate: string; endDate: string }>>({});
  const [filledFor, setFilledFor] = useState<string | null>(null);
  const [rates, setRates] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<VoeMethod>("automatic");
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  // The VoE calendar has its own start date (owner, 2026-11-30: no dependency on the CoE calendar): the saved VoE date, else the
  // CoE date as a suggestion, else empty until staff pick one.
  const [voeStart, setVoeStart] = useState("");
  // VOE-LIKE-COE (owner 2026-12-02: "VoE master calendar unit dates like the CoE's, and units can move up or down"): the VoE's own unit order
  // (from its saved dates, else the course's), changed with the arrows; a unit's start or end date moves the whole VoE timetable.
  const [order, setOrder] = useState<string[] | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [m, b] = await Promise.all([
        supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: course.id } }),
        supabase.from("academic_breaks").select("id,label,start_date,end_date,course_id").or(`course_id.is.null,course_id.eq.${course.id}`).order("start_date"),
      ]);
      if (!live) return;
      if (m.error || b.error) { setError((m.error ?? b.error)!.message); return; }
      // The saved VoE calendar, when there is one: its allocation and (manual) each unit's hours a week.
      const v = await supabase.rpc("rto_voe_calendar", { p_action: "get", p_data: { courseId: course.id } });
      if (!live) return;
      if (v.error?.code === "PGRST202") setMissing(true);
      else if (!v.error) {
        const saved = v.data as { saved: boolean; method: VoeMethod | null; updatedAt: string | null; startDate?: string | null; cyclesPlanned?: number | null; rows: { unitId: string; cycle?: number; rates: number[]; startDate: string; endDate: string }[] };
        if (saved.startDate) setVoeStart(saved.startDate);
        if (saved.saved && saved.cyclesPlanned) setCycles(saved.cyclesPlanned);
        // The saved first cycle's dates come back as hand-picked dates, so a saved calendar shows as it was saved.
        if (saved.saved) setDates(Object.fromEntries(saved.rows.filter(r => (r.cycle ?? 1) === 1).map(r => [r.unitId, { startDate: r.startDate, endDate: r.endDate }])));
        if (saved.saved) setOrder(saved.rows.filter(r => (r.cycle ?? 1) === 1).sort((a, b) => a.startDate.localeCompare(b.startDate)).map(r => r.unitId));
        if (saved.saved && saved.method) {
          setMethod(saved.method); setSavedAt(saved.updatedAt);
          if (saved.method === "manual") setRates(Object.fromEntries(saved.rows.map(r => [r.unitId, Number(r.rates[0]) || defaultRate()])));
        }
      }
      setMaster(m.data as Master);
      setVoeStart(current => current || (m.data as Master | null)?.startDate || "");
      const loaded = ((b.data ?? []) as { id: string; label: string; start_date: string; end_date: string; course_id: string | null }[]);
      setBreaks(loaded.map(x => ({ id: x.id, label: x.label, startDate: x.start_date, endDate: x.end_date })));
      if (loaded.some(x => x.course_id === course.id)) setFilledFor(current => current ?? "loaded");
    })();
    return () => { live = false; };
  }, [course.id]);

  const isBreak = useMemo(() => (d: string) => breaks.some(b => d >= b.startDate && d <= b.endDate), [breaks]);
  // VOE-DAY-SCHEDULE (owner, 2026-12-03: "the old one was right: add the day-wise schedule only"): ▾ on a unit shows its classes day by day
  // at the hours a week this calendar gives it (over Mon–Fri; units running together share the day from 09:00). Nothing else changes.
  // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE calendar's units shown day by day at their own pace; no configurable value.
  const [openDays, setOpenDays] = useState<Set<string>>(new Set());
  const [holidays, setHolidays] = useState<Map<string, string>>(new Map());
  // MASTER-DAY-CLASSES on VoE (owner, 2026-12-03: "allow me to edit each day with a popup like CoE"): a changed date keeps every unit's
  // sessions of that day (each with its unit); saved at once (master_week, calendar voe).
  // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value.
  const [dayClasses, setDayClasses] = useState<Record<string, DaySession[]>>({});
  // VOE-FROM-WEEKLY (owner, 2026-12-03): the units' daily schedule follows the Weekly VoE calendar's sessions (Mon–Fri 09:00–17:00 until one is
  // saved); a changed day is saved with the weekly calendar and the units' own timetables kept as they are.
  const [voeWeek, setVoeWeek] = useState<MasterWeek | null>(null);
  const [voeUnits, setVoeUnits] = useState<(MasterWeek & { unitId: string })[]>([]);
  const [canEditDays, setCanEditDays] = useState(false);
  const [dayOpen, setDayOpen] = useState<{ unitId: string; date: string } | null>(null);
  const [dayNote, setDayNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value.
    void masterWeekCall("get", { courseId: course.id, calendar: "voe" }).then(s => { if (live) { setDayClasses(s.days ?? {}); setCanEditDays(s.canEdit && !s.missing); setVoeWeek(s.week); setVoeUnits(s.units); } }).catch(() => undefined);
    return () => { live = false; };
  }, [course.id]);
  useEffect(() => {
    if (!voeStart) return;
    let live = true;
    // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
    void Promise.all([listHolidays(voeStart, addIso(voeStart, 1095)), supabase.from("course_holiday_teaching").select("holiday_date").eq("course_id", course.id)]).then(([list, taught]) => {
      if (!live) return;
      const teach = new Set(((taught.data ?? []) as { holiday_date: string }[]).map(r => r.holiday_date));
      // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
      setHolidays(new Map(list.filter(h => h.status === "confirmed" && !h.isOptional && !teach.has(h.date)).map(h => [h.date, h.name])));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [voeStart, course.id]);
  const start = voeStart;
  const units = useMemo(() => {
    // rule-policy: technical voe-like-coe 2026-12-02 owner (VOE-LIKE-COE): VoE unit order and dates edited like the CoE calendar; fixed, no configurable value.
    const list = (master?.rows ?? []).filter(r => (r.hours ?? 0) > 0)
      .map(r => ({ unitId: r.unitId, code: r.code, hours: r.hours ?? 0, rate: rates[r.unitId] ?? defaultRate(), prerequisites: r.prerequisites }));
    if (!order) return list;
    const at = (id: string) => { const i = order.indexOf(id); return i < 0 ? 9999 : i; };
    return [...list].sort((a, b) => at(a.unitId) - at(b.unitId));
  }, [master, rates, order]);
  /** Move a unit up or down: the VoE timetable is laid out again in the new order. */
  const move = (unitId: string, by: -1 | 1) => {
    const ids = units.map(u => u.unitId); const i = ids.indexOf(unitId); const j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setOrder(ids); setDates({}); setDirty(true);
  };
  /** A unit's start or end date chosen: the VoE start (a Monday) that puts it there, so every unit moves with it. */
  const moveUnitTo = (unitId: string, edge: "start" | "end", date: string) => {
    if (!date || !voeStart) return;
    if (isBreak(date)) { setError(`${shortDate(date)} is in a term break: pick a teaching day.`); return; }
    const now = laid?.rows.find(r => r.unitId === unitId);
    if (!now) return;
    const delta = Math.round((Date.parse(date) - Date.parse(edge === "start" ? now.startDate : now.endDate)) / 86400000);
    const base = addDay(voeStart, delta);
    const monday = (d: string) => addDay(d, -((new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7));
    let best = monday(base), bestGap = Infinity;
    for (let k = -4; k <= 4; k++) {
      const cand = addDay(monday(base), k * 7);
      const r = voeLayout(units, cand, isBreak, method).rows.find(x => x.unitId === unitId);
      if (!r) continue;
      const gap = Math.abs(Date.parse(edge === "start" ? r.startDate : r.endDate) - Date.parse(date));
      if (gap < bestGap) { best = cand; bestGap = gap; }
    }
    setVoeStart(best); setDates({}); setError(""); setDirty(true);
  };
  const laid = useMemo(() => (start ? voeLayout(units, start, isBreak, method) : null), [units, start, isBreak, method]);
  const plan = useMemo(() => {
    if (!laid) return null;
    const moved = new Set<string>();
    const list = laid.rows.map(r => {
      const own = dates[r.unitId];
      // Only dates that differ from the laid-out ones count as picked by hand (a saved calendar comes back with its own dates).
      if (!own || !own.startDate || !own.endDate || own.endDate < own.startDate || (own.startDate === r.startDate && own.endDate === r.endDate)) return r;
      moved.add(r.code);
      return { ...r, startDate: own.startDate, endDate: own.endDate, days: daysBetween(own.startDate, own.endDate) };
    });
    return planOf(laid, list, moved, isBreak);
  }, [laid, dates, isBreak]);
  const rows = useMemo(() => plan?.rows ?? [], [plan]);
  const weeks = useMemo(() => (plan && start ? voeWeeks(plan, start, isBreak) : []), [plan, start, isBreak]);
  /** Every cycle: the first as on screen, each later one laid out from the day after the one before it ends. */
  const allCycles = useMemo(() => {
    if (!plan || !rows.length) return [] as { cycle: number; rows: VoeRow[] }[];
    const out = [{ cycle: 1, rows }];
    for (let k = 2; k <= cycles; k++) {
      const prevEnd = out[out.length - 1].rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
      out.push({ cycle: k, rows: voeLayout(units, addDay(prevEnd, 1), isBreak, method).rows });
    }
    return out;
  }, [plan, rows, cycles, units, isBreak, method]);
  const planEnd = allCycles.length ? allCycles[allCycles.length - 1].rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "") : "";
  const names = useMemo(() => new Map((master?.rows ?? []).map(r => [r.unitId, r.name])), [master]);
  const voeEnd = rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "");
  const bad = weeks.filter(w => !w.ok);
  /** A master calendar starts on a Monday (owner, 2026-12-01). */
  const notMonday = !!start && new Date(start + "T00:00:00Z").getUTCDay() !== 1;
  const spanWeeks = (from: string, to: string) => Math.round(((Date.parse(to) - Date.parse(from)) / 86400000 + 1) / 7);
  /** Saves the VoE calendar on screen; true when saved. */
  const save = async () => {
    if (!plan || !start || busy || notMonday) return false;
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("rto_voe_calendar", { p_action: "save", p_data: { courseId: course.id, method, startDate: start, cyclesPlanned: cycles,
      rows: allCycles.flatMap(c => c.rows.map(r => ({ unitId: r.unitId, cycle: c.cycle, rates: r.rates, startDate: r.startDate, endDate: r.endDate }))) } });
    setBusy(false);
    if (e?.code === "PGRST202") { setMissing(true); return false; }
    if (e) { setError(e.message); return false; }
    await rollCourseIntakes(course.id); // BATCHES-ROLL-WITH-MASTER
    setSavedAt(new Date().toISOString()); setDirty(false); onSavedChange?.();
    return true;
  };
  const setAll = (rate: number) => setRates(Object.fromEntries((master?.rows ?? []).map(r => [r.unitId, rate])));

  // SETUP-CLOSE-X (owner, 2026-12-09: "add a cancel icon to the popup, it should save and exit"): the X does what Save and finish later does.
  const exitLater = later ? () => void (async () => { if ((dirty || !savedAt) && plan && start && !notMonday && !bad.length && !missing) await save(); later(); })() : undefined;
  const footer = <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-sm text-foreground-700">{voeEnd ? <><b>First cycle ends {shortDate(voeEnd)}</b>{cycles > 1 && planEnd ? <> · {cycles} cycles until {shortDate(planEnd)}</> : null} · CoE ends {master?.endDate ? shortDate(master.endDate) : "—"}{bad.length ? <span className="ml-2 font-semibold text-red-700">{bad.length} week{bad.length === 1 ? "" : "s"} over the limit</span> : null}</> : "Pick the VoE start date."}</span>
      <div className="flex gap-2">
        {later ? <Button variant="outline" icon="ri-time-line" disabled={busy} onClick={exitLater}>Save and finish later</Button> : null}
        {backStep ? <Button variant="outline" icon="ri-arrow-left-line" onClick={backStep.onClick}>{backStep.label}</Button> : null}
        {missing && nextStep ? <Button variant="outline" onClick={nextStep.onClick}>Finish without saving VoE</Button> : null}
        {nextStep && dailyStep ? <Button variant="outline" icon="ri-calendar-check-line" disabled={busy || notMonday || !!bad.length || !plan || missing}
          onClick={() => void save().then(ok => { if (ok) dailyStep.onClick(); })}>{dailyStep.label}</Button> : null}
        {!nextStep && dailyStep ? <Button variant="outline" icon="ri-calendar-check-line" disabled={busy || !savedAt || dirty}
          title={!savedAt || dirty ? "Save the VoE calendar first" : undefined} onClick={dailyStep.onClick}>{dailyStep.label}</Button> : null}
        {nextStep
          ? <Button icon="ri-save-line" disabled={busy || notMonday || !!bad.length || !plan || missing} onClick={() => void save().then(ok => { if (ok) nextStep.onClick(); })}>{busy ? "Saving…" : nextStep.label}</Button>
          : <>{inline ? null : <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>}
            <Button icon="ri-save-line" disabled={busy || notMonday || !!bad.length || !plan || missing || (!dirty && !!savedAt)} onClick={() => void save()}>{busy ? "Saving…" : "Save VoE calendar"}</Button></>}
      </div>
    </div>;
  const body = <>
    {error ? <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    {missing ? <p role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">The VoE calendar cannot be saved on this database yet (migration 20261121021000 is not installed). The dates below are worked out but not kept.</p> : null}
    {savedAt && !dirty && !missing ? <p role="status" className="mb-3 rounded-lg border border-green-200 bg-green-50 p-2 text-sm text-green-800">VoE calendar saved {new Date(savedAt).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}.</p> : null}
    {!master && !error ? <LoadingState variant="table" rows={5} columns={4} label="Loading the units" /> : master ? <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 text-sm font-semibold text-foreground-700">VoE starts
          <BreakDateField label="VoE start date" className="border-2 border-primary-300 font-normal" value={start} disabled={busy} breaks={breaks} mondaysOnly
            breakNote="the VoE cannot start in a term break" onChange={d => { setVoeStart(d); setDates({}); setFilledFor(null); setDirty(true); }} /></label>
        {notMonday ? <span role="alert" className="text-sm font-semibold text-red-700">The VoE master calendar starts on a Monday. Pick a Monday.</span> : null}
        <span className="text-sm text-foreground-600">Same units as the course; its own start date, cycles, order and dates. Change any unit's start or end date and the whole timetable moves; move a unit with the arrows (a unit still waits for the units it needs).</span>
        <span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs font-semibold text-primary-800">VoE · up to {VOE_MAX_HOURS} h a week · {VOE_MAX_UNITS} units at once</span>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-background-200 bg-background-100/60 px-3 py-2">
        <span className="text-sm font-semibold text-foreground-800">Allocation</span>
        <div role="radiogroup" aria-label="Allocation" className="inline-flex rounded-md bg-background-200 p-0.5">
          {([["automatic", "Automatic"], ["manual", "Manual"]] as const).map(([key, label]) => <button key={key} type="button" role="radio" aria-checked={method === key} onClick={() => { setMethod(key); setDirty(true); }}
            className={"rounded px-2.5 py-1 text-xs font-semibold " + (method === key ? "bg-background-50 text-foreground-950 shadow-sm" : "text-foreground-600 hover:text-foreground-900")}>{label}</button>)}
        </div>
        <span className="text-xs text-foreground-600">{method === "automatic"
          ? `Every week filled to ${VOE_MAX_HOURS} h: one unit at ${VOE_MAX_HOURS} h, or the hours shared when up to ${VOE_MAX_UNITS} units run together.`
          : `Choose each unit's hours a week; units running together up to ${VOE_MAX_HOURS} h. A unit that would go over waits.`}</span>
        {method === "manual" ? <label className="ml-auto flex items-center gap-2 text-xs font-semibold text-foreground-700">Every unit at
          <SearchableSelect className="rounded-md border border-background-300 bg-background-50 px-2 py-1 text-xs" value="" onChange={e => { if (e.target.value) { setAll(Number(e.target.value)); setDirty(true); } }}>
            <option value="">h a week…</option>{rateChoices().map(r => <option key={r} value={r}>{r} h</option>)}</SearchableSelect></label> : null}
      </div>
      <MasterCyclesPanel cycles={cycles} onCycles={value => { setCycles(value); setDirty(true); }} start={start} cycleEnd={rows.length ? rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "") : null}
        plan={null} canEdit busy={busy} />
      <div className="flex flex-wrap items-center gap-2">
        <FillSchoolBreaksButton courseId={course.id} from={start} to={planTill(start, rows.length ? rows.reduce((m, r) => (r.endDate > m ? r.endDate : m), "") : null, cycles, null).till} disabled={busy}
          filled={!!start && (filledFor === start || filledFor === "loaded")}
          onAdded={async () => {
            setFilledFor(start); setDirty(true);
            const { data } = await supabase.from("academic_breaks").select("id,label,start_date,end_date").or(`course_id.is.null,course_id.eq.${course.id}`).order("start_date");
            setBreaks(((data ?? []) as { id: string; label: string; start_date: string; end_date: string }[]).map(x => ({ id: x.id, label: x.label, startDate: x.start_date, endDate: x.end_date })));
          }} />
        <span className="text-xs text-foreground-500">Term breaks are the course's (shared with the CoE calendar); days inside a break are not counted.</span>
      </div>
      {start && breaks.some(b => b.endDate >= start && (!planEnd || b.startDate <= planEnd)) ? <details className="rounded-lg border border-background-200">
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-foreground-800">Term breaks ({breaks.filter(b => b.endDate >= start && (!planEnd || b.startDate <= planEnd)).length})</summary>
        <ul className="max-h-48 divide-y divide-background-100 overflow-auto border-t border-background-200 text-xs">
          {breaks.filter(b => b.endDate >= start && (!planEnd || b.startDate <= planEnd)).map(b => <li key={b.id} className="flex justify-between gap-3 px-3 py-1.5">
            <span className="font-medium text-foreground-900">{b.label}</span><span className="text-foreground-600">{shortDate(b.startDate)} – {shortDate(b.endDate)}</span></li>)}
        </ul>
      </details> : null}
      {!start ? <p className="text-sm text-foreground-500">Pick the VoE start date: every unit gets its VoE dates.</p> : null}

      {start ? <div className="max-h-[42vh] overflow-auto rounded-lg border border-background-200">
        <table className="w-full min-w-[860px] text-sm">
            {/* // rule-policy: technical voe-like-coe 2026-12-02 owner (VOE-LIKE-COE): VoE unit order and dates edited like the CoE calendar; fixed, no configurable value. */}
          <thead className="sticky top-0 bg-background-100"><tr><th className={th}>#</th><th className={th}>Unit</th><th className={th + " text-right"}>Your RTO hours</th><th className={th}>Hours a week</th><th className={th + " text-right"}>Weeks</th><th className={th}>Starts</th><th className={th}>Ends</th><th className={th}>Runs with</th><th className={th} /><th className={th}><span className="sr-only">Days</span></th></tr></thead>
          <tbody>{rows.map(r => { const n = units.findIndex(u => u.unitId === r.unitId); return <Fragment key={r.unitId}><tr className="border-t border-background-100">
            <td className="px-2 py-1.5 text-foreground-500">{n + 1}</td>
            <td className="px-2 py-1.5"><span className="font-semibold text-foreground-950">{r.code}</span><span className="block max-w-[260px] truncate text-xs text-foreground-600" title={names.get(r.unitId)}>{names.get(r.unitId)}</span>
              {r.prerequisites.length ? <span className="block text-xs text-foreground-500">After {r.prerequisites.join(", ")}</span> : null}</td>
            <td className="px-2 py-1.5 text-right">{r.hours}</td>
            <td className="px-2 py-1.5">{method === "manual"
              ? <SearchableSelect aria-label={`VoE hours a week for ${r.code}`} className="rounded-md border border-background-300 bg-background-50 px-2 py-1 text-sm"
                value={rates[r.unitId] ?? defaultRate()} onChange={e => { setRates(x => ({ ...x, [r.unitId]: Number(e.target.value) })); setDirty(true); }}>{rateChoices().map(v => <option key={v} value={v}>{v} h</option>)}</SearchableSelect>
              : <span className="text-foreground-800" title={`Automatic: ${VOE_MAX_HOURS} h when the unit runs alone, shared when it runs beside others`}>{r.rates.join(" / ")} h</span>}</td>
            <td className="px-2 py-1.5 text-right">{weeksLabel(r.days)}</td>
            <td className="whitespace-nowrap px-2 py-1"><BreakDateField label={`${r.code} VoE start date`} value={r.startDate} disabled={busy} breaks={breaks} breakNote="a unit cannot start in a term break"
              onChange={d => moveUnitTo(r.unitId, "start", d)} /></td>
            <td className="whitespace-nowrap px-2 py-1"><BreakDateField label={`${r.code} VoE end date`} value={r.endDate} disabled={busy} breaks={breaks} breakNote="a unit cannot end in a term break"
              onChange={d => moveUnitTo(r.unitId, "end", d)} /></td>
            <td className="px-2 py-1.5 text-xs text-foreground-700">{r.alongside.join(", ") || "—"}</td>
            <td className="whitespace-nowrap px-1 py-1.5 text-right">
              <button type="button" disabled={busy || n === 0} onClick={() => move(r.unitId, -1)} aria-label={`Move ${r.code} up`} className="rounded p-1 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
              <button type="button" disabled={busy || n === units.length - 1} onClick={() => move(r.unitId, 1)} aria-label={`Move ${r.code} down`} className="rounded p-1 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
            </td>
            {/* // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE calendar's units shown day by day at their own pace; no configurable value. */}
            <td className="px-1 py-1.5 text-right"><button type="button" aria-expanded={openDays.has(r.unitId)} aria-label={`${openDays.has(r.unitId) ? "Hide" : "Show"} the days of ${r.code}`}
              onClick={() => setOpenDays(cur => { const s = new Set(cur); if (s.has(r.unitId)) s.delete(r.unitId); else s.add(r.unitId); return s; })}
              /* // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value. */
              className="rounded-md border border-background-200 p-1 text-foreground-700 hover:bg-background-200"><i className={openDays.has(r.unitId) ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-hidden="true" /></button></td>
          </tr>
          {/* // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value. */}
          {openDays.has(r.unitId) ? <tr className="border-t border-background-100 bg-primary-50/30"><td colSpan={10} className="px-3 py-3">{(() => {
            // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE calendar's units shown day by day at their own pace; no configurable value.
            const off = (d: string) => breaks.find(b => d >= b.startDate && d <= b.endDate)?.label ?? holidays.get(d) ?? null;
            const idOf = new Map(rows.map(x => [x.code, x.unitId]));
            // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
            // VOE-FROM-WEEKLY: each date's sessions of the Weekly VoE calendar, shared by the units running then (by their hours a week).
            const wk = voeWeek ?? defaultWeekFor("voe");
            const dow = (d: string) => { const n = new Date(d + "T00:00:00Z").getUTCDay(); return n === 0 ? 7 : n; };
            const lastRate = r.rates[r.rates.length - 1] ?? VOE_MAX_HOURS;
            const onDay = (d: string) => plan?.log.get(d) ?? rows.filter(x => x.startDate <= d && d <= x.endDate).map(x => ({ code: x.code, rate: x.rates[0] ?? VOE_MAX_HOURS }));
            const usual = (d: string): DaySession[] => [...shareDay(wk, dow(d), onDay(d).map(x => ({ key: x.code, rate: x.rate })))].flatMap(([code, list]) => list.map(x => ({ ...x, unitId: idOf.get(code) })));
            const lay = sessionClasses(Number(r.hours) || 0, r.startDate, d => {
              const on = onDay(d);
              const units = on.some(x => x.code === r.code) ? on : d > r.endDate ? [{ code: r.code, rate: lastRate }] : null;
              return units ? shareDay(wk, dow(d), units.map(x => ({ key: x.code, rate: x.rate }))).get(r.code) ?? null : null;
            }, off, d => dayClasses[d]?.filter(s => s.unitId === r.unitId));
            // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value.
            const apply = (dates: string[], sessions: DaySession[] | null) => {
              const next = { ...dayClasses };
              for (const d of dates) {
                const others = (next[d] ?? usual(d)).filter(s => s.unitId !== r.unitId);
                const mine = sessions ? sessions.map(s => ({ ...s, unitId: r.unitId })) : usual(d).filter(s => s.unitId === r.unitId);
                const all = [...others, ...mine].sort((a, b) => a.start.localeCompare(b.start));
                const same = JSON.stringify(all) === JSON.stringify(usual(d).sort((a, b) => a.start.localeCompare(b.start)));
                if (same) delete next[d]; else next[d] = all;
              }
              setDayClasses(next); setDayNote(null);
              // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value.
              void masterWeekCall("save", { courseId: course.id, calendar: "voe", days: next, ...(voeWeek ? { week: voeWeek } : {}), units: voeUnits })
                .then(() => setDayNote({ ok: true, text: `Saved: ${dates.length} day${dates.length === 1 ? "" : "s"} of ${r.code}.` }))
                .catch(e => { setDayClasses(dayClasses); setDayNote({ ok: false, text: e instanceof Error ? e.message : "The day was not saved." }); });
            };
            const sameDow = (a: string, b: string) => new Date(a + "T00:00:00Z").getUTCDay() === new Date(b + "T00:00:00Z").getUTCDay();
            return <>
              {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value. */}
              {dayOpen && dayOpen.unitId === r.unitId ? <MasterDayDialog key={dayOpen.date} date={dayOpen.date} unitCode={r.code} unitHours={Number(r.hours) || null}
                classes={lay.classes.filter(c => c.date === dayOpen.date)} week={wk} edited={!!dayClasses[dayOpen.date]?.some(s => s.unitId === r.unitId)}
                unitDates={[...new Set(lay.classes.map(c => c.date).filter(d => sameDow(d, dayOpen.date)))]}
                calendarDates={[...(plan?.log.keys() ?? [])].filter(d => sameDow(d, dayOpen.date) && !off(d) && (plan?.log.get(d) ?? []).some(x => x.code === r.code))}
                onApply={apply} onClose={() => setDayOpen(null)} /> : null}
              {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value. */}
              {dayNote ? <p role="status" className={`mb-2 rounded-lg border px-3 py-1.5 text-sm ${dayNote.ok ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-700"}`}>{dayNote.text}</p> : null}
              <UnitClassesPanel layout={lay} hours={Number(r.hours) || null} week={wk} own={null} rooms={[]} staff={[]}
                /* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value. */
                disabled={!canEditDays} allowOwn={false} onOwn={() => undefined} onPickDay={date => setDayOpen({ unitId: r.unitId, date })} />
            </>;
          })()}</td></tr> : null}
          </Fragment>; })}</tbody>
        </table>
      </div> : null}

      {start ? <details open={bad.length > 0}>
        <summary className="cursor-pointer text-sm font-semibold text-foreground-800">Week by week: {weeks.filter(w => w.teaching).length} teaching weeks
          {bad.length ? <span className="text-red-700"> · {bad.length} over {VOE_MAX_HOURS} h or {VOE_MAX_UNITS} units</span> : <span className="font-normal text-green-800"> · every week allowed</span>}
          <span className="font-normal text-foreground-500"> · VoE runs {voeEnd ? spanWeeks(start, voeEnd) : "—"} weeks, CoE {master.endDate ? spanWeeks(start, master.endDate) : "—"}</span></summary>
        <ul className="mt-2 max-h-60 divide-y divide-background-100 overflow-auto rounded-lg border border-background-200 text-xs">
          {weeks.map(w => <li key={w.from} className={"flex items-center justify-between gap-3 px-3 py-1.5 " + (!w.teaching ? "bg-amber-50 text-amber-900" : w.ok ? "" : "bg-red-50 text-red-800")}>
            <span className="w-40 shrink-0 font-semibold">{shortDate(w.from)} – {shortDate(w.to)}</span>
            <span className="min-w-0 flex-1">{!w.teaching ? "Term break" : w.units.map(u => `${u.code} ${u.rate} h`).join(" + ") || "—"}</span>
            <span className="w-24 shrink-0 text-right font-semibold">{w.teaching ? `${w.total} h` : ""} {w.teaching ? (w.ok ? "✅" : "❌") : ""}</span>
          </li>)}
        </ul>
      </details> : null}
      <p className="text-xs text-foreground-500">Allowed: one unit up to {VOE_MAX_HOURS} h a week, or {VOE_MAX_UNITS} units together up to {VOE_MAX_HOURS} h. A unit starts once its prerequisites have ended. The VoE calendar is kept with the course; intakes still follow the CoE calendar.</p>
    </div> : null}
  </>;
  // Save at the top, like the CoE calendar (owner, 2026-11-30).
  if (inline) return <div className="space-y-4"><div className="border-b border-background-200 pb-3">{footer}</div>{body}</div>;
  return <Modal open busy={busy} keepOpen={!!stepLabel} closable={(!stepLabel || !!exitLater) && !busy} title={`${stepLabel ? stepLabel + " · " : ""}VoE master calendar · ${course.code}`} width="max-w-5xl" onClose={() => { if (stepLabel && exitLater) exitLater(); else onClose(); }} footer={footer}>
    {body}
  </Modal>;
}

/** Course › VoE Weekly Calendar: the saved VoE calendar in short, and the editor. */
/** Course › VoE Weekly Calendar: the VoE screen itself (Automatic / Manual, hours, dates, week by week), saved from here. */
export function VoeTab({ course, canEdit, onDaily }: { course: { id: string; code: string }; canEdit: boolean; onDaily?: () => void }) {
  return <div className="space-y-2">
    {canEdit ? null : <p className="text-xs text-foreground-500">Only an RTO Manager can save changes to the VoE master calendar.</p>}
    <VoeCalendarEditor course={course} inline onClose={() => undefined}
      dailyStep={canEdit && onDaily ? { label: "Regular batches (CoE and VoE)", onClick: onDaily } : undefined} />
  </div>;
}

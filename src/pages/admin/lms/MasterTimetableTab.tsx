// Master calendar of a course (LMS > Courses > a course > Master calendar): one start date gives every unit its start
// and end date, in whole 7-day weeks, one unit after another, with term breaks left out. Staff change a unit's weeks, move
// units up and down and add term breaks; the server (public.rto_master_timetable) calculates the dates and refuses an
// order that puts a unit before one it needs.
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { LOAD_HOURS, shortDate } from "@/pages/admin/lib/rto";
import MasterCyclesPanel, { FillSchoolBreaksButton } from "./MasterCyclesPanel";
import CourseHolidaysPanel from "./CourseHolidaysPanel";
import { COE_HOURS, CyclesUnavailable, cyclesCall, fixedWeeks, planTill, type CyclePlan } from "@/pages/admin/lib/masterCycles";
import { listHolidays } from "@/lib/hrmsApi";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { addDays, weekHoursOf, defaultWeekFor, isVoe, weeklyTarget, layoutMaster, blockGroups, masterWeekCall, sameWeek, type MasterCalendar, type MasterWeek, type MasterWeekSet, type UnitLayout, type DaySession } from "@/pages/admin/lib/masterWeek";
import MasterWeekBar, { UnitClassesPanel } from "./MasterWeekBar";
import SuggestWeekButton from "./SuggestWeekButton";
import MasterDayDialog from "./MasterDayDialog";

interface Row {
  unitId: string; code: string; name: string; unitType: string; hours: number | null; weeks: number;
  startDate: string | null; endDate: string | null; prerequisites: string[]; inMaster: boolean;
  /** MASTER-BLOCKS: the block (units with the same number start together), hours a week in it, gap and extra days. */
  block?: number | null; hoursWeek?: number | null; gapDays?: number; extDays?: number;
}
/** One row of the order sent to the server (MASTER-BLOCKS: with its block keys). */
type Item = { unitId: string; weeks: number; block?: number | null; hoursWeek?: number | null; gapDays?: number; extDays?: number };
const itemOf = (row: Row, weeks = Number(row.weeks)): Item => ({ unitId: row.unitId, weeks, block: row.block ?? null, hoursWeek: row.hoursWeek == null ? null : Number(row.hoursWeek),
  // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
  gapDays: Number(row.gapDays ?? 0), extDays: Number(row.extDays ?? 0) });
/** The order as the server takes it: block keys only when set. */
const toRows = (items: Item[]) => items.map(i => ({ unitId: i.unitId, weeks: i.weeks, ...(i.block != null ? { block: i.block } : {}), ...(i.hoursWeek != null ? { hoursWeek: i.hoursWeek } : {}),
  ...(i.gapDays ? { gapDays: i.gapDays } : {}), ...(i.extDays ? { extDays: i.extDays } : {}) }));
interface Break { id: string; label: string; startDate: string; endDate: string; courseId: string | null }
interface Master {
  courseId: string; saved: boolean; startDate: string | null; endDate: string | null; rows: Row[]; problems: string[]; canEdit: boolean; breaks: Break[];
  /** The cycle on screen (the master repeats), the next one when it has been created, and whether it is time to create it. */
  cycle?: number; next?: { cycle: number; startDate: string; endDate: string } | null; nextDue?: boolean;
}

async function call(action: "get" | "preview" | "save", data: Record<string, unknown>): Promise<Master> {
  const { data: out, error } = await supabase.rpc("rto_master_timetable", { p_action: action, p_data: data });
  if (error) throw new Error(error.message);
  return out as Master;
}
const days = (from: string, to: string) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000) + 1;
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): how a timetable's days and hours are named; no configurable value.
const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// WEEKLY-HOURS: a timetable is shown by its days and its hours a week (no hours a day).
const fmtWeek = (h: number) => (Math.round(h * 100) / 100).toString();
const daysLabel = (days: number[]) => { const s = [...days].sort((a, b) => a - b); return s.length > 2 && s.every((d, i) => i === 0 || d === s[i - 1] + 1) ? `${DAY[s[0] - 1]}–${DAY[s[s.length - 1] - 1]}` : s.map(d => DAY[d - 1]).join(", "); };
const fmtH = (h: number) => (Math.round(h * 100) / 100).toString();
const weeksLabel = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
/** Does unit `a` need unit `b` first (b is one of a's prerequisites)? */
const needs = (a: Row | undefined, b: Row | undefined) => !!a && !!b && a.prerequisites.some(code => code.trim().toUpperCase() === b.code.trim().toUpperCase());
/** Is this unit a prerequisite of any other unit on the course? */
const isPrereq = (row: Row | undefined, all: Iterable<Row>) => !!row && [...all].some(other => other !== row && needs(other, row));
/**
 * Weekly Calendar order (owner, 2026-11-20: "we teach all prereqs first before starting the course"): every unit that is a
 * prerequisite of another unit comes first, as one block, then the rest of the course. Inside each block a unit still follows
 * the units it needs. Stable: units keep their order otherwise; a loop is left as it is.
 */
function prerequisitesFirst(order: Item[], rows: Map<string, Row>) {
  const sortBlock = (block: typeof order) => {
    const left = [...block];
    const out: typeof order = [];
    while (left.length) {
      const i = left.findIndex(item => !left.some(other => other !== item && needs(rows.get(item.unitId), rows.get(other.unitId))));
      out.push(...left.splice(i < 0 ? 0 : i, 1));
    }
    return out;
  };
  const all = [...rows.values()];
  const prereqs = order.filter(item => isPrereq(rows.get(item.unitId), all));
  return [...sortBlock(prereqs), ...sortBlock(order.filter(item => !prereqs.includes(item)))];
}
const input = "rounded-lg border border-background-300 bg-background-50 px-2 py-1.5 text-sm";
const th = "px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500";

// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
export default function MasterTimetableTab({ courseId, courseCode, onSaved, calendar = "coe" }: { courseId: string; courseCode: string; onSaved?: () => void; calendar?: MasterCalendar }) {
  const [master, setMaster] = useState<Master | null>(null);
  const [start, setStart] = useState("");
  const [order, setOrder] = useState<Item[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Qualification cycles (all scheduled at once): saved with the master calendar.
  // A course without a saved plan starts at 10 cycles (owner, 2026-11-30); a saved plan keeps its own.
  const [cycles, setCycles] = useState(10);
  const [plan, setPlan] = useState<CyclePlan | null>(null);
  const request = useRef(0);
  // The start date the term breaks were filled for: the Fill button is greyed out until the start date changes.
  const [filledFor, setFilledFor] = useState<string | null>(null);

  const apply = (data: Master) => {
    setMaster(data);
    setOrder(data.rows.map(row => itemOf(row)));
  };
  /** Ask the server for the dates of the order on screen (nothing is saved). */
  const preview = useCallback(async (nextStart: string, nextOrder: Item[]) => {
    const mine = ++request.current;
    try {
      const data = await call("preview", { courseId, startDate: nextStart, rows: toRows(nextOrder) });
      if (mine === request.current) { setMaster(current => ({ ...data, saved: current?.saved ?? false })); setError(""); }
    } catch (e) { if (mine === request.current) setError(e instanceof Error ? e.message : "The dates could not be calculated."); }
  }, [courseId]);
  const load = useCallback(async () => {
    setError("");
    try {
      const data = await call("get", { courseId }); apply(data); setStart(data.startDate ?? ""); setDirty(false);
      setFilledFor(data.breaks.some(b => b.courseId === courseId) ? data.startDate : null);
      const cyclePlan = await cyclesCall("get", { courseId }).catch(() => null);
      if (cyclePlan) { setPlan(cyclePlan); setCycles(cyclePlan.saved ? cyclePlan.cyclesPlanned : 10); }
      // A unit listed before one of its prerequisites is moved after it; staff save to keep the new order.
      const current = data.rows.map(row => itemOf(row));
      // The prerequisite units come first. Weeks start at your RTO hours ÷ 20 (CoE) for a unit without weeks yet; weeks staff set by
      // changing a unit's dates are kept (owner, 2026-11-30: start / end date pickers per unit).
      // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
      const sorted = prerequisitesFirst(data.rows.map(row => itemOf(row, Number(row.weeks) > 0 ? Number(row.weeks) : fixedWeeks(row.hours, Number(row.weeks)))), new Map(data.rows.map(row => [row.unitId, row])));
      const moved = sorted.some((item, i) => item.unitId !== current[i].unitId);
      const reweeked = sorted.some(item => item.weeks !== current.find(row => row.unitId === item.unitId)?.weeks);
      if (moved || reweeked) {
        setOrder(sorted); setDirty(true);
        setNotice([moved ? "Prerequisite units were moved to the start of the course." : "", reweeked ? `Units without weeks were given their RTO hours ÷ ${COE_HOURS}.` : "", "Save to keep this."].filter(Boolean).join(" "));
        if (sorted.every(row => row.weeks > 0)) void preview(data.startDate ?? "", sorted);
      }
    }
    catch (e) { setError(e instanceof Error ? e.message : "The master calendar could not be loaded."); }
  }, [courseId, preview]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const change = (nextStart: string, nextOrder: Item[]) => {
    setStart(nextStart); setOrder(nextOrder); setDirty(true); setNotice("");
    if (nextOrder.every(row => row.weeks > 0)) void preview(nextStart, nextOrder);
  };
  // A unit cannot go above a unit it needs, nor below a unit that needs it.
  // Nor can a prerequisite unit go below a unit that is not one (all prerequisites are taught first).
  const moveBlocked = (index: number, by: -1 | 1) => {
    const to = index + by;
    if (to < 0 || to >= order.length) return true;
    const self = byId.get(order[index].unitId), other = byId.get(order[to].unitId);
    const [upper, lower] = by < 0 ? [other, self] : [self, other];
    return needs(upper, lower) || (isPrereq(upper, byId.values()) && !isPrereq(lower, byId.values()));
  };
  const move = (index: number, by: -1 | 1) => {
    const to = index + by;
    if (moveBlocked(index, by)) return;
    const next = [...order]; [next[index], next[to]] = [next[to], next[index]];
    change(start, next);
  };
  // DRAG-ORDER (owner, 2026-12-02: "drag and drop units up or down without the arrows, and a box to type where a unit goes"): a unit moves to
  // any place; the order is refused when a unit would come before a unit it needs, or a prerequisite unit after an ordinary one.
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const moveTo = (from: number, to: number) => {
    if (busy || from === to || to < 0 || to >= order.length) return;
    const next = [...order]; const [item] = next.splice(from, 1); next.splice(to, 0, item);
    const rows = next.map(o => byId.get(o.unitId));
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      if (needs(rows[i], rows[j])) { setError(`${rows[i]?.code} needs ${rows[j]?.code} first: it can't go there.`); return; }
      if (isPrereq(rows[j], byId.values()) && !isPrereq(rows[i], byId.values())) { setError(`${rows[j]?.code} is a prerequisite unit: prerequisite units are taught first.`); return; }
    }
    setError("");
    change(start, next);
  };


  const save = async () => {
    if (busy || !master?.canEdit) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await call("save", { courseId, startDate: start, rows: toRows(order) }); apply(data);
      // Saving keeps only the current cycle: the later ones are built again for the cycles chosen (and the term breaks now).
      let note = "Master calendar saved.";
      // the weekly timetable and the units' own ones (MASTER-WEEKLY-TIMETABLE)
      // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
      const savedWeek = await masterWeekCall("save", { courseId, calendar, week, units: Object.entries(own).filter(([id, w]) => !sameWeek(w, week) && byId.has(id)).map(([unitId, w]) => ({ unitId, ...w })), days: dayClasses });
      if (savedWeek.missing) note += " The weekly timetable is kept once the database change for it is released (the unit dates are saved).";
      else setWeekSet(savedWeek);
      try { setPlan(await cyclesCall("set", { courseId, cycles })); }
      catch (e) { if (!(e instanceof CyclesUnavailable)) throw e; note += " " + e.message; }
      setDirty(false); setNotice(note); onSaved?.();
    }
    catch (e) { setError(e instanceof Error ? e.message : "The master calendar was not saved."); }
    finally { setBusy(false); }
  };



  const removeBreak = async (item: Break) => {
    if (busy || !window.confirm(`Remove the term break "${item.label}" (${shortDate(item.startDate)} to ${shortDate(item.endDate)})? The unit dates will move.`)) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.from("academic_breaks").delete().eq("id", item.id);
    setBusy(false);
    if (e) { setError(e.message); return; }
    setDirty(true);
    await preview(start, order);
  };

  const byId = useMemo(() => new Map((master?.rows ?? []).map(row => [row.unitId, row])), [master]);

  // MASTER-WEEKLY-TIMETABLE (owner, 2026-12-03: "hours must always match the master"; "merge the master unit table and the weekly table as
  // one"): the weekly timetable (a unit may have its own) lays every unit's classes out from its start until its hours are reached; the unit
  // ends on its last class, so its weeks (and every date after it) follow the hours. Dates are no longer typed.
  // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit dates from hours and the weekly timetable; no configurable value.
  const [weekSet, setWeekSet] = useState<MasterWeekSet | null>(null);
  const [week, setWeek] = useState<MasterWeek>(() => defaultWeekFor(calendar));
  const [own, setOwn] = useState<Record<string, MasterWeek>>({});
  // MASTER-DAY-CLASSES (owner, 2026-12-03): dates with their own sessions ([] = no class), and the day whose popup is open
  // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
  const [dayClasses, setDayClasses] = useState<Record<string, DaySession[]>>({});
  const [dayOpen, setDayOpen] = useState<{ unitId: string; date: string } | null>(null);
  const [openUnits, setOpenUnits] = useState<Set<string>>(new Set());
  const [holidays, setHolidays] = useState<Map<string, string>>(new Map());
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let live = true;
    void masterWeekCall("get", { courseId, calendar }).then(set => {
      if (!live) return;
      setWeekSet(set); setWeek(set.week ?? defaultWeekFor(calendar));
      setOwn(Object.fromEntries(set.units.map(u => [u.unitId, { weekdays: u.weekdays, start: u.start, end: u.end, roomId: u.roomId, trainerId: u.trainerId }])));
      setDayClasses(set.days ?? {});
    // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    }).catch(e => { if (live) { setWeekSet({ canEdit: false, week: null, units: [], days: {} }); setError(e instanceof Error ? e.message : "The weekly timetable could not be loaded."); } });
    rtoFlow<LocationRooms[]>("locations_rooms").then(l => { if (live) setRooms(l.flatMap(x => x.rooms.filter(r => r.isActive).map(r => ({ id: r.id, name: `${r.name} · ${x.name}` })))); }).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then(s => { if (live) setStaff(s.map(x => ({ id: x.id, name: x.name }))); }).catch(() => undefined);
    return () => { live = false; };
  }, [courseId, calendar]);
  // Public holidays (confirmed, not optional) from the course start, less the ones this course teaches on.
  useEffect(() => {
    if (!start) return;
    let live = true;
    void Promise.all([listHolidays(start, addDays(start, 1095)), supabase.from("course_holiday_teaching").select("holiday_date").eq("course_id", courseId)])
      .then(([list, taught]) => {
        if (!live) return;
        const teach = new Set(((taught.data ?? []) as { holiday_date: string }[]).map(r => r.holiday_date));
        // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
        setHolidays(new Map(list.filter(h => h.status === "confirmed" && !h.isOptional && !teach.has(h.date)).map(h => [h.date, h.name])));
      }).catch(() => undefined);
    return () => { live = false; };
  }, [start, courseId]);
  const breaks = useMemo(() => (master?.breaks ?? []).filter(b => !b.courseId || b.courseId === courseId), [master, courseId]);
  const inBreak = useCallback((d: string) => breaks.some(b => d >= b.startDate && d <= b.endDate), [breaks]);
  const off = useCallback((d: string) => breaks.find(b => d >= b.startDate && d <= b.endDate)?.label ?? holidays.get(d) ?? null, [breaks, holidays]);
  const weekOf = useCallback((unitId: string) => own[unitId] ?? week, [own, week]);
  const layout = useMemo(() => (!start || !weekSet || !master ? new Map<string, UnitLayout & { weeks: number; blockStart: string; naturalStart: string; lastClass: string }>()
    // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
    : layoutMaster(start, order.map(o => ({ unitId: o.unitId, hours: byId.get(o.unitId)?.hours ?? null, block: o.block, hoursWeek: o.block != null && order.filter(x => x.block === o.block).length > 1 ? o.hoursWeek : null,
        gapDays: o.gapDays, extDays: o.extDays })), weekOf, inBreak, off, d => dayClasses[d])), [start, weekSet, master, order, byId, weekOf, inBreak, off, dayClasses]);
  // The master's weeks follow the hours: when they differ, the order takes the new weeks (and the server works out the same dates).
  useEffect(() => {
    if (!layout.size || busy || !master?.canEdit) return;
    if (!order.every(o => layout.has(o.unitId))) return;
    const next = order.map(o => ({ ...o, weeks: layout.get(o.unitId)?.weeks ?? o.weeks }));
    if (next.every((o, i) => o.weeks === order[i].weeks)) return;
    setOrder(next); setDirty(true);
    setNotice("The unit dates now follow their hours and the weekly timetable. Save to keep them.");
    void preview(start, next);
  }, [layout, order, busy, start, preview, master?.canEdit]);
  const weekChanged = (next: MasterWeek) => { setWeek(next); setDirty(true); setNotice(""); };
  // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
  const dayApplied = (dates: string[], sessions: DaySession[] | null) => {
    setDayClasses(cur => { const out = { ...cur }; for (const d of dates) { if (sessions) out[d] = sessions; else delete out[d]; } return out; });
    setDirty(true); setNotice("");
  };
  const ownChanged = (unitId: string, next: MasterWeek | null) => {
    setOwn(cur => { const out = { ...cur }; if (next) out[unitId] = next; else delete out[unitId]; return out; });
    setDirty(true); setNotice("");
  };
  // MASTER-BLOCKS (owner, 2026-12-04: "Coe max 20 hrs weekly ... so we can take more than one unit in it"; "for each block start and end date
  // can be changed but based on change whole calendar can be shifted"): a block number puts units together (they start on the same day and
  // share the week, each at its hours a week); a block's start and end can be moved later, and every later block moves with it.
  // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): block, hours a week, block start and end; at most lms.coe_weekly_study_hours (20) h a block; no value of its own.
  const membersOf = (list: Item[], block: number | null | undefined) => block == null ? [] : list.filter(x => x.block === block);
  const setBlock = (index: number, value: number | null) => {
    const next = order.map((x, i) => i === index ? { ...x, block: value, hoursWeek: value == null ? null : x.hoursWeek } : x);
    const members = membersOf(next, value);
    if (members.length > 1) {
      const share = Math.round((weeklyTarget(calendar) / members.length) * 100) / 100;
      // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
      for (let i = 0; i < next.length; i++) if (next[i].block === value && next[i].hoursWeek == null) next[i] = { ...next[i], hoursWeek: share };
    }
    change(start, next);
  };
  const setHoursWeek = (index: number, value: number | null) => change(start, order.map((x, i) => i === index ? { ...x, hoursWeek: value } : x));
  /** The units of the block a line is in (the line itself when it has no block). */
  const groupOf = (index: number) => blockGroups(order.map((x, i) => ({ ...x, index }))).find(g => g.some(x => x.index === index)) ?? [];
  // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
  const setBlockDays = (index: number, key: "gapDays" | "extDays", days: number) => {
    const ids = new Set(groupOf(index).map(x => x.unitId));
    // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
    change(start, order.map(x => ids.has(x.unitId) ? { ...x, [key]: Math.max(0, days) } : x));
  };
  // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
  const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
  const setBlockStart = (index: number, date: string) => {
    const lay = layout.get(order[index].unitId);
    if (!lay || !date) return;
    if (date < lay.naturalStart) { setError(`This block can't start before ${shortDate(lay.naturalStart)}: the block before it ends the day before.`); return; }
    setError(""); setBlockDays(index, "gapDays", daysBetween(lay.naturalStart, date));
  };
  const setBlockEnd = (index: number, date: string) => {
    const last = groupOf(index).map(x => layout.get(x.unitId)?.lastClass ?? "").sort().pop() ?? "";
    if (!last || !date) return;
    if (date < last) { setError(`This block can't end before ${shortDate(last)}: its last class is that day.`); return; }
    setError(""); setBlockDays(index, "extDays", daysBetween(last, date));
  };
  // Units in the order on screen, each followed by the term breaks that begin before the next unit starts.
  const lines = useMemo(() => {
    const rows = order.map(item => byId.get(item.unitId)).filter((row): row is Row => !!row);
    const breaks = (master?.breaks ?? []).filter(item => !master?.endDate || item.startDate <= master.endDate);
    const used = new Set<string>();
    const out: ({ kind: "unit"; row: Row; index: number } | { kind: "break"; item: Break })[] = [];
    rows.forEach((row, index) => {
      if (row.startDate) for (const item of breaks) if (!used.has(item.id) && item.startDate < row.startDate) { used.add(item.id); out.push({ kind: "break", item }); }
      out.push({ kind: "unit", row, index });
    });
    for (const item of breaks) if (!used.has(item.id) && start) out.push({ kind: "break", item });
    return out;
  }, [order, byId, master, start]);

  if (!master) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="table" rows={6} columns={6} label="Loading the master calendar" />;
  const canEdit = master.canEdit;
  const totalWeeks = order.reduce((sum, row) => sum + (row.weeks || 0), 0);
  const totalHours = master.rows.reduce((sum, row) => sum + (row.hours ?? 0), 0);
  const perWeek = (row: Row, index: number) => row.hours && order[index]?.weeks > 0 ? row.hours / order[index].weeks : null;
  // MASTER-BLOCKS: the units of a block add up (they share the week)
  // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): a block's hours a week add up; no configurable value.
  const need = Math.max(0, ...blockGroups(order.map((item, index) => ({ ...item, index }))).map(g => g.reduce((n, item) => {
    const row = byId.get(item.unitId); return n + (row ? perWeek(row, item.index) ?? 0 : 0); }, 0)));
  /** The most class hours a week an intake can have (VoE hours a week). */
  const maxWeek = LOAD_HOURS.voe;
  // rule-policy: technical week-hours-exact 2026-12-03 owner (WEEK-HOURS-EXACT): a CoE week (Regular and PreReq) is exactly lms.coe_weekly_study_hours (20) h, a VoE week exactly lms.voe_weekly_study_hours (40) h; no value of its own.
  const weekOk = Math.abs(weekHoursOf(week) - weeklyTarget(calendar)) <= 0.01;
  const blocked = busy || !start || !order.length || order.some(row => !(row.weeks > 0)) || master.problems.length > 0 || Math.abs(weekHoursOf(week) - weeklyTarget(calendar)) > 0.01;

  const small = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-50";
  const fact = (label: string, value: string, warn = false) => <span className="whitespace-nowrap"><span className="text-foreground-500">{label}</span> <b className={warn ? "text-red-700" : "text-foreground-900"}>{value}</b></span>;
  const dayUnit = dayOpen ? byId.get(dayOpen.unitId) : undefined;
  const dayLay = dayOpen ? layout.get(dayOpen.unitId) : undefined;
  const sameDow = (a: string, b: string) => new Date(a + "T00:00:00Z").getUTCDay() === new Date(b + "T00:00:00Z").getUTCDay();
  return <div className="space-y-3">
    {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value. */}
    {dayOpen && dayUnit ? <MasterDayDialog key={dayOpen.date} date={dayOpen.date} unitCode={dayUnit.code} unitHours={dayUnit.hours}
      classes={(dayLay?.classes ?? []).filter(c => c.date === dayOpen.date)} week={weekOf(dayOpen.unitId)} edited={!!dayClasses[dayOpen.date]}
      unitDates={[...new Set((dayLay?.classes ?? []).map(c => c.date).filter(d => sameDow(d, dayOpen.date)))]}
      calendarDates={[...new Set([...layout.values()].flatMap(l => l.classes.map(c => c.date)).filter(d => sameDow(d, dayOpen.date)))]}
      onApply={dayApplied} onClose={() => setDayOpen(null)} /> : null}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-background-200 bg-background-100/60 px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <label className="flex items-center gap-2 text-xs font-semibold text-foreground-700">Start
          <input type="date" aria-label="Start date" className={input + " py-1"} value={start} disabled={!canEdit || busy} onChange={e => change(e.target.value, order)} />
        </label>
        <span title="The course has no end: the units start again in the next cycle">{fact("This cycle ends", master.endDate ? shortDate(master.endDate) : "—")}</span>
        {fact("Units", String(order.length))}
        {fact("Weeks", weeksLabel(totalWeeks))}
        {fact("Hours", totalHours.toLocaleString())}
        {fact("Max a week", need ? need.toFixed(1).replace(/\.0$/, "") + " h" : "—", need > maxWeek)}
      </div>
      {canEdit ? <div className="flex items-center gap-2">
        <span className="text-xs text-foreground-500" role="status">{dirty ? "Unsaved changes" : master.saved ? "Saved" : "Not saved yet"}</span>
        <button type="button" disabled={blocked || (!dirty && master.saved)} onClick={() => void save()}
          className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
      </div> : null}
    </div>
    {/* How many cycles (or calendar till): right under the start date, as in the course setup (owner, 2026-11-30). */}
    <MasterCyclesPanel cycles={cycles} onCycles={value => { setCycles(value); setDirty(true); setNotice(""); }} start={start} cycleEnd={master.endDate} plan={plan}
      canEdit={canEdit} busy={busy} />
    {canEdit ? <div className="flex flex-wrap items-center gap-1">
      {canEdit ? <FillSchoolBreaksButton courseId={courseId} from={start} to={planTill(start, master.endDate, cycles, plan).till} disabled={busy} filled={!!start && filledFor === start}
        onAdded={async () => { setFilledFor(start); setDirty(true); setNotice("Term breaks added: save to move the dates past them."); if (order.every(row => row.weeks > 0)) await preview(start, order); }} /> : null}
      {!start ? <span className="ml-2 text-xs text-foreground-500">Enter the start date: every unit gets its dates. Fill the term breaks first.</span> : null}
    </div> : null}

    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
    {master.problems.length ? <ul role="alert" className="list-disc rounded-lg border border-red-200 bg-red-50 py-2 pl-8 pr-3 text-sm text-red-700">
      {master.problems.map(problem => <li key={problem}>{problem}</li>)}</ul> : null}
    {master.rows.some(row => !row.inMaster) && master.saved ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      Units added to the course since the last save are at the end of the list. Move them if needed, then save.</p> : null}


    <CourseHolidaysPanel courseId={courseId} courseCode={courseCode} from={start} to={planTill(start, master.endDate, cycles, plan).till} canEdit={canEdit} />
    {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit dates from hours and the weekly timetable; no configurable value. */}
    {/* WEEK-THEN-UNITS (owner, 2026-12-03: "combine the weekly calendar with the master table: ask the 7 days first, then attach it to all
        units"; chose "Step: week first, then units"): step 1 is the 7-day week (exactly 20 h CoE / 40 h VoE); step 2, the units table, opens
        once the week is right, every unit taking its classes from it. */}
    {/* // rule-policy: technical week-then-units 2026-12-03 owner (WEEK-THEN-UNITS): the week first, the units once it has its exact hours; no configurable value. */}
    <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-foreground-600"><span className={`grid h-5 w-5 place-items-center rounded-full text-[11px] ${weekOk ? "bg-green-600 text-white" : "bg-primary-600 text-white"}`}>{weekOk ? "✓" : "1"}</span>Step 1 · The week (7 days)</p>
    <MasterWeekBar week={week} onChange={weekChanged} rooms={rooms} staff={staff} disabled={!canEdit || busy} target={weeklyTarget(calendar)} voe={isVoe(calendar)}
      action={canEdit ? <SuggestWeekButton courseId={courseId} calendar={calendar} disabled={busy || dirty} onSaved={set => { setWeekSet(set); setWeek(set.week ?? defaultWeekFor(calendar)); setNotice("Suggested week saved."); }} /> : null} />
    <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-foreground-600"><span className={`grid h-5 w-5 place-items-center rounded-full text-[11px] ${weekOk ? "bg-primary-600 text-white" : "bg-background-200 text-foreground-600"}`}>2</span>Step 2 · Every unit on this week</p>
    {!weekOk ? <p className="rounded-lg border border-dashed border-background-300 bg-background-100/60 px-3 py-6 text-center text-sm text-foreground-600" data-testid="units-wait-for-week">
      Set the week to {weeklyTarget(calendar)} h first ({isVoe(calendar) ? "VoE" : "CoE"}): then every unit gets its classes from it here.</p>
    : !order.length ? <p className="py-10 text-center text-sm text-foreground-500">This course has no active units. Add units first.</p> : <div className="overflow-x-auto rounded-lg border border-background-200">
      <table className="w-full min-w-[700px] text-sm">
        <thead className="sticky top-0 z-[1] border-b border-background-200 bg-background-100"><tr>
          <th className={th + " w-10"}>#</th><th className={th}>Unit</th>
          {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
          <th className={th + " text-right"} title="Your RTO hours">Hours</th><th className={th}>Timetable</th>
          {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
          <th className={th + " text-right"} title="Classes laid out from the weekly timetable">Classes</th><th className={th} title="The classes add up to the unit's hours">Planned</th>
          <th className={th}>Starts</th><th className={th}>Ends</th>{canEdit ? <th className={th + " w-16"}><span className="sr-only">Move</span></th> : null}<th className={th + " w-10"}><span className="sr-only">Classes</span></th>
        </tr></thead>
        <tbody>{lines.map(line => line.kind === "break" ? <tr key={"break:" + line.item.id} className="border-b border-amber-200 bg-amber-50 text-amber-950">
          <td className="px-2 py-2 text-center"><i className="ri-calendar-close-line" aria-hidden="true" /></td>
          <td className="px-2 py-2 font-semibold" colSpan={2}>{line.item.label}<span className="ml-2 text-xs font-normal">Term break{line.item.courseId ? "" : " · all courses"}</span></td>
          {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
          <td className="px-2 py-2 text-xs" colSpan={3}>{weeksLabel(days(line.item.startDate, line.item.endDate) / 7)} weeks · no classes</td>
          <td className="whitespace-nowrap px-2 py-2">{shortDate(line.item.startDate)}</td><td className="whitespace-nowrap px-2 py-2">{shortDate(line.item.endDate)}</td>
          {canEdit ? <td className="px-2 py-2 text-right">{line.item.courseId ? <button type="button" disabled={busy} onClick={() => void removeBreak(line.item)} aria-label={`Remove ${line.item.label}`}
            className="rounded p-1 text-red-700 hover:bg-amber-200 disabled:opacity-50"><i className="ri-delete-bin-line" aria-hidden="true" /></button> : null}</td> : null}<td />
        </tr> : <Fragment key={line.row.unitId}><tr className={"border-b border-background-100 align-top hover:bg-background-100/60 " + (line.row.inMaster || !master.saved ? "" : "bg-amber-50")
            + (dropAt === line.index && dragFrom !== null && dragFrom !== line.index ? (dragFrom > line.index ? " border-t-2 border-t-primary-500" : " border-b-2 border-b-primary-500") : "")
            + (dragFrom === line.index ? " opacity-50" : "")}
          /* // rule-policy: technical drag-order 2026-12-02 owner (DRAG-ORDER): the unit order changed by drag or typed place; prerequisite rules checked. No configurable value. */
          draggable={canEdit && !busy} onDragStart={e => { setDragFrom(line.index); e.dataTransfer.effectAllowed = "move"; }}
          onDragOver={e => { if (dragFrom === null) return; e.preventDefault(); setDropAt(line.index); }}
          onDrop={e => { e.preventDefault(); if (dragFrom !== null) moveTo(dragFrom, line.index); setDragFrom(null); setDropAt(null); }}
          onDragEnd={() => { setDragFrom(null); setDropAt(null); }}>
          <td className="px-2 py-2.5 text-foreground-500 tabular-nums">{canEdit ? <span className="inline-flex items-center gap-1">
            <i className="ri-draggable cursor-grab text-foreground-400" aria-hidden="true" title="Drag to move" />
            {/* // rule-policy: technical drag-order 2026-12-02 owner (DRAG-ORDER): the unit order changed by drag or typed place; prerequisite rules checked. No configurable value. */}
            <input type="number" min={1} max={order.length} key={`${line.row.unitId}-${line.index}`} defaultValue={line.index + 1} disabled={busy}
              aria-label={`${line.row.code}: place in the order`} title="Type where this unit goes, then Enter"
              onKeyDown={e => { if (e.key === "Enter") { const v = Number((e.target as HTMLInputElement).value); if (v >= 1) moveTo(line.index, Math.min(v, order.length) - 1); } }}
              onBlur={e => { const v = Number(e.target.value); if (v >= 1 && v - 1 !== line.index) moveTo(line.index, Math.min(v, order.length) - 1); else e.target.value = String(line.index + 1); }}
              className="w-12 rounded border border-background-300 bg-white px-1 py-0.5 text-center text-xs" /></span> : line.index + 1}</td>
          <td className="px-2 py-2.5">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-semibold text-foreground-950">{line.row.code}</span>
              <span className={"rounded-full px-1.5 py-px text-2xs font-semibold " + (line.row.unitType === "core" ? "bg-primary-100 text-primary-800" : "bg-background-200 text-foreground-700")}>{line.row.unitType === "core" ? "Core" : "Elective"}</span>
            </span>
            <span className="block text-foreground-700">{line.row.name}</span>
            {line.row.prerequisites.length ? <span className="mt-0.5 block text-xs text-foreground-500"><i className="ri-git-merge-line mr-1" aria-hidden="true" />After {line.row.prerequisites.join(", ")}</span> : null}
          </td>
          <td className="px-2 py-2.5 text-right tabular-nums">{line.row.hours ?? "—"}</td>
          {(() => {
            // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit dates from hours and the weekly timetable; no configurable value.
            const lay = layout.get(line.row.unitId), w = weekOf(line.row.unitId), mine = !!own[line.row.unitId];
            const ok = lay && line.row.hours != null && Math.abs(lay.planned - line.row.hours) < 0.01;
            return <>
              {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
              <td className="px-2 py-2.5"><span className="block whitespace-nowrap text-foreground-900">{daysLabel(w.weekdays)} · {fmtWeek(weekHoursOf(w))} h a week</span>
                {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
                <span className={"block text-xs font-semibold " + (mine ? "text-primary-700" : "text-foreground-500")}>{mine ? "Own timetable" : "Weekly timetable"}</span>
                {/* // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): block, hours a week, block start and end; at most lms.coe_weekly_study_hours (20) h a block; no value of its own. */}
                {calendar === "coe" ? <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-foreground-600">
                  <label className="inline-flex items-center gap-1" title="Units with the same block number start together and share the week">Block
                    <input type="number" min={1} max={999} value={order[line.index]?.block ?? ""} disabled={!canEdit || busy} aria-label={`${line.row.code}: block`} placeholder="–"
                      onChange={e => setBlock(line.index, e.target.value === "" ? null : Math.max(1, Math.min(999, Math.round(Number(e.target.value)))))}
                      className="w-12 rounded border border-background-300 bg-white px-1 py-0.5 text-center" data-testid="master-block" /></label>
                  {membersOf(order, order[line.index]?.block).length > 1 ? <label className="inline-flex items-center gap-1">
                    {/* // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value. */}
                    <input type="number" min={0.5} max={weeklyTarget(calendar)} step={0.5} value={order[line.index]?.hoursWeek ?? ""} disabled={!canEdit || busy} aria-label={`${line.row.code}: hours a week`}
                      onChange={e => setHoursWeek(line.index, e.target.value === "" ? null : Number(e.target.value))}
                      /* // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value. */
                      className="w-14 rounded border border-background-300 bg-white px-1 py-0.5 text-center" data-testid="master-hours-week" />h a week</label> : null}
                </span> : null}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{lay?.classes.length ?? "—"}</td>
              {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
              <td className={"whitespace-nowrap px-2 py-2.5 font-semibold " + (ok ? "text-green-700" : "text-red-700")}>{lay ? <>{ok ? <i className="ri-check-line mr-1" aria-hidden="true" /> : null}{fmtH(lay.planned)} / {line.row.hours ?? "—"} h</> : "—"}</td>
              <td className="whitespace-nowrap px-2 py-2.5 text-foreground-950">{line.index === 0 && canEdit ? <input type="date" aria-label="Course start date" className={input + " py-1"} value={start} disabled={busy} onChange={e => change(e.target.value, order)} />
                // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): a block starts later by its gap days; every later block moves; no configurable value.
                : canEdit && lay && calendar === "coe" && groupOf(line.index)[0]?.index === line.index ? <input type="date" aria-label={`${line.row.code}: block start`} className={input + " py-1"} value={lay.blockStart} min={lay.naturalStart}
                    disabled={busy} onChange={e => setBlockStart(line.index, e.target.value)} data-testid="master-block-start" />
                : (lay ? shortDate(lay.classes[0]?.date ?? lay.startDate) : line.row.startDate ? shortDate(line.row.startDate) : "—")}</td>
              <td className="whitespace-nowrap px-2 py-2.5">{(() => {
                // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): a block ends later by its extra days; every later block moves; no configurable value.
                const g = groupOf(line.index); const lastOfBlock = g[g.length - 1]?.index === line.index;
                const blockEnd = g.map(x => layout.get(x.unitId)?.endDate ?? "").sort().pop() ?? "";
                const lastClass = g.map(x => layout.get(x.unitId)?.lastClass ?? "").sort().pop() ?? "";
                return canEdit && lay && calendar === "coe" && lastOfBlock ? <input type="date" aria-label={`${line.row.code}: block end`} className={input + " py-1"} value={blockEnd} min={lastClass}
                    disabled={busy} onChange={e => setBlockEnd(line.index, e.target.value)} data-testid="master-block-end" />
                  : <span className="block font-semibold text-foreground-950">{lay ? shortDate(lay.endDate) : line.row.endDate ? shortDate(line.row.endDate) : "—"}</span>;
              })()}
                {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
                <span className="block text-2xs text-foreground-500">{order[line.index]?.extDays ? `+${order[line.index]?.extDays} day${order[line.index]?.extDays === 1 ? "" : "s"} after the hours` : "from the hours"}</span></td>
            </>;
          })()}
          {canEdit ? <td className="whitespace-nowrap px-2 py-2 text-right">
            <button type="button" disabled={busy || moveBlocked(line.index, -1)} title={line.index > 0 && moveBlocked(line.index, -1) ? "Prerequisite units are taught first, and a unit stays after the units it needs." : undefined} onClick={() => move(line.index, -1)} aria-label={`Move ${line.row.code} up`} className="rounded p-1 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
            <button type="button" disabled={busy || moveBlocked(line.index, 1)} title={line.index < order.length - 1 && moveBlocked(line.index, 1) ? "Prerequisite units are taught first, and a unit stays after the units it needs." : undefined} onClick={() => move(line.index, 1)} aria-label={`Move ${line.row.code} down`} className="rounded p-1 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
          </td> : null}
          <td className="px-2 py-2 text-right"><button type="button" aria-expanded={openUnits.has(line.row.unitId)} aria-label={`${openUnits.has(line.row.unitId) ? "Hide" : "Show"} the classes of ${line.row.code}`}
            onClick={() => setOpenUnits(cur => { const n = new Set(cur); if (n.has(line.row.unitId)) n.delete(line.row.unitId); else n.add(line.row.unitId); return n; })}
            className="rounded-md border border-background-200 p-1.5 text-foreground-700 hover:bg-background-200"><i className={openUnits.has(line.row.unitId) ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-hidden="true" /></button></td>
        </tr>
        {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): a unit's classes week by week and its own timetable; no configurable value. */}
        {openUnits.has(line.row.unitId) ? <tr className="border-b border-background-200 bg-primary-50/30"><td colSpan={canEdit ? 10 : 9} className="px-3 py-3">
          <UnitClassesPanel layout={layout.get(line.row.unitId) ?? null} hours={line.row.hours} week={week} own={own[line.row.unitId] ?? null} rooms={rooms} staff={staff}
            disabled={!canEdit || busy} onOwn={next => ownChanged(line.row.unitId, next)} onPickDay={date => setDayOpen({ unitId: line.row.unitId, date })} />
        </td></tr> : null}
        </Fragment>)}</tbody>
      </table>
    </div>}
    {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
    <p className="text-xs text-foreground-500">Each unit's classes follow the weekly timetable (or its own) from its start until its hours are reached: term breaks and public holidays are skipped and the last class is cut short so the classes add up to the unit's hours exactly. The unit ends on its last class and the next one starts the day after. Change the hours, the timetable or the order and every date after it moves.
      {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
      Prerequisite units are taught first. Every open intake of the course follows these dates{need > maxWeek ? ` (more than ${maxWeek} hours a week cannot be timetabled)` : ""}.</p>
  </div>;
}

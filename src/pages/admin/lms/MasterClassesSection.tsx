// MASTER-WEEKLY-TIMETABLE + MASTER-DAY-CLASSES on the Master VoE, CoE PreReq and VoE PreReq calendars (owner, 2026-12-03: "implement the
// same for Master VoE, Master CoE PreReq and Master VoE PreReq"). The calendar's units in its order, each laid out from the calendar's start
// with the weekly timetable (or the unit's own) until its hours are reached, the last class cut to match; a day changed on its own through its
// popup. Saved per calendar by public.master_week. The calendar's own dates (below, its editor) are kept as they are; where a unit's end from
// the hours differs, the row says so.
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
import LoadingState from "@/components/ui/LoadingState";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, rtoFlow, shortDate, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { listHolidays } from "@/lib/hrmsApi";
import { addDays, defaultWeekFor, isVoe, weeklyTarget, weekHoursOf, layoutMaster, masterWeekCall, sameWeek, type DaySession, type MasterCalendar, type MasterWeek } from "@/pages/admin/lib/masterWeek";
import MasterWeekBar, { UnitClassesPanel } from "./MasterWeekBar";
import SuggestWeekButton from "./SuggestWeekButton";
import MasterDayDialog from "./MasterDayDialog";

interface Unit { unitId: string; code: string; name: string; hours: number | null; startDate: string | null; endDate: string | null }
const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): how a timetable's days and hours are named; no configurable value.
// WEEKLY-HOURS: a timetable is shown by its days and its hours a week (no hours a day).
const fmtWeek = (h: number) => (Math.round(h * 100) / 100).toString();
const daysLabel = (days: number[]) => { const s = [...days].sort((a, b) => a - b); return s.length > 2 && s.every((d, i) => i === 0 || d === s[i - 1] + 1) ? `${DAY[s[0] - 1]}–${DAY[s[s.length - 1] - 1]}` : s.map((d) => DAY[d - 1]).join(", "); };
const fmtH = (h: number) => (Math.round(h * 100) / 100).toString();
const th = "px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500";
const NAMES: Record<MasterCalendar, string> = { coe: "CoE", voe: "VoE", coe_prereq: "CoE PreReq", voe_prereq: "VoE PreReq" };

/** The calendar's units in order with their hours and its start date. */
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
async function loadUnits(courseId: string, calendar: MasterCalendar): Promise<{ start: string; units: Unit[] }> {
  if (calendar === "voe") {
    const [m, v] = await Promise.all([
      supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId } }),
      supabase.rpc("rto_voe_calendar", { p_action: "get", p_data: { courseId } }),
    ]);
    if (m.error) throw new Error(m.error.message);
    const master = m.data as { startDate: string | null; rows: { unitId: string; code: string; name: string; hours: number | null }[] };
    const saved = (v.error ? null : v.data) as { saved: boolean; startDate?: string | null; rows: { unitId: string; cycle?: number; startDate: string; endDate: string }[] } | null;
    const first = (saved?.rows ?? []).filter((r) => (r.cycle ?? 1) === 1).sort((a, b) => a.startDate.localeCompare(b.startDate));
    const byId = new Map(master.rows.map((r) => [r.unitId, r]));
    const units = saved?.saved && first.length
      ? first.map((r) => ({ unitId: r.unitId, code: byId.get(r.unitId)?.code ?? r.unitId, name: byId.get(r.unitId)?.name ?? "", hours: byId.get(r.unitId)?.hours ?? null, startDate: r.startDate, endDate: r.endDate }))
      : master.rows.map((r) => ({ unitId: r.unitId, code: r.code, name: r.name, hours: r.hours, startDate: null, endDate: null }));
    return { start: saved?.startDate || master.startDate || "", units };
  }
  const { data, error } = await supabase.rpc("prereq_calendar", { p_action: "get", p_data: { courseId } });
  if (error) throw new Error(error.message);
  // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
  const side = (data as Record<string, { startDate?: string | null; rows?: { cycle: number; unitId: string; code: string; name: string; hours: number | null; startDate: string; endDate: string }[] } | undefined>)[calendar === "coe_prereq" ? "coe" : "voe"];
  const rows = (side?.rows ?? []).filter((r) => r.cycle === 1).sort((a, b) => a.startDate.localeCompare(b.startDate));
  // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
  return { start: side?.startDate || rows[0]?.startDate || "", units: rows.map((r) => ({ unitId: r.unitId, code: r.code, name: r.name, hours: r.hours, startDate: r.startDate, endDate: r.endDate })) };
}

// WEEKLY-CALENDARS (owner, 2026-12-03: "add weekly calendars under Calendars: Weekly CoE, VoE, CoE PreReq and VoE PreReq"): weekOnly shows
// the calendar's weekly timetable alone (its sessions and the week's hours), saved with the units' own timetables and changed days kept.
export default function MasterClassesSection({ courseId, calendar, weekOnly = false }: { courseId: string; calendar: MasterCalendar; weekOnly?: boolean }) {
  const [start, setStart] = useState("");
  const [units, setUnits] = useState<Unit[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [missing, setMissing] = useState(false);
  const [week, setWeek] = useState<MasterWeek>(() => defaultWeekFor(calendar));
  const [own, setOwn] = useState<Record<string, MasterWeek>>({});
  // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
  const [dayClasses, setDayClasses] = useState<Record<string, DaySession[]>>({});
  const [dayOpen, setDayOpen] = useState<{ unitId: string; date: string } | null>(null);
  const [openUnits, setOpenUnits] = useState<Set<string>>(new Set());
  const [breaks, setBreaks] = useState<{ label: string; startDate: string; endDate: string }[]>([]);
  const [holidays, setHolidays] = useState<Map<string, string>>(new Map());
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    setUnits(null); setError("");
    void Promise.all([loadUnits(courseId, calendar), masterWeekCall("get", { courseId, calendar })]).then(([u, set]) => {
      if (!live) return;
      setStart(u.start); setUnits(u.units);
      setCanEdit(set.canEdit); setMissing(!!set.missing); setWeek(set.week ?? defaultWeekFor(calendar)); setDayClasses(set.days ?? {});
      setOwn(Object.fromEntries(set.units.map((x) => [x.unitId, { weekdays: x.weekdays, start: x.start, end: x.end, roomId: x.roomId, trainerId: x.trainerId }])));
    }).catch((e) => { if (live) { setUnits([]); setError(e instanceof Error ? e.message : "The calendar could not be loaded."); } });
    void supabase.from("academic_breaks").select("label,start_date,end_date").or(`course_id.is.null,course_id.eq.${courseId}`).then(({ data }) => {
      if (live) setBreaks(((data ?? []) as { label: string; start_date: string; end_date: string }[]).map((b) => ({ label: b.label, startDate: b.start_date, endDate: b.end_date })));
    });
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => { if (live) setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}` })))); }).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then((s) => { if (live) setStaff(s.map((x) => ({ id: x.id, name: x.name }))); }).catch(() => undefined);
    return () => { live = false; };
  }, [courseId, calendar]);
  useEffect(() => {
    if (!start) return;
    let live = true;
    // the holiday list takes at most three years at a time
    // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
    void Promise.all([listHolidays(start, addDays(start, 1095)), supabase.from("course_holiday_teaching").select("holiday_date").eq("course_id", courseId)]).then(([list, taught]) => {
      if (!live) return;
      const teach = new Set(((taught.data ?? []) as { holiday_date: string }[]).map((r) => r.holiday_date));
      // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
      setHolidays(new Map(list.filter((h) => h.status === "confirmed" && !h.isOptional && !teach.has(h.date)).map((h) => [h.date, h.name])));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [start, courseId]);

  const inBreak = useCallback((d: string) => breaks.some((b) => d >= b.startDate && d <= b.endDate), [breaks]);
  const off = useCallback((d: string) => breaks.find((b) => d >= b.startDate && d <= b.endDate)?.label ?? holidays.get(d) ?? null, [breaks, holidays]);
  const weekOf = useCallback((unitId: string) => own[unitId] ?? week, [own, week]);
  const layout = useMemo(() => (!start || !units ? new Map() : layoutMaster(start, units.map((u) => ({ unitId: u.unitId, hours: u.hours })), weekOf, inBreak, off, (d) => dayClasses[d])),
    [start, units, weekOf, inBreak, off, dayClasses]);

  const touch = () => { setDirty(true); setNotice(""); };
  const save = async () => {
    if (busy || !canEdit || !units) return;
    setBusy(true); setError("");
    try {
      const ids = new Set(units.map((u) => u.unitId));
      // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
      await masterWeekCall("save", { courseId, calendar, week, days: dayClasses,
        units: Object.entries(own).filter(([id, w]) => ids.has(id) && !sameWeek(w, week)).map(([unitId, w]) => ({ unitId, ...w })) });
      setDirty(false); setNotice("Weekly timetable saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "The weekly timetable was not saved."); }
    finally { setBusy(false); }
  };

  if (!units) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="table" rows={4} columns={6} label="Loading the weekly timetable" />;
  const disabled = !canEdit || busy;
  // PREREQ-FOLLOWS-REGULAR (owner 2026-12-12): a PreReq weekly timetable is the Weekly CoE / VoE timetable; it is shown, not set, here.
  // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value.
  const follows = calendar === "coe_prereq" ? "CoE" : calendar === "voe_prereq" ? "VoE" : "";
  const dayUnit = dayOpen ? units.find((u) => u.unitId === dayOpen.unitId) : undefined;
  const dayLay = dayOpen ? layout.get(dayOpen.unitId) : undefined;
  const sameDow = (a: string, b: string) => new Date(a + "T00:00:00Z").getUTCDay() === new Date(b + "T00:00:00Z").getUTCDay();
  return <section className="space-y-3" aria-label={`${NAMES[calendar]} weekly timetable`}>
    {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value. */}
    {dayOpen && dayUnit ? <MasterDayDialog key={dayOpen.date} date={dayOpen.date} unitCode={dayUnit.code} unitHours={dayUnit.hours}
      classes={(dayLay?.classes ?? []).filter((c: { date: string }) => c.date === dayOpen.date)} week={weekOf(dayOpen.unitId)} edited={!!dayClasses[dayOpen.date]}
      unitDates={[...new Set<string>((dayLay?.classes ?? []).map((c: { date: string }) => c.date).filter((d: string) => sameDow(d, dayOpen.date)))]}
      calendarDates={[...new Set<string>([...layout.values()].flatMap((l) => l.classes.map((c: { date: string }) => c.date)).filter((d: string) => sameDow(d, dayOpen.date)))]}
      onApply={(dates, sessions) => { setDayClasses((cur) => { const out = { ...cur }; for (const d of dates) { if (sessions) out[d] = sessions; else delete out[d]; } return out; }); touch(); }}
      onClose={() => setDayOpen(null)} /> : null}
    {follows ? <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" data-testid="prereq-week-follows">This week follows the Weekly {follows} timetable
      (same days, times and class types); change it there.</p> : null}
    {/* // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): the PreReq week is the Regular week; no configurable value. */}
    <MasterWeekBar week={week} onChange={(w) => { setWeek(w); touch(); }} rooms={rooms} staff={staff} disabled={disabled || !!follows} target={weeklyTarget(calendar)} voe={isVoe(calendar)}
      action={canEdit && !follows ? <SuggestWeekButton courseId={courseId} calendar={calendar} disabled={busy || dirty} onSaved={(set) => { setWeek(set.week ?? defaultWeekFor(calendar)); setDayClasses(set.days ?? {}); setDirty(false); setNotice("Suggested week saved."); }} /> : null} />
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
    {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
    {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
    {missing ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">The weekly timetable is kept once its database change is released; until then this shows Mon–Fri {defaultWeekFor(calendar).start}–{defaultWeekFor(calendar).end}.</p> : null}
    {!start && !weekOnly ? <p className="text-sm text-foreground-500">Set and save the calendar's start date below first: the classes are laid out from it.</p> : null}
    {/* // rule-policy: technical week-then-units 2026-12-03 owner (WEEK-THEN-UNITS): the week first, the units once it has its exact hours; no configurable value. */}
    {weekOnly ? null : Math.abs(weekHoursOf(week) - weeklyTarget(calendar)) > 0.01 ? <p className="rounded-lg border border-dashed border-background-300 bg-background-100/60 px-3 py-6 text-center text-sm text-foreground-600" data-testid="units-wait-for-week">
      Step 1: set the week above to {weeklyTarget(calendar)} h ({isVoe(calendar) ? "VoE" : "CoE"}). Step 2, every unit with its classes from that week, opens here then.</p>
    : !units.length ? <p className="py-6 text-center text-sm text-foreground-500">This calendar has no units yet.</p> : <div className="overflow-x-auto rounded-lg border border-background-200">
      <table className="w-full min-w-[820px] text-sm">
        <thead className="border-b border-background-200 bg-background-100"><tr>
          {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
          <th className={th + " w-10"}>#</th><th className={th}>Unit</th><th className={th + " text-right"}>Hours</th><th className={th}>Timetable</th>
          <th className={th + " text-right"}>Classes</th><th className={th}>Planned</th><th className={th}>Starts</th><th className={th}>Ends</th><th className={th + " w-10"}><span className="sr-only">Classes</span></th>
        </tr></thead>
        <tbody>{units.map((u, i) => {
          const lay = layout.get(u.unitId), w = weekOf(u.unitId), mine = !!own[u.unitId], open = openUnits.has(u.unitId);
          // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
          const ok = lay && u.hours != null && Math.abs(lay.planned - u.hours) < 0.01;
          // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
          const differs = lay && u.endDate && u.endDate !== lay.endDate;
          return <Fragment key={u.unitId}>
            <tr className="border-b border-background-100 align-top">
              <td className="px-2 py-2.5 tabular-nums text-foreground-500">{i + 1}</td>
              <td className="px-2 py-2.5"><span className="block font-semibold text-foreground-950">{u.code}</span><span className="block text-foreground-700">{u.name}</span></td>
              {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
              <td className="px-2 py-2.5 text-right tabular-nums">{u.hours ?? "—"}</td>
              {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
              <td className="px-2 py-2.5"><span className="block whitespace-nowrap">{daysLabel(w.weekdays)} · {fmtWeek(weekHoursOf(w))} h a week</span>
                {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
                <span className={"block text-xs font-semibold " + (mine ? "text-primary-700" : "text-foreground-500")}>{mine ? "Own timetable" : "Weekly timetable"}</span></td>
              <td className="px-2 py-2.5 text-right tabular-nums">{lay?.classes.length ?? "—"}</td>
              {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
              <td className={"whitespace-nowrap px-2 py-2.5 font-semibold " + (ok ? "text-green-700" : "text-red-700")}>{lay ? <>{ok ? <i className="ri-check-line mr-1" aria-hidden="true" /> : null}{fmtH(lay.planned)} / {u.hours ?? "—"} h</> : "—"}</td>
              <td className="whitespace-nowrap px-2 py-2.5">{lay ? shortDate(lay.classes[0]?.date ?? lay.startDate) : "—"}</td>
              <td className="whitespace-nowrap px-2 py-2.5"><span className="block font-semibold text-foreground-950">{lay ? shortDate(lay.endDate) : "—"}</span>
                {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
                <span className={"block text-2xs " + (differs ? "font-semibold text-amber-700" : "text-foreground-500")}>{differs ? `calendar below: ${shortDate(u.endDate!)}` : "from the hours"}</span></td>
              <td className="px-2 py-2 text-right"><button type="button" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} the classes of ${u.code}`}
                onClick={() => setOpenUnits((cur) => { const n = new Set(cur); if (n.has(u.unitId)) n.delete(u.unitId); else n.add(u.unitId); return n; })}
                className="rounded-md border border-background-200 p-1.5 text-foreground-700 hover:bg-background-200"><i className={open ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-hidden="true" /></button></td>
            </tr>
            {open ? <tr className="border-b border-background-200 bg-primary-50/30"><td colSpan={9} className="px-3 py-3">
              <UnitClassesPanel layout={lay ?? null} hours={u.hours} week={week} own={own[u.unitId] ?? null} rooms={rooms} staff={staff} disabled={disabled}
                onOwn={(next) => { setOwn((cur) => { const o = { ...cur }; if (next) o[u.unitId] = next; else delete o[u.unitId]; return o; }); touch(); }}
                onPickDay={(date) => setDayOpen({ unitId: u.unitId, date })} />
            </td></tr> : null}
          </Fragment>;
        })}</tbody>
      </table>
    </div>}
    {canEdit ? <div className="flex items-center justify-end gap-2">
      {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
      <span className="text-xs text-foreground-500" role="status">{dirty ? "Unsaved changes" : ""}</span>
      <button type="button" disabled={busy || !dirty || missing || Math.abs(weekHoursOf(week) - weeklyTarget(calendar)) > 0.01} onClick={() => void save()} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save weekly timetable"}</button>
    </div> : null}
  </section>;
}

// The week of classes of a batch made by hand: the table (logic and availability in lib/weekClasses.ts).
// SESSION-AUTO-FIT (owner, 2026-12-03: "the system picks what is available from the start date; when the admin changes one, the rest is
// picked again and only what is free is shown; for every batch's session planner"): each session keeps the admin's choices while they are
// free; a session that is not free (on opening, or after a change) gets the first free start, the same length where it fits, and a free
// room and trainer. Only free times, rooms and trainers are listed. Nothing is saved until the screen's own Save.
// SESSION-WEEK-GRID (owner, 2026-12-03, sketch: "Can we create session view like this and open one at time"): the week shows as a grid,
// days across (Mon–Sun) and Morning / Afternoon / Evening down, one box per session; tapping a box opens that session alone (Day, Type,
// Time, Location, Trainer, in the ROW-CASCADE order); an empty slot adds a session there. On a phone the grid turns round (days down).
// One date's sessions (hideDay) stay a list.
// rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): a tentative class is free; marked "pencilled in", never blocking. No configurable value.
import { TENTATIVE_TIP } from "@/pages/admin/lib/tentative";
import { addTrainerToCourse, splitTrainers, useCourseTrainers, useTrainerHours, type CourseRef } from "@/pages/admin/lib/courseTrainers";
import { TrainerOptions } from "@/pages/admin/lib/courseTrainersUi";
import { orderRooms, useCourseLocations, kindOfClass } from "@/pages/admin/lib/courseLocations";
import { RoomOptions } from "@/pages/admin/lib/courseLocationsUi";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toMin, WEEK_DAYS, type WeekAvailability, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { useOverlayRoot } from "@/router/recordDrawerCore";
import SearchableSelect from "@/components/ui/SearchableSelect";

const ROOM_KEY = "roomId" as const;
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
// rule-policy: technical session-auto-fit 2026-12-03 owner (SESSION-AUTO-FIT): a new session's length when it has none; the admin changes it. No configurable value.
const DEFAULT_MINUTES = 240;

// rule-policy: technical session-auto-fit 2026-12-03 owner (SESSION-AUTO-FIT): sessions picked from free times, rooms and trainers; no configurable value.
export interface SessionLabel { room?: string | null; trainer?: string | null; unit?: string | null }
const KIND: Record<string, string> = { theory: "Theory", practical: "Practical", assessment: "Assessment" };
const KIND_TONE: Record<string, string> = { theory: "border-sky-300 bg-sky-50", practical: "border-emerald-300 bg-emerald-50", assessment: "border-amber-300 bg-amber-50" };
// SHARED-COLOUR (owner 2026-12-08): a box whose picked room or trainer is pencilled (shared) shows in violet, dashed.
const TIMES_ONLY_NOTE = "The room and trainer are given when students join the batch.";
const SHARED_TONE = { borderStyle: "dashed", borderColor: "#a78bfa", backgroundColor: "#f5f3ff" } as const;
// rule-policy: technical session-week-periods 2026-12-03 owner (SESSION-WEEK-GRID): Morning before 12:00, Afternoon to 17:00, Evening from 17:00 place a box on the grid; display only. No configurable value.
const PERIODS = [{ key: "morning", label: "Morning", from: 0, start: "09:00" }, { key: "afternoon", label: "Afternoon", from: 12 * 60, start: "13:00" }, { key: "evening", label: "Evening", from: 17 * 60, start: "18:00" }];
const periodOf = (w: WeekRow) => { const m = w.start ? toMin(w.start) : 0; return m >= PERIODS[2].from ? 2 : m >= PERIODS[1].from ? 1 : 0; };
const clock = (t: string) => { if (!t) return "—"; const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };

export default function WeekClassesTable({ week, onChange, av, disabled = false, autoFit = true, fitKey = "", hideDay = false, readOnly = false, labels, onOpen, noAdd = "", course, timesOnly = false }: { week: WeekRow[]; onChange: (next: WeekRow[]) => void; av: WeekAvailability;
  /** COURSE-TRAINERS: the course (or batch / unit batch) these classes are for: its trainers are listed and auto-picked first. */ course?: CourseRef; disabled?: boolean; autoFit?: boolean;
  /** Shown only (SESSION-WEEK-GRID): a box opens its details; nothing is changed or added. */ readOnly?: boolean;
  /** Names to show when the lists of rooms and trainers are not loaded (a saved week). */ labels?: (i: number) => SessionLabel;
  /** Called when a box is opened. */ onOpen?: (i: number) => void;
  /** Changes when the dates change (e.g. the start date): the sessions are picked again. */ fitKey?: string;
  /** One date's sessions (MASTER-DAY-CLASSES): every row is on that day, so the Day column is not shown. */ hideDay?: boolean;
  /** WEEK-NO-HOURS-NO-ADD: why no session can be added (e.g. the CoE week has no hours left); the + boxes are then off. */ noAdd?: string;
  /** RESOURCES-FOLLOW-STUDENTS: days, times and type only; rooms and trainers are given when students join the batch. */ timesOnly?: boolean }) {
  const overlayRoot = useOverlayRoot();
  // COURSE-TRAINERS (owner, 2026-12-08): this course's trainers first (main, confirmed, suggested), then the others; none is blocked.
  // rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): picker order only; no configurable value.
  const courseTrainers = useCourseTrainers(course);
  // COURSE-LOCATIONS / AUTO-TRAINER (owner, 2026-12-08): the course's rooms of the class's kind first; free course trainers within their
  // weekly hours first (this week's hours shown), busy or over-hours ones after with a warning, then everyone else.
  // rule-policy: technical course-locations 2026-12-08 owner (COURSE-LOCATIONS): picker order only; no configurable value.
  const courseLocs = useCourseLocations(course);
  const trainerHours = useTrainerHours(courseTrainers.filter((t) => t.status !== "removed").map((t) => t.staffId));
  const byCourse = <T extends { id: string; name: string }>(list: T[], classHours: number) => { const o = splitTrainers(list, courseTrainers, { hours: trainerHours, classHours }); return [...o.free, ...o.others, ...o.busy]; };
  const roomsFirst = <T extends { id: string; locationId?: string | null; kind?: string | null }>(list: T[], type: string) => { const o = orderRooms(list, courseLocs, kindOfClass(type)); return [...o.mine, ...o.kind, ...o.others]; };
  const trWarn = (w: WeekRow, free: { id: string; name: string }[], classHours: number) => {
    const b = w.trainerId ? splitTrainers(free, courseTrainers, { all: av.staff, hours: trainerHours, classHours }).busy.find((t) => t.id === w.trainerId) : undefined;
    return b ? <span className="mt-0.5 block text-[11px] text-amber-800" role="status"><i className="ri-alert-line mr-0.5" aria-hidden="true" />{b.why === "over hours" ? "Over their weekly teaching hours" : "Busy then"}</span> : null;
  };
  // rule-policy: technical session-auto-fit 2026-12-03 owner (SESSION-AUTO-FIT): the first free start, the same length where it fits, a free room and trainer; no configurable value.
  const fitRow = (i: number, r: WeekRow): WeekRow => {
    if (!av.loaded) return r;
    const len = r.start && r.end && r.end > r.start ? toMin(r.end) - toMin(r.start) : DEFAULT_MINUTES;
    const s0 = r.start ? toMin(r.start) : -1, e0 = r.end ? toMin(r.end) : -1;
    if (s0 >= 0 && e0 > s0 && r.roomId && r.trainerId && av.roomFree(r.roomId, i, r.weekday, s0, e0) && av.trainerFree(r.trainerId, i, r.weekday, s0, e0)
      && av.startTimes(r, i).includes(r.start) && av.endTimes(r, i).includes(r.end)) return r;
    const open = { ...r, roomId: "", trainerId: "" };
    const starts = av.startTimes(open, i);
    const start = r.start && starts.includes(r.start) ? r.start : starts[0] ?? "";
    if (!start) return { ...r, start: "", end: "", roomId: "", trainerId: "" };
    const ends = av.endTimes({ ...open, start }, i);
    const want = hhmm(toMin(start) + len);
    const end = r.end && r.end > start && ends.includes(r.end) ? r.end : ends.includes(want) ? want : [...ends].filter((t) => toMin(t) <= toMin(start) + len).pop() ?? ends[0] ?? "";
    if (timesOnly) return { ...r, start, end, roomId: "", trainerId: "" };
    const s = toMin(start), e = end ? toMin(end) : s;
    const rooms = roomsFirst(av.rooms.filter((x) => av.roomFree(x.id, i, r.weekday, s, e)), r.type);
    const staff = byCourse(av.staff.filter((x) => av.trainerFree(x.id, i, r.weekday, s, e)), (e - s) / 60);
    return { ...r, start, end, roomId: rooms.some((x) => x.id === r.roomId) ? r.roomId : rooms[0]?.id ?? "", trainerId: staff.some((x) => x.id === r.trainerId) ? r.trainerId : staff[0]?.id ?? "" };
  };
  // ROW-CASCADE (owner, 2026-12-03: "if the admin changes any session the row goes blank, and comes back one drop-down at a time"): a change
  // clears every field after it in the row (Day, Kind, Start, End, Room, Trainer); each next list holds only what is free for the ones before.
  // rule-policy: technical row-cascade 2026-12-03 owner (ROW-CASCADE): the order of a session's fields; no configurable value.
  const ORDER: (keyof WeekRow)[] = ["weekday", "type", "start", "end", "roomId", "trainerId"];
  const setRow = (i: number, patch: Partial<WeekRow>) => onChange(week.map((r, k) => {
    if (k !== i) return r;
    const field = ORDER.find((f) => f in patch) ?? "trainerId";
    const cleared = Object.fromEntries(ORDER.slice(ORDER.indexOf(field) + 1).filter((f) => f !== "type").map((f) => [f, ""])) as Partial<WeekRow>;
    return { ...r, ...cleared, ...patch };
  }));
  // on opening (once Bookings are read) and when the dates change: every session that is not free is picked again
  const [adjusted, setAdjusted] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  // ONE-FIELD-AT-A-TIME (owner, 2026-12-03: "you can't open all drop-downs: one at a time, which is available based on the input, next"): the
  // session editor shows the chosen fields as chips and one drop-down: the first one not chosen, or the chip tapped to change it.
  // rule-policy: technical one-field-at-a-time 2026-12-03 owner (ONE-FIELD-AT-A-TIME): one drop-down at a time, each with only what is free; no configurable value.
  const [step, setStep] = useState<keyof WeekRow | null>(null);
  useEffect(() => { setStep(null); }, [open]);
  useEffect(() => {
    if (open === null) return;
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") setOpen(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  const fitted = useRef("");
  useEffect(() => {
    if (!autoFit || disabled || !av.loaded || !week.length) return;
    const key = `${week.length}|${fitKey}`;
    if (fitted.current === key) return;
    fitted.current = key;
    let changed = 0;
    const next = week.map((r, i) => { const f = fitRow(i, r); if (f.start !== r.start || f.end !== r.end || f.roomId !== r.roomId || f.trainerId !== r.trainerId) changed++; return f; });
    if (changed) { setAdjusted(changed); onChange(next); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitted once per opening / availability window
  }, [autoFit, disabled, av.loaded, av.rooms, av.staff, week.length, fitKey]);

  // COURSE-PICKS-FIRST (owner 2026-12-08: "we already selected trainers and locations, why are all still open"): a session with its times
  // but no room or trainer gets the course's own (Course setup step 4: main first, of the class's kind) when they are free then; nothing
  // chosen is changed, and when none of the course's own is free the field stays to pick. The other sessions of the week are respected.
  // rule-policy: technical course-picks-first 2026-12-08 owner (COURSE-PICKS-FIRST): the course's own room and trainer filled in when free; no configurable value.
  const picksKey = `${av.loaded}|${courseLocs ? "l" : ""}|${courseTrainers.length}|${week.map((w) => `${w.weekday}${w.start}${w.end}${w.type}${w.roomId}${w.trainerId}`).join(",")}`;
  useEffect(() => {
    if (timesOnly || autoFit || disabled || readOnly || !av.loaded || !week.length) return;
    const next = week.map((r) => ({ ...r }));
    let changed = false;
    const clash = (k: number, key: "roomId" | "trainerId", id: string, s: number, e: number) =>
      next.some((o, j) => j !== k && o[key] === id && o.weekday === next[k].weekday && o.start && o.end && toMin(o.start) < e && toMin(o.end) > s);
    next.forEach((r, k) => {
      if (!r.start || !r.end || r.end <= r.start) return;
      const s = toMin(r.start), e = toMin(r.end);
      if (!r.roomId && courseLocs) {
        const mine = orderRooms(av.rooms.filter((x) => av.roomFree(x.id, k, r.weekday, s, e)), courseLocs, kindOfClass(r.type)).mine;
        const pick = mine.find((x) => !clash(k, ROOM_KEY, x.id, s, e));
        if (pick) { r.roomId = pick.id; changed = true; }
      }
      if (!r.trainerId && courseTrainers.length) {
        const len = (e - s) / 60;
        const free = splitTrainers(av.staff.filter((x) => av.trainerFree(x.id, k, r.weekday, s, e)), courseTrainers, { hours: trainerHours, classHours: len }).free;
        const pick = free.find((x) => !clash(k, "trainerId", x.id, s, e));
        if (pick) { r.trainerId = pick.id; changed = true; }
      }
    });
    if (changed) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the week, Bookings or the course's lists change
  }, [picksKey]);
  const cell = "rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm";
  const notice = adjusted ? <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-sky-900" role="status"><i className="ri-magic-line mr-1" aria-hidden="true" />{adjusted} session{adjusted === 1 ? " was" : "s were"} moved to a free time, room or trainer. Check them, then save.</p> : null;
  if (hideDay) return <div className="overflow-x-auto rounded-lg border border-background-200 bg-background-50">
    {/* // rule-policy: technical session-auto-fit 2026-12-03 owner (SESSION-AUTO-FIT): the sessions picked again are named; no configurable value. */}
    {adjusted ? <p className="border-b border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-sky-900" role="status"><i className="ri-magic-line mr-1" aria-hidden="true" />{adjusted} session{adjusted === 1 ? " was" : "s were"} moved to a free time, room or trainer. Check them, then save.</p> : null}
    <table className="w-full min-w-[760px] text-left text-sm"><thead className="text-xs uppercase text-foreground-500"><tr>
      {hideDay ? null : <th className="px-2 py-1.5">Day</th>}<th className="px-2 py-1.5">Kind</th><th className="px-2 py-1.5">Start</th><th className="px-2 py-1.5">End</th>{timesOnly ? null : <><th className="px-2 py-1.5">Room</th><th className="px-2 py-1.5">Trainer</th></>}<th /></tr></thead>
      <tbody>{week.map((w, i) => <tr key={i} className="border-t border-background-100">
        {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
        {hideDay ? null : <td className="px-2 py-1"><SearchableSelect aria-label="Day" disabled={disabled} className={cell} value={w.weekday} onChange={(e) => setRow(i, { weekday: Number(e.target.value) })}>{WEEK_DAYS.map((d, k) => <option key={d} value={k + 1}>{d}</option>)}</SearchableSelect></td>}
        <td className="px-2 py-1"><SearchableSelect aria-label="Kind" disabled={disabled} className={cell} value={w.type} onChange={(e) => setRow(i, { type: e.target.value as WeekRow["type"] })}><option value="theory">Theory</option><option value="practical">Practical</option><option value="assessment">Assessment</option></SearchableSelect></td>
        {(() => {
          // Only free times, rooms and trainers are listed (SESSION-AUTO-FIT); a picked one that is not free is picked again.
          const starts = av.startTimes({ ...w, roomId: "", trainerId: "" }, i), ends = w.start ? av.endTimes({ ...w, roomId: "", trainerId: "" }, i) : [];
          const s = w.start ? toMin(w.start) : -1, e = w.end ? toMin(w.end) : -1, timed = s >= 0 && e > s;
          const freeRooms = av.rooms.filter((r) => !timed || av.roomFree(r.id, i, w.weekday, s, e))
            // SLOT-STATES: Free options first, Shared (pencilled) after.
            .sort((a, b) => Number(timed && av.pencilled("room", a.id, w.weekday, s, e)) - Number(timed && av.pencilled("room", b.id, w.weekday, s, e)));
          const freeStaff = av.staff.filter((t) => !timed || av.trainerFree(t.id, i, w.weekday, s, e))
            // SLOT-STATES: Free options first, Shared (pencilled) after.
            .sort((a, b) => Number(timed && av.pencilled("trainer", a.id, w.weekday, s, e)) - Number(timed && av.pencilled("trainer", b.id, w.weekday, s, e)));
          const withCurrent = (list: string[], v: string) => (v && !list.includes(v) && !autoFit ? [v, ...list] : list);
          return <>
            <td className="px-2 py-1"><SearchableSelect aria-label="Start time" disabled={disabled} className={cell} value={w.start} onChange={(ev) => setRow(i, { start: ev.target.value })}>
              <option value="">{starts.length ? "Pick a start" : "No free time"}</option>{withCurrent(starts, w.start).map((t) => <option key={t} value={t}>{t}</option>)}</SearchableSelect></td>
            <td className="px-2 py-1"><SearchableSelect aria-label="End time" className={cell} value={w.end} disabled={disabled || !w.start} onChange={(ev) => setRow(i, { end: ev.target.value })}>
              <option value="">—</option>{withCurrent(ends, w.end).map((t) => <option key={t} value={t}>{t}</option>)}</SearchableSelect></td>
            {timesOnly ? null : <><td className="px-2 py-1"><SearchableSelect aria-label="Room" disabled={disabled || !w.end} className={cell} value={w.roomId} onChange={(ev) => setRow(i, { roomId: ev.target.value })}><option value="">{!w.end ? "—" : freeRooms.length ? "Pick a room" : "No room free then"}</option>
              <RoomOptions list={freeRooms} course={courseLocs} useFor={kindOfClass(w.type)} extra={(r) => timed && av.pencilled("room", r.id, w.weekday, s, e) ? { title: TENTATIVE_TIP, suffix: " ✎ Shared · may be taken" } : {}} /></SearchableSelect></td>
            <td className="px-2 py-1"><SearchableSelect aria-label="Trainer" disabled={disabled || !w.roomId} className={cell} value={w.trainerId} onChange={(ev) => { setRow(i, { trainerId: ev.target.value }); void addTrainerToCourse(course, ev.target.value, courseTrainers); }}><option value="">{!w.roomId ? "—" : freeStaff.length ? "Pick a trainer" : "No trainer free then"}</option>
              <TrainerOptions list={freeStaff} all={av.staff} hours={trainerHours} classHours={timed ? (e - s) / 60 : 0} course={courseTrainers} extra={(t) => timed && av.pencilled("trainer", t.id, w.weekday, s, e) ? { title: TENTATIVE_TIP, suffix: " ✎ Shared · may be taken" } : {}} /></SearchableSelect>{trWarn(w, freeStaff, timed ? (e - s) / 60 : 0)}</td></>}
          </>;
        })()}
        <td className="px-2 py-1 text-right">{week.length > 1 && !disabled ? <button type="button" aria-label="Remove this class" className="text-red-700 hover:underline" onClick={() => onChange(week.filter((_, k) => k !== i))}>✕</button> : null}</td>
      </tr>)}</tbody></table>
    {disabled ? null : <button type="button" className="m-2 text-sm font-semibold text-primary-700 hover:underline"
      onClick={() => { const base: WeekRow = week.length ? { ...week[week.length - 1], weekday: hideDay ? week[week.length - 1].weekday : Math.min(7, week[week.length - 1].weekday + 1) } : { weekday: 1, start: "09:00", end: "13:00", type: "theory", roomId: "", trainerId: "" };
        onChange([...week, autoFit ? fitRow(week.length, base) : base]); }}>+ Add a Session</button>}
  </div>;
  // SESSION-WEEK-GRID: the grid, with one session open at a time.
  const editable = !readOnly && !disabled;
  const roomName = (w: WeekRow, i: number) => av.rooms.find((r) => r.id === w.roomId)?.name ?? labels?.(i).room ?? null;
  const trainerName = (w: WeekRow, i: number) => av.staff.find((t) => t.id === w.trainerId)?.name ?? labels?.(i).trainer ?? null;
  const at = (day: number, p: number) => week.map((w, i) => ({ w, i })).filter(({ w }) => w.weekday === day && periodOf(w) === p).sort((a, b) => a.w.start.localeCompare(b.w.start));
  const show = (i: number) => { setOpen((o) => (o === i ? null : i)); if (open !== i) onOpen?.(i); };
  // FREE-SLOTS-ONLY (owner, 2026-12-03: "only show what is available and don't allow a click where it isn't, on all weekly calendars"): an
  // empty period offers + only when a session can start in it (a time, a room and a trainer free then, per Bookings); otherwise it is greyed.
  // rule-policy: technical free-slots-only 2026-12-03 owner (FREE-SLOTS-ONLY): which empty periods can take a session; no configurable value.
  const freeStarts = (day: number, p: number) => {
    const lo = PERIODS[p].from, hi = PERIODS[p + 1]?.from ?? 24 * 60;
    return av.startTimes({ weekday: day, start: "", end: "", type: "theory", roomId: "", trainerId: "" }, week.length).filter((t) => toMin(t) >= lo && toMin(t) < hi);
  };
  const add = (day: number, p: number) => {
    const first = freeStarts(day, p);
    const pref = first.includes(PERIODS[p].start) ? PERIODS[p].start : first[0] ?? PERIODS[p].start;
    const base: WeekRow = { weekday: day, start: pref, end: "", type: week[week.length - 1]?.type ?? "theory", roomId: "", trainerId: "" };
    const fit = autoFit ? fitRow(week.length, { ...base, end: hhmm(toMin(base.start) + DEFAULT_MINUTES) }) : { ...base, end: hhmm(toMin(base.start) + DEFAULT_MINUTES) };
    onChange([...week, fit]); setOpen(week.length); onOpen?.(week.length);
  };
  const box = (w: WeekRow, i: number) => {
    const sel = open === i, lab = labels?.(i);
    const bs = toMin(w.start), be = toMin(w.end), timedBox = be > bs;
    const sharedRoom = timedBox && !!w.roomId && av.pencilled("room", w.roomId, w.weekday, bs, be);
    const sharedTrainer = timedBox && !!w.trainerId && av.pencilled("trainer", w.trainerId, w.weekday, bs, be);
    const shared = !timesOnly && (sharedRoom || sharedTrainer);
    return <button key={i} type="button" onClick={() => show(i)} aria-expanded={sel} data-testid="week-session-box" data-shared={shared ? "1" : undefined} title={shared ? TENTATIVE_TIP : undefined} style={shared ? SHARED_TONE : undefined}
      className={`w-full rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition ${KIND_TONE[w.type] ?? "border-background-300 bg-background-50"} ${sel ? "ring-2 ring-primary-500" : "hover:ring-1 hover:ring-primary-300"}`}>
      <span className="block font-semibold text-foreground-900">{clock(w.start)}–{clock(w.end)}</span>
      <span className="block truncate text-foreground-700">{lab?.unit ?? KIND[w.type] ?? w.type}</span>
      {timesOnly ? null : <><span className={`block truncate ${roomName(w, i) ? "text-foreground-600" : editable ? "font-semibold text-red-700" : "text-foreground-600"}`}>{roomName(w, i) ?? (editable ? "Pick a room" : "No room")}{sharedRoom ? " ✎" : ""}</span>
      <span className={`block truncate ${trainerName(w, i) ? "text-foreground-600" : editable ? "font-semibold text-red-700" : "text-foreground-600"}`}>{trainerName(w, i) ?? (editable ? "Pick a trainer" : "No trainer")}{sharedTrainer ? " ✎" : ""}</span></>}
      {shared && <span className="mt-0.5 block font-semibold text-violet-700">✎ Shared · may be taken</span>}
    </button>;
  };
  const slot = (day: number, p: number) => {
    const items = at(day, p);
    return <div className="flex min-h-[3.25rem] flex-col gap-1">
      {items.map(({ w, i }) => box(w, i))}
      {editable && !items.length && !av.loaded ? <div className="h-9 animate-pulse rounded-md bg-background-100" aria-label="Reading Bookings" /> : null}
      {editable && !items.length && av.loaded && !freeStarts(day, p).length ? <div aria-disabled="true" data-testid="week-slot-unavailable" title="No time, room and trainer free then (Bookings)"
        className="flex min-h-[3.25rem] w-full cursor-not-allowed items-center justify-center rounded-md bg-background-100 text-[11px] text-foreground-400">Not free</div>
      // WEEK-NO-HOURS-NO-ADD (owner, 2026-12-07: "don't allow the admin to click on add if hours are not there"): with no hours left, + is off.
      // rule-policy: technical week-no-hours-no-add 2026-12-07 owner (WEEK-NO-HOURS-NO-ADD): + is off when the week has no hours left; the cap itself is COE-WEEK-CAP; no configurable value.
      : editable && !items.length && noAdd ? <div aria-disabled="true" data-testid="week-slot-no-hours" title={noAdd}
        className="flex min-h-[3.25rem] w-full cursor-not-allowed items-center justify-center rounded-md border border-dashed border-background-200 bg-background-100 text-lg text-foreground-300">+</div>
      : editable && !items.length ? <button type="button" onClick={() => add(day, p)} aria-label={`Add a session on ${WEEK_DAYS[day - 1]} ${PERIODS[p].label.toLowerCase()}`}
        className="flex min-h-[3.25rem] w-full items-center justify-center rounded-md border border-dashed border-background-300 text-lg text-foreground-400 hover:border-primary-400 hover:text-primary-600">+</button> : null}
    </div>;
  };
  const input = "w-full rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm disabled:opacity-60";
  const editor = () => {
    if (open === null || open >= week.length) return null;
    const i = open, w = week[i], lab = labels?.(i);
    // rule-policy: technical week-session-numbers 2026-12-03 owner (WEEK-SESSION-NUMBERS): "Session 1, 2, 3…" labels the week's sessions in order; display only, no configurable value.
    const head = <div className="flex items-center gap-2">
      <p className="text-sm font-semibold text-foreground-900">Session {i + 1} · {WEEK_DAYS[w.weekday - 1]} {PERIODS[periodOf(w)].label.toLowerCase()}{lab?.unit ? ` · ${lab.unit}` : ""}</p>
      <button type="button" onClick={() => setOpen(null)} aria-label="Close this session" className="ml-auto rounded px-2 text-foreground-500 hover:bg-background-200">✕</button>
    </div>;
    if (!editable) return <div className="space-y-2 p-4" data-testid="week-session-editor">
      {head}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-4">
        <div><dt className="text-[11px] uppercase text-foreground-500">Type</dt><dd>{KIND[w.type] ?? w.type}</dd></div>
        <div><dt className="text-[11px] uppercase text-foreground-500">Time</dt><dd>{clock(w.start)} – {clock(w.end)}</dd></div>
        {timesOnly ? null : <><div><dt className="text-[11px] uppercase text-foreground-500">Location</dt><dd>{roomName(w, i) ?? "—"}</dd></div>
        <div><dt className="text-[11px] uppercase text-foreground-500">Trainer</dt><dd>{trainerName(w, i) ?? "—"}</dd></div></>}
      </dl>
    </div>;
    // Only free times, rooms and trainers are listed (SESSION-AUTO-FIT); a change clears the fields after it (ROW-CASCADE).
    const starts = av.startTimes({ ...w, roomId: "", trainerId: "" }, i), ends = w.start ? av.endTimes({ ...w, roomId: "", trainerId: "" }, i) : [];
    const s = w.start ? toMin(w.start) : -1, e = w.end ? toMin(w.end) : -1, timed = s >= 0 && e > s;
    const freeRooms = av.rooms.filter((r) => !timed || av.roomFree(r.id, i, w.weekday, s, e))
            // SLOT-STATES: Free options first, Shared (pencilled) after.
            .sort((a, b) => Number(timed && av.pencilled("room", a.id, w.weekday, s, e)) - Number(timed && av.pencilled("room", b.id, w.weekday, s, e)));
    const freeStaff = av.staff.filter((t) => !timed || av.trainerFree(t.id, i, w.weekday, s, e))
            // SLOT-STATES: Free options first, Shared (pencilled) after.
            .sort((a, b) => Number(timed && av.pencilled("trainer", a.id, w.weekday, s, e)) - Number(timed && av.pencilled("trainer", b.id, w.weekday, s, e)));
    const withCurrent = (list: string[], v: string) => (v && !list.includes(v) && !autoFit ? [v, ...list] : list);
    const field = (label: string, el: ReactNode) => <label className="block text-xs font-semibold text-foreground-700">{label}<span className="mt-1 block font-normal">{el}</span></label>;
    const freeDays = WEEK_DAYS.map((_, k) => k + 1).filter((d) => d === w.weekday || av.startTimes({ ...w, weekday: d, start: "", end: "", roomId: "", trainerId: "" }, i).length > 0);
    // PICK-ROOM-TRAINER (owner 2026-12-08: "only show which are available"): only free rooms and trainers are listed; a chosen one that is
    // no longer free is named with the reason so it can be changed.
    const pickHint = (what: "room" | "trainer", freeCount: number, chosen: string, why: string | null) => chosen && why
      ? <p className={`mt-1 text-[11px] font-semibold ${what === "room" ? "text-red-700" : "text-amber-800"}`} role="alert">This {what} is {why}: {what === "room" ? "pick a free one." : "check before keeping them."}</p>
      : !freeCount && timed ? <p className="mt-1 text-[11px] text-amber-800">No {what} is free {WEEK_DAYS[w.weekday - 1]} {clock(w.start)}–{clock(w.end)}. Change the time, or set {what === "room" ? "the rooms'" : "the trainers'"} available hours in Bookings (Resources).</p>
      : <p className="mt-1 text-[11px] text-foreground-500">Only {what}s free then are listed.</p>;
    const roomWhyNow = w.roomId && timed ? av.roomWhy(w.roomId, i, w.weekday, s, e) : null;
    const trainerWhyNow = w.trainerId && timed ? av.trainerWhy(w.trainerId, i, w.weekday, s, e) : null;
    // ONLY-AVAILABLE (owner 2026-12-08: "Only allow what is available plz. room trainer and theory admin will pick it up"): Day, start and
    // end come one at a time with only free times; then Type, Room and Trainer are shown together for the admin to pick, each listing only
    // what is free then (a busy or over-hours trainer is shown with the reason but cannot be picked). Changing one of the three keeps the others.
    // rule-policy: technical only-available 2026-12-08 owner (ONLY-AVAILABLE): which pickers show and that only free options can be picked; no configurable value.
    const steps: { key: keyof WeekRow; label: string; shown: string | null; select: ReactNode }[] = [
      { key: "weekday", label: "Day", shown: WEEK_DAYS[w.weekday - 1] ?? null, select: <SearchableSelect aria-label="Day" className={input} value={w.weekday} onChange={(ev) => { setRow(i, { weekday: Number(ev.target.value) }); setStep(null); }}>{freeDays.map((d) => <option key={d} value={d}>{WEEK_DAYS[d - 1]}</option>)}</SearchableSelect> },
      { key: "start", label: "Starts", shown: w.start ? clock(w.start) : null, select: <SearchableSelect aria-label="Start time" className={input} value={w.start} onChange={(ev) => { setRow(i, { start: ev.target.value }); setStep(null); }}>
          <option value="">{starts.length ? "Pick a start" : "No free time this day"}</option>{withCurrent(starts, w.start).map((t) => <option key={t} value={t}>{t}</option>)}</SearchableSelect> },
      { key: "end", label: "Ends", shown: w.end ? clock(w.end) : null, select: <SearchableSelect aria-label="End time" className={input} value={w.end} onChange={(ev) => { setRow(i, { end: ev.target.value }); setStep(null); }}>
          <option value="">{ends.length ? "Pick an end" : "No free end"}</option>{withCurrent(ends, w.end).map((t) => <option key={t} value={t}>{t}</option>)}</SearchableSelect> },
    ];
    const classLen = timed ? (e - s) / 60 : 0;
    const trHint = pickHint("trainer", freeStaff.length, w.trainerId, trainerWhyNow);
    const trExtra = (t: { id: string }) => (av.pencilled("trainer", t.id, w.weekday, s, e) ? { title: TENTATIVE_TIP, suffix: " ✎ Shared · may be taken" } : {});
    const patch = (p: Partial<WeekRow>) => onChange(week.map((r, k) => (k === i ? { ...r, ...p } : r)));
    const current = step ?? steps.find((x) => !x.shown)?.key ?? null;
    const at = current ? steps.findIndex((x) => x.key === current) : steps.length;
    return <div className="space-y-3 p-4" data-testid="week-session-editor">
      {head}
      <div className="flex flex-wrap gap-1.5" data-testid="week-session-chips">{steps.slice(0, at).map((x) => <button key={x.key} type="button" onClick={() => setStep(x.key)}
        className="inline-flex items-center gap-1 rounded-full border border-background-300 bg-white px-2.5 py-1 text-xs text-foreground-800 hover:border-primary-400">
        <span className="text-foreground-500">{x.label}</span><b className="max-w-[9rem] truncate font-semibold">{x.shown}</b><i className="ri-pencil-line text-foreground-400" aria-hidden="true" /></button>)}</div>
      {current ? <div data-testid="week-session-step">{field(steps[at].label, steps[at].select)}
        {step && !timesOnly ? <p className="mt-1 text-[11px] text-foreground-500">Changing it clears the room and trainer; they come back with only what is free.</p> : null}</div> : null}
      {!current && timed ? <div className="grid gap-3 sm:grid-cols-3" data-testid="week-session-picks">
        {field("Type", <SearchableSelect aria-label="Kind" className={input} value={w.type} onChange={(ev) => patch({ type: ev.target.value as WeekRow["type"] })}><option value="theory">Theory</option><option value="practical">Practical</option><option value="assessment">Assessment</option></SearchableSelect>)}
        {timesOnly ? <p className="self-end text-xs text-foreground-600 sm:col-span-2" data-testid="week-times-only-note"><i className="ri-information-line mr-1" aria-hidden="true" />{TIMES_ONLY_NOTE}</p>
        : <div className="sm:col-span-2 grid gap-3 sm:grid-cols-2">
          {field("Room", <><SearchableSelect aria-label="Room" className={input} value={w.roomId} onChange={(ev) => patch({ roomId: ev.target.value })}><option value="">{freeRooms.length ? "Pick a room" : "No room free then"}</option>
            {w.roomId && roomWhyNow ? <option value={w.roomId} disabled>{roomName(w, i) ?? "Room"} · {roomWhyNow}</option> : null}
            <RoomOptions list={freeRooms} course={courseLocs} useFor={kindOfClass(w.type)} extra={(r) => timed && av.pencilled("room", r.id, w.weekday, s, e) ? { title: TENTATIVE_TIP, suffix: " ✎ Shared · may be taken" } : {}} /></SearchableSelect>{pickHint("room", freeRooms.length, w.roomId, roomWhyNow)}</>)}
          {field("Trainer", <><SearchableSelect aria-label="Trainer" className={input} value={w.trainerId} onChange={(ev) => { patch({ trainerId: ev.target.value }); void addTrainerToCourse(course, ev.target.value, courseTrainers); }}><option value="">{freeStaff.length ? "Pick a trainer" : "No trainer free then"}</option>
            {w.trainerId && trainerWhyNow && !freeStaff.some((t) => t.id === w.trainerId) ? <option value={w.trainerId} disabled>{trainerName(w, i) ?? "Trainer"} · {trainerWhyNow}</option> : null}
            <TrainerOptions list={freeStaff} all={av.staff} hours={trainerHours} classHours={classLen} course={courseTrainers} onlyFree extra={trExtra} /></SearchableSelect>{trWarn(w, freeStaff, classLen)}{trHint}</>)}
        </div>}
      </div> : null}
      <div className="flex items-center gap-2">
        {week.length > 1 ? <button type="button" className="text-sm font-semibold text-red-700 hover:underline" onClick={() => { onChange(week.filter((_, k) => k !== i)); setOpen(null); }}>Remove this session</button> : null}
        <button type="button" onClick={() => setOpen(null)} className="ml-auto rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700">Done</button>
      </div>
    </div>;
  };
  return <div className="space-y-2">
    {notice}
    {/* Phone: days down, the three parts of the day across. */}
    <div className="overflow-hidden rounded-lg border border-background-200 bg-background-50 sm:hidden">
      <table className="w-full table-fixed text-sm"><thead className="bg-background-100 text-[11px] uppercase text-foreground-500"><tr>
        <th className="w-11 px-1 py-1.5" />{PERIODS.map((p) => <th key={p.key} className="px-1 py-1.5 text-left">{p.label}</th>)}</tr></thead>
        <tbody>{WEEK_DAYS.map((d, k) => <tr key={d} className="border-t border-background-200 align-top">
          <th className="px-1 py-1.5 text-left text-xs font-semibold text-foreground-800">{d}</th>
          {PERIODS.map((p, pi) => <td key={p.key} className="px-0.5 py-1">{slot(k + 1, pi)}</td>)}
        </tr>)}</tbody></table>
    </div>
    {/* Wider screens: as the sketch, days across and Morning / Afternoon / Evening down. */}
    <div className="hidden overflow-x-auto rounded-lg border border-background-200 bg-background-50 sm:block">
      <table className="w-full min-w-[640px] table-fixed text-sm"><thead className="bg-background-100 text-[11px] uppercase text-foreground-500"><tr>
        <th className="w-20 px-2 py-1.5" />{WEEK_DAYS.map((d) => <th key={d} className="px-1 py-1.5 text-left">{d}</th>)}</tr></thead>
        <tbody>{PERIODS.map((p, pi) => <tr key={p.key} className="border-t border-background-200 align-top">
          <th className="px-2 py-1.5 text-left text-xs font-semibold text-foreground-800">{p.label}</th>
          {WEEK_DAYS.map((d, k) => <td key={d} className="px-1 py-1">{slot(k + 1, pi)}</td>)}
        </tr>)}</tbody></table>
    </div>
    {/* SESSION-POPUP (owner, 2026-12-04: "open popups, not a card, with easy modification based on selection, don't open all"): the
        session opens in a popup over the grid, one field at a time (ONE-FIELD-AT-A-TIME); Esc or a tap outside closes it. */}
    {open !== null && open < week.length ? createPortal(<div className="popup-drawer fixed inset-0 z-[85] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={() => setOpen(null)}>
      <div role="dialog" aria-modal="true" aria-label={`Session ${open + 1}`} className="max-h-[90vh] w-full overflow-auto rounded-t-2xl bg-background-50 shadow-xl sm:max-w-lg sm:rounded-2xl" onClick={(ev) => ev.stopPropagation()}>{editor()}</div>
    </div>, overlayRoot) : null}
    {editable && !week.length ? <p className="text-xs text-foreground-500">Tap + in a day&rsquo;s morning, afternoon or evening to add a session.</p> : null}
  </div>;
}

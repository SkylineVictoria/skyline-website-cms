// The week of classes (logic; the table is WeekClassesEditor.tsx) of a batch made by hand (owner, 2026-11-30): day, kind, start, end, room and trainer, offering only free times, rooms and
// trainers (AVAILABILITY: Bookings' room open hours, trainer availability and bookings, other cohorts' weeks and the classes already booked on
// these dates, the same sources as the daily timetable). Used by Cohort / Intake's Prerequisite and Catch-up batches and by the CoE / VoE
// PreReq master calendars (owner, 2026-12-01).
import { useEffect, useState } from "react";
import { roomAvailability, trainerAvailability, type AvailabilityRow, type RoomUse } from "@/lib/bookingApi";
import { onRules, ruleNumber, ruleObject, weekdayIndex } from "@/lib/businessRules";
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { holdKey, loadHoldKeys, type HoldKeys } from "@/pages/admin/lib/tentative";

/** A class planned elsewhere (another batch's week not booked yet): its room and trainer are taken at that time. */
export type Reserved = { weekday: number; start: string; end: string; roomId: string; trainerId: string };
export type WeekRow = { weekday: number; start: string; end: string; type: "theory" | "practical" | "assessment"; roomId: string; trainerId: string };
type BusyWindow = { weekday: number; start: string; end: string; day: string };
export const WEEK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** Half-hour class times between the Business Rules' earliest and latest (lms.class_suggestion_hours; 07:00–22:00 until loaded). */
const classTimes = () => {
  const h = ruleObject("lms.class_suggestion_hours", { earliest: "07:00" as unknown, latest: "22:00" as unknown });
  const ok = (v: unknown) => (typeof v === "string" && /^\d{2}:(00|30)$/.test(v) ? toMin(v) : null);
  const a = ok(h.earliest) ?? 7 * 60, b = ok(h.latest) ?? 22 * 60;
  const [lo, hi] = a < b ? [a, b] : [7 * 60, 22 * 60];
  return Array.from({ length: Math.floor((hi - lo) / 30) + 1 }, (_, k) => hhmm(lo + k * 30));
};
let CLASS_TIMES = classTimes();
onRules(() => { CLASS_TIMES = classTimes(); });
/** A trainer with no availability set: Business Rules lms.class_setup_availability_fallback (as the daily timetable). */
const trainerFallback = (): AvailabilityRow[] => {
  const fb = ruleObject("lms.class_setup_availability_fallback", { days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as unknown, start: "09:00", end: "22:00" });
  return (Array.isArray(fb.days) ? fb.days : []).map((d) => weekdayIndex(String(d))).filter((d) => d >= 0).map((weekday) => ({ weekday, start: String(fb.start), end: String(fb.end) }));
};

export type WeekAvailability = ReturnType<typeof useWeekAvailability>;
/** Rooms, trainers and what is free for the week's classes between `from` and `to` (yyyy-mm-dd). */
/** `own`: the batch's own booked week while it is being changed (BATCH-WEEK-EDIT): its own classes do not count as busy. */
export function useWeekAvailability(week: WeekRow[], from: string, to: string, reserved: Reserved[] = [], own: Reserved[] = []) {
  // COURSE-LOCATIONS (owner, 2026-12-08): each room keeps its location and kind, so pickers can list the course's rooms first.
  const [rooms, setRooms] = useState<{ id: string; name: string; locationId: string | null; kind: string | null }[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}`, locationId: x.id, kind: x.kind }))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then(setStaff).catch(() => undefined);
  }, []);
  const [roomHours, setRoomHours] = useState<Record<string, { avail: AvailabilityRow[]; uses: RoomUse[] }>>({});
  const [trainerHours, setTrainerHours] = useState<Record<string, { avail: AvailabilityRow[]; uses: RoomUse[] }>>({});
  const [busyWin, setBusyWin] = useState<{ trainers: Record<string, BusyWindow[]>; rooms: Record<string, BusyWindow[]> } | null>(null);
  const roomKey = rooms.map((r) => r.id).join(","), staffKey = staff.map((s) => s.id).join(",");
  useEffect(() => {
    for (const id of roomKey ? roomKey.split(",") : []) void roomAvailability(id)
      .then((r) => setRoomHours((m) => ({ ...m, [id]: { avail: r.availability, uses: r.bookings } }))).catch(() => setRoomHours((m) => ({ ...m, [id]: { avail: [], uses: [] } })));
  }, [roomKey]);
  useEffect(() => {
    for (const id of staffKey ? staffKey.split(",") : []) void trainerAvailability(id)
      .then((r) => setTrainerHours((m) => ({ ...m, [id]: { avail: r.availability, uses: r.bookings } }))).catch(() => setTrainerHours((m) => ({ ...m, [id]: { avail: [], uses: [] } })));
  }, [staffKey]);
  useEffect(() => {
    // no dates (a master week pattern): only the Bookings hours apply, there are no dated busy times to read
    if (!from) { setBusyWin({ trainers: {}, rooms: {} }); return; }
    let live = true;
    setBusyWin(null); // FREE-ONLY-EVERYWHERE: the last dates' busy times are not used for the new ones
    void supabase.rpc("rto_busy_windows_from", { p_start: from }).then(({ data }) => { if (live) setBusyWin((data as typeof busyWin) ?? { trainers: {}, rooms: {} }); });
    return () => { live = false; };
  }, [from]);
  // SOFT-HOLD-UI (owner, 2026-12-07): a tentative class (an empty CoE / VoE batch) holds no room or trainer: it is free here, shown as
  // "pencilled in", never blocking. Its times are read for the year ahead (resource_calendar); a time with any booked class stays busy.
  // rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): tentative classes count as free; the database confirms the room when a student is placed. No configurable value.
  const [holds, setHolds] = useState<HoldKeys>({ hard: new Set(), soft: new Set() });
  useEffect(() => {
    if (!from) { setHolds({ hard: new Set(), soft: new Set() }); return; }
    let live = true;
    const last = addDays(from, 364), stop = to && to < last ? to : last;
    void loadHoldKeys(from, stop).then((h) => { if (live) setHolds(h); }).catch(() => undefined);
    return () => { live = false; };
  }, [from, to]);
  // OPEN-END-BUSY (owner 2026-12-08: "How did the clash happen?"): with no end date the week runs on, so a class on any later date is busy too.
  const end = to || "9999-12-31";
  const inRange = (u: RoomUse) => (!u.endDate || u.endDate >= from) && u.startDate <= end;
  const isOwn = (key: "roomId" | "trainerId", id: string, wd: number, a: string, b: string) =>
    own.some((x) => x[key] === id && x.weekday % 7 === wd % 7 && toMin(x.start) === toMin(a) && toMin(x.end) === toMin(b));
  // rule-policy: technical batch-week-edit 2026-12-02 owner (BATCH-WEEK-EDIT): the batch's own booked classes are not counted as busy while its week is changed; no configurable value.
  const overlapsUse = (uses: RoomUse[], wd: number, s: number, e: number, mine: (a: string, b: string) => boolean = () => false) =>
    uses.some((u) => !u.tentative && u.weekday === wd % 7 && toMin(u.startTime) < e && toMin(u.endTime) > s && inRange(u) && !mine(u.startTime, u.endTime));
  // rule-policy: technical batch-week-edit 2026-12-02 owner (BATCH-WEEK-EDIT): the batch's own booked classes are not counted as busy while its week is changed; no configurable value.
  const overlapsBusy = (list: BusyWindow[] | undefined, wd: number, s: number, e: number, mine: (a: string, b: string) => boolean = () => false, kind?: "room" | "trainer", id?: string) =>
    (list ?? []).some((b) => b.weekday === wd && toMin(b.start) < e && toMin(b.end) > s && b.day <= end && !mine(b.start, b.end)
      && !(kind && id && holds.soft.has(holdKey(kind, id, b.weekday, b.start, b.end))));
  /** A tentative class sits there (free, "pencilled in"). */
  const pencilled = (kind: "room" | "trainer", id: string, wd: number, s: number, e: number) =>
    ((kind === "room" ? busyWin?.rooms[id] : busyWin?.trainers[id]) ?? []).some((b) => b.weekday === wd && toMin(b.start) < e && toMin(b.end) > s && b.day <= end
      && holds.soft.has(holdKey(kind, id, b.weekday, b.start, b.end)));
  const covers = (rows: AvailabilityRow[], wd: number, s: number, e: number) => rows.some((r) => r.weekday === wd % 7 && toMin(r.start) <= s && toMin(r.end) >= e);
  /** Open and not booked elsewhere (Bookings, other cohorts' weeks, classes on these dates), whatever this week holds. */
  const heldBy = (key: "roomId" | "trainerId", id: string, wd: number, s: number, e: number) =>
    reserved.some((x) => x[key] === id && x.weekday % 7 === wd % 7 && toMin(x.start) < e && toMin(x.end) > s);
  // FREE-ONLY-EVERYWHERE (owner, 2026-12-03: "only activate hours which have room and trainer availability, on all places, no random
  // guesses"): a room or trainer whose Bookings hours or busy times are not read yet is not free (nothing is offered on a guess).
  // rule-policy: technical free-only-everywhere 2026-12-03 owner (FREE-ONLY-EVERYWHERE): unknown availability is not free; no configurable value.
  const roomOpen = (id: string, wd: number, s: number, e: number) => {
    if (heldBy("roomId", id, wd, s, e)) return false;
    const h = roomHours[id];
    if (!h || !busyWin) return false;
    // AVAILABILITY-ONLY (owner, 2026-12-01): a room with no availability in Bookings is not offered.
    if (h && (!h.avail.length || !covers(h.avail, wd, s, e))) return false;
    // rule-policy: technical batch-week-edit 2026-12-02 owner (BATCH-WEEK-EDIT): own classes are not busy; no configurable value.
    const mine = (a: string, b: string) => isOwn("roomId", id, wd, a, b);
    if (h && overlapsUse(h.uses, wd, s, e, mine)) return false;
    return !overlapsBusy(busyWin?.rooms[id], wd, s, e, mine, "room", id);
  };
  const trainerOpen = (id: string, wd: number, s: number, e: number) => {
    if (heldBy("trainerId", id, wd, s, e)) return false;
    const h = trainerHours[id];
    if (!h || !busyWin) return false;
    if (h && (!h.avail.length || !covers(h.avail, wd, s, e))) return false;
    // rule-policy: technical batch-week-edit 2026-12-02 owner (BATCH-WEEK-EDIT): own classes are not busy; no configurable value.
    const mine = (a: string, b: string) => isOwn("trainerId", id, wd, a, b);
    if (h && overlapsUse(h.uses, wd, s, e, mine)) return false;
    return !overlapsBusy(busyWin?.trainers[id], wd, s, e, mine, "trainer", id);
  };
  // PICK-ROOM-TRAINER (owner 2026-12-08: "give me the option to select room and trainer with validation, and change it"): why a room or
  // trainer cannot take a class then (null = free), so the pickers list everyone and grey out the rest with the reason.
  // rule-policy: technical pick-room-trainer 2026-12-08 owner (PICK-ROOM-TRAINER): reasons only, the same checks as roomFree / trainerFree; no configurable value.
  const whyNot = (key: "roomId" | "trainerId", id: string, i: number, wd: number, s: number, e: number): string | null => {
    if (week.some((o, k) => k !== i && o[key] === id && o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s)) return "in another session this week";
    if (heldBy(key, id, wd, s, e)) return "in another timetable then";
    const h = key === "roomId" ? roomHours[id] : trainerHours[id];
    if (!h || !busyWin) return "still reading Bookings";
    if (!h.avail.length) return "no available hours in Bookings";
    if (!covers(h.avail, wd, s, e)) return "not available then (Bookings hours)";
    const open = key === "roomId" ? roomOpen(id, wd, s, e) : trainerOpen(id, wd, s, e);
    return open ? null : "booked then";
  };
  const roomWhy = (id: string, i: number, wd: number, s: number, e: number) => whyNot("roomId", id, i, wd, s, e);
  const trainerWhy = (id: string, i: number, wd: number, s: number, e: number) => whyNot("trainerId", id, i, wd, s, e);
  const roomFree = (id: string, i: number, wd: number, s: number, e: number) =>
    !week.some((o, k) => k !== i && o.roomId === id && o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s) && roomOpen(id, wd, s, e);
  const trainerFree = (id: string, i: number, wd: number, s: number, e: number) =>
    !week.some((o, k) => k !== i && o.trainerId === id && o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s) && trainerOpen(id, wd, s, e);
  /** Can row i run from s to e: not over another class of its day, and its room / trainer (or, when none is picked, at least one) free then. */
  const slotFree = (w: WeekRow, i: number, s: number, e: number) =>
    !week.some((o, k) => k !== i && o.weekday === w.weekday && toMin(o.start) < e && toMin(o.end) > s)
    && (w.roomId ? roomFree(w.roomId, i, w.weekday, s, e) : rooms.some((r) => roomFree(r.id, i, w.weekday, s, e)))
    && (w.trainerId ? trainerFree(w.trainerId, i, w.weekday, s, e) : staff.some((t) => trainerFree(t.id, i, w.weekday, s, e)));
  const startTimes = (w: WeekRow, i: number) => CLASS_TIMES.slice(0, -1).filter((t) => slotFree(w, i, toMin(t), toMin(t) + 30));
  const endTimes = (w: WeekRow, i: number) => {
    const out: string[] = [];
    if (!w.start) return out;
    for (const t of CLASS_TIMES) { if (t <= w.start) continue; if (!slotFree(w, i, toMin(w.start), toMin(t))) break; out.push(t); }
    return out;
  };
  // Every room's and trainer's Bookings and the other cohorts' weeks are read: auto-fill waits for them.
  // rule-policy: technical auto-week Auto-fill picks a week of classes from what Bookings show as free.
  const loaded = busyWin !== null && rooms.length > 0 && staff.length > 0 && rooms.every((r) => roomHours[r.id]) && staff.every((s) => trainerHours[s.id]);
  return { rooms, staff, roomFree, trainerFree, roomOpen, trainerOpen, startTimes, endTimes, loaded, pencilled, roomWhy, trainerWhy };
}

/**
 * RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): the course wizard's weekly timetables and PreReq calendars take days, times and type only;
 * rooms and trainers are given when students join the batch. This wraps an availability so every class time is offered (only the week's
 * own classes block a time), everything counts as open, and one blank room and trainer let autoWeek / prereqFill lay out the times.
 * `avoid` (e.g. a PreReq week's regular week): Fill with AI lays the times out around those classes; picking by hand is not limited.
 */
export function timesOnlyAvailability(av: WeekAvailability, week: WeekRow[], avoid: WeekRow[] = []): WeekAvailability {
  const clear = (w: WeekRow, i: number, s: number, e: number) =>
    !week.some((o, k) => k !== i && o.weekday === w.weekday && toMin(o.start) < e && toMin(o.end) > s);
  const startTimes = (w: WeekRow, i: number) => CLASS_TIMES.slice(0, -1).filter((t) => clear(w, i, toMin(t), toMin(t) + 30));
  const endTimes = (w: WeekRow, i: number) => {
    const out: string[] = [];
    if (!w.start) return out;
    for (const t of CLASS_TIMES) { if (t <= w.start) continue; if (!clear(w, i, toMin(w.start), toMin(t))) break; out.push(t); }
    return out;
  };
  const open = (_id: string, wd: number, s: number, e: number) => !avoid.some((o) => o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s);
  const yes = () => true;
  const none = () => null;
  const no = () => false;
  return {
    ...av,
    rooms: [{ id: "", name: "", locationId: null, kind: null }],
    staff: [{ id: "", name: "", email: "" } as StaffOption],
    roomFree: yes, trainerFree: yes, roomOpen: open, trainerOpen: open,
    startTimes, endTimes, loaded: true, pencilled: no, roomWhy: none, trainerWhy: none,
  };
}

/** What stops the week from being saved: times, overlaps, and (unless `timesOnly`) each class's room and trainer picked and free. */
export function weekProblems(week: WeekRow[], av: WeekAvailability, timesOnly = false): string[] {
  const out: string[] = [];
  if (!week.length) out.push("Add at least one class.");
  week.forEach((w, i) => { if (!w.start || !w.end || w.end <= w.start) out.push(`Class ${i + 1} (${WEEK_DAYS[w.weekday - 1]}): the end time must be after the start time.`); });
  week.forEach((w, i) => week.forEach((o, k) => { if (k > i && o.weekday === w.weekday && o.start < w.end && w.start < o.end) out.push(`Classes ${i + 1} and ${k + 1} overlap on ${WEEK_DAYS[w.weekday - 1]}.`); }));
  // FREE-ONLY-EVERYWHERE: until Bookings are read nothing counts as free; one line instead of a "not free" per class.
  if (timesOnly) return out;
  if (week.length && !av.loaded) out.push("Reading Bookings…");
  week.forEach((w, i) => {
    if (!w.start || !w.end || w.end <= w.start || !av.loaded) return;
    const s = toMin(w.start), e = toMin(w.end), day = WEEK_DAYS[w.weekday - 1];
    if (w.roomId && !av.roomFree(w.roomId, i, w.weekday, s, e)) out.push(`Class ${i + 1} (${day} ${w.start}–${w.end}): the room is not free then (Bookings).`);
    if (w.trainerId && !av.trainerFree(w.trainerId, i, w.weekday, s, e)) out.push(`Class ${i + 1} (${day} ${w.start}–${w.end}): the trainer is not available then (Bookings).`);
    if (!w.roomId) out.push(`Class ${i + 1} (${day}): pick a room.`);
    if (!w.trainerId) out.push(`Class ${i + 1} (${day}): pick a trainer.`);
  });
  return out;
}

/** Hours a week of the classes (for the weekly limits). */
export const weekHours = (week: WeekRow[]) => week.reduce((n, w) => n + (w.start && w.end && w.end > w.start ? (toMin(w.end) - toMin(w.start)) / 60 : 0), 0);


/**
 * AUTO-WEEK (owner, 2026-12-01: "let it help pick the timing, room and trainer based on availability"): a week of classes for `hours` a week,
 * the preferred days first (then the other days for what is left), in 4-hour blocks and shorter ones for the gaps, each with the first room
 * and trainer free then in Bookings (one trainer kept for the week where possible). Returns fewer hours when not enough is free.
 */
export function autoWeek(av: WeekAvailability, hours: number): WeekRow[] {
  // AUTO-WEEK-ANY-TIME (owner 2026-12-01: "AI is not picking data properly"): the week is searched in 30-minute steps across the day
  // (Business Rule lms.class_suggestion_hours), 4-hour classes first, then 3, 2 and 1 hour for what is left; each class in a room and with a
  // trainer that are open then (Bookings availability, other cohorts' weeks, classes on these dates).
  // FREE-HOURS (owner 2026-12-02: "use free hours properly"): a day takes classes up to lms.class_suggested_day_cap hours (not one class a
  // day), the preferred days (lms.class_suggestion_preferred_days) are filled first, the day with fewest hours first, and only the hours
  // that still do not fit go on the other days of the week whose trainers and rooms are free.
  // rule-policy: technical auto-week Auto-fill picks a week of classes from what Bookings show as free.
  const cap = Math.max(1, ruleNumber("lms.class_suggested_day_cap", 8)) * 60;
  const preferred = Math.min(7, Math.max(1, Math.round(ruleNumber("lms.class_suggestion_preferred_days", 5))));
  const pools = [Array.from({ length: preferred }, (_, k) => k + 1), Array.from({ length: 7 - preferred }, (_, k) => preferred + k + 1)];
  const out: WeekRow[] = [];
  let lead: string | undefined;
  const grid = CLASS_TIMES.map(toMin);
  const lastEnd = grid[grid.length - 1];
  const overlaps = (o: WeekRow, wd: number, s: number, e: number) => o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s;
  // rule-policy: technical free-hours 2026-12-02 owner (FREE-HOURS): auto-fill uses every free hour of the week; fixed, no configurable value.
  const dayMin = (wd: number) => weekHours(out.filter((o) => o.weekday === wd)) * 60;
  const tryDay = (wd: number, len: number) => {
    for (const s of grid) {
      const e = s + len;
      if (e > lastEnd) break;
      if (out.some((o) => overlaps(o, wd, s, e))) continue; // one class of this batch at a time
      const room = av.rooms.find((r) => av.roomOpen(r.id, wd, s, e));
      if (!room) continue;
      const order = lead ? [...av.staff.filter((x) => x.id === lead), ...av.staff.filter((x) => x.id !== lead)] : av.staff;
      const trainer = order.find((x) => av.trainerOpen(x.id, wd, s, e));
      if (!trainer) continue;
      lead = lead ?? trainer.id;
      out.push({ weekday: wd, start: hhmm(s), end: hhmm(e), type: "theory", roomId: room.id, trainerId: trainer.id });
      return true;
    }
    return false;
  };
  for (const days of pools) {
  // rule-policy: technical auto-week 2026-12-02 owner (FREE-HOURS): class lengths tried in order; fixed, no configurable value.
    for (const dur of [240, 180, 120, 60]) {
      let placed = true;
      while (placed && weekHours(out) < hours) {
        placed = false;
        // rule-policy: technical free-hours 2026-12-02 owner (FREE-HOURS): auto-fill uses every free hour of the week; fixed, no configurable value.
        const len = Math.min(dur, Math.max(60, Math.ceil(((hours - weekHours(out)) * 60) / 30) * 30));
        for (const wd of [...days].sort((a, b) => dayMin(a) - dayMin(b) || a - b)) {
          if (dayMin(wd) + len > cap) continue;
          if (tryDay(wd, len)) { placed = true; break; }
        }
      }
      if (weekHours(out) >= hours) break;
    }
    if (weekHours(out) >= hours) break;
  }
  return out.sort((a, b) => a.weekday - b.weekday || toMin(a.start) - toMin(b.start));
}

// rule-policy: technical course-room-trainer 2026-12-09 owner (COURSE-ROOM-TRAINER): labels and an overlap test for the wizard's one trainer and room; no configurable value.
/** COURSE-ROOM-TRAINER: "Mon 09:00" for a session. */
export const sessionAt = (s: WeekRow) => `${WEEK_DAYS[s.weekday - 1] ?? ""} ${s.start}`;

/** Two sessions of different timetables at the same time: one room and one trainer cannot take both. */
export function sessionsOverlap(sessions: WeekRow[]): string {
  for (let i = 0; i < sessions.length; i++) for (let k = i + 1; k < sessions.length; k++) {
    const a = sessions[i], b = sessions[k];
    if (a.weekday === b.weekday && toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end)) return sessionAt(a);
  }
  return "";
}

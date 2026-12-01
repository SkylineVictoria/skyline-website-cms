// The week of classes (logic; the table is WeekClassesEditor.tsx) of a batch made by hand (owner, 2026-11-30): day, kind, start, end, room and trainer, offering only free times, rooms and
// trainers (AVAILABILITY: Bookings' room open hours, trainer availability and bookings, other cohorts' weeks and the classes already booked on
// these dates, the same sources as the daily timetable). Used by Cohort / Intake's Prerequisite and Catch-up batches and by the CoE / VoE
// PreReq master calendars (owner, 2026-12-01).
import { useEffect, useState } from "react";
import { roomAvailability, trainerAvailability, type AvailabilityRow, type RoomUse } from "@/lib/bookingApi";
import { onRules, ruleObject, weekdayIndex } from "@/lib/businessRules";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";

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
export function useWeekAvailability(week: WeekRow[], from: string, to: string) {
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}` }))))).catch(() => undefined);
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
    if (!from) return;
    let live = true;
    void supabase.rpc("rto_busy_windows_from", { p_start: from }).then(({ data }) => { if (live) setBusyWin((data as typeof busyWin) ?? { trainers: {}, rooms: {} }); });
    return () => { live = false; };
  }, [from]);
  const end = to || from;
  const inRange = (u: RoomUse) => (!u.endDate || u.endDate >= from) && u.startDate <= end;
  const overlapsUse = (uses: RoomUse[], wd: number, s: number, e: number) => uses.some((u) => u.weekday === wd % 7 && toMin(u.startTime) < e && toMin(u.endTime) > s && inRange(u));
  const overlapsBusy = (list: BusyWindow[] | undefined, wd: number, s: number, e: number) => (list ?? []).some((b) => b.weekday === wd && toMin(b.start) < e && toMin(b.end) > s && b.day <= end);
  const covers = (rows: AvailabilityRow[], wd: number, s: number, e: number) => rows.some((r) => r.weekday === wd % 7 && toMin(r.start) <= s && toMin(r.end) >= e);
  const roomFree = (id: string, i: number, wd: number, s: number, e: number) => {
    if (week.some((o, k) => k !== i && o.roomId === id && o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s)) return false;
    const h = roomHours[id];
    if (h && h.avail.length && !covers(h.avail, wd, s, e)) return false;
    if (h && overlapsUse(h.uses, wd, s, e)) return false;
    return !overlapsBusy(busyWin?.rooms[id], wd, s, e);
  };
  const trainerFree = (id: string, i: number, wd: number, s: number, e: number) => {
    if (week.some((o, k) => k !== i && o.trainerId === id && o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s)) return false;
    const h = trainerHours[id];
    if (h && !covers(h.avail.length ? h.avail : trainerFallback(), wd, s, e)) return false;
    if (h && overlapsUse(h.uses, wd, s, e)) return false;
    return !overlapsBusy(busyWin?.trainers[id], wd, s, e);
  };
  /** Can row i run from s to e: not over another class of its day, and its room / trainer (or, when none is picked, at least one) free then. */
  const slotFree = (w: WeekRow, i: number, s: number, e: number) =>
    !week.some((o, k) => k !== i && o.weekday === w.weekday && toMin(o.start) < e && toMin(o.end) > s)
    && (w.roomId ? roomFree(w.roomId, i, w.weekday, s, e) : !rooms.length || rooms.some((r) => roomFree(r.id, i, w.weekday, s, e)))
    && (w.trainerId ? trainerFree(w.trainerId, i, w.weekday, s, e) : !staff.length || staff.some((t) => trainerFree(t.id, i, w.weekday, s, e)));
  const startTimes = (w: WeekRow, i: number) => CLASS_TIMES.slice(0, -1).filter((t) => slotFree(w, i, toMin(t), toMin(t) + 30));
  const endTimes = (w: WeekRow, i: number) => {
    const out: string[] = [];
    if (!w.start) return out;
    for (const t of CLASS_TIMES) { if (t <= w.start) continue; if (!slotFree(w, i, toMin(w.start), toMin(t))) break; out.push(t); }
    return out;
  };
  return { rooms, staff, roomFree, trainerFree, startTimes, endTimes };
}

/** What stops the week from being saved: times, overlaps, and each class's room and trainer picked and free. */
export function weekProblems(week: WeekRow[], av: WeekAvailability): string[] {
  const out: string[] = [];
  if (!week.length) out.push("Add at least one class.");
  week.forEach((w, i) => { if (!w.start || !w.end || w.end <= w.start) out.push(`Class ${i + 1} (${WEEK_DAYS[w.weekday - 1]}): the end time must be after the start time.`); });
  week.forEach((w, i) => week.forEach((o, k) => { if (k > i && o.weekday === w.weekday && o.start < w.end && w.start < o.end) out.push(`Classes ${i + 1} and ${k + 1} overlap on ${WEEK_DAYS[w.weekday - 1]}.`); }));
  week.forEach((w, i) => {
    if (!w.start || !w.end || w.end <= w.start) return;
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


// SLOT-PLANNER (owner 2026-12-10: "create a screen like Mon, Tue, Wed, Morning, Afternoon and all boxes: which are allowed and which boxes
// have what problem, so the user can pick which to go or no go with simple clicks"): the batch's week as a grid of time boxes (Mon-Sun x
// Morning / Afternoon / Evening). Each box says whether a trainer and a room of the course are free there for the 12 weeks from the first
// start (batch_slot_check), and if not, why. A click picks or drops a box; the picked boxes add up to the week's hours and are saved as
// the batch's week (batch_week_save, which lays its classes out again and checks the CoE / VoE hours).
// rule-policy: technical slot-planner 2026-12-10 owner (SLOT-PLANNER): display, batch_slot_check and batch_week_save; the database checks the week; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TrainerRules } from "@/components/compliance/RuleGate";
import { supabase } from "@/pages/admin/lib/supabase";
import { Button } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import Drawer from "@/components/ui/Drawer";
import CourseTrainersDrawer from "@/pages/admin/lms/CourseTrainersDrawer";
import CourseRoomsDrawer from "@/pages/admin/lms/CourseRoomsDrawer";
import { LOAD_HOURS } from "@/pages/admin/lib/rto";
import { toMin } from "@/pages/admin/lib/weekClasses";
import { useDataVersion } from "@/lib/liveData";
import { courseTrainersList } from "@/pages/admin/lib/courseTrainers";
import { courseRooms } from "@/pages/admin/lib/courseStaffChoice";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { institutionToday } from "@/lib/timeZone";

type Res = { id: string; name: string; free: boolean; why: string | null; taken?: string };
type Claim = { kind: "t" | "r"; id: string; weekday: number; start: string; end: string; batchId: string; batch: string };
type Slot = { weekday: number; start: string; end: string; rooms: Res[]; trainers: Res[] };
type BxClass = { id: string; session_date: string; start_time: string; end_time: string; trainer_id: string | null; room_id: string | null };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
type Session = { weekday: number; startTime: string; endTime: string; type: string; roomId?: string | null; trainerId?: string | null };

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PARTS = [{ key: "morning", label: "Morning", start: "09:00" }, { key: "afternoon", label: "Afternoon", start: "13:00" }, { key: "evening", label: "Evening", start: "18:00" }] as const;
const TIMES = Array.from({ length: 33 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`); // 06:00 .. 22:00
const addH = (t: string, h: number) => { const m = toMin(t) + h * 60; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const partOf = (t: string) => (toMin(t) < 12 * 60 ? 0 : toMin(t) < 17 * 60 ? 1 : 2);
const key = (wd: number, p: number) => `${wd}:${p}`;
const keyOf = (picked: Set<string>, starts: string[], as: Record<string, { t: string; r: string }>) =>
  [...picked].sort().map((k) => `${k}@${starts[Number(k.split(":")[1])]}/${as[k]?.t ?? ""}/${as[k]?.r ?? ""}`).join(",");

// SLOT-LOCAL-CHECK (owner 2026-12-10: "insert the trainer and room assigned for this course and show free or busy here"): until
// batch_slot_check is on the database, the same answer is worked out here from resource_availability (live, one read per trainer and
// room of the course for the 12 weeks): time off, outside open hours, or a confirmed class of another batch at that time.
type Av = { openHours: { weekday: number; start: string; end: string }[]; days: { date: string; timeOff: string | null; blocks: { classes: { start: string; end: string; batchId: string | null; batchName: string | null; tentative: boolean }[] }[] }[] };
type Local = { from: string; trainers: { id: string; name: string; av: Av }[]; rooms: { id: string; name: string; av: Av }[] };
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const dm = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { day: "2-digit", month: "short", timeZone: "UTC" });
function busyWhy(av: Av, wd: number, start: string, end: string, batchId: string, kind: "trainer" | "room"): string | null {
  const s = toMin(start), e = toMin(end);
  for (const day of av.days) {
    const sun0 = new Date(`${day.date}T00:00:00Z`).getUTCDay();
    if ((sun0 === 0 ? 7 : sun0) !== wd) continue;
    if (day.timeOff !== null) return `${dm(day.date)}: ${day.timeOff || "Time off"}`;
    if (av.openHours.length && !av.openHours.some((h) => h.weekday === sun0 && toMin(h.start) <= s && toMin(h.end) >= e)) {
      // OPEN-HOURS-REASON (owner 2026-12-10: "no one has picked this room, so why is it not available"): say the hours it is open
      const open = av.openHours.filter((h) => h.weekday === sun0).map((h) => `${clock(h.start)}–${clock(h.end)}`).join(", ");
      return `${kind === "room" ? "Not booked; open" : "Not booked; works"} ${open || "no hours"} on ${DAYS[wd - 1]}${kind === "room" ? " (change under Course rooms › Hours)" : " (change under Course trainers › Availability)"}`;
    }
    for (const b of day.blocks) for (const c of b.classes) {
      if (c.tentative || c.batchId === batchId || toMin(c.end) <= s || toMin(c.start) >= e) continue;
      return `${dm(day.date)}: ${kind === "room" ? "Used by" : "Teaching"} ${c.batchName ?? "another class"} ${clock(c.start)}–${clock(c.end)}`;
    }
  }
  return null;
}
async function loadLocal(courseId: string, from: string | null): Promise<Local> {
  const today = institutionToday();
  const f = from && from > today ? from : today;
  const to = isoDay(new Date(Date.parse(`${f}T00:00:00Z`) + 83 * 86400000));
  const avail = async (kind: "trainer" | "room", id: string) => {
    const { data, error } = await supabase.rpc("resource_availability", { p_kind: kind, p_id: id, p_from: f, p_to: to });
    if (error) throw new Error(error.message);
    return data as Av & { name: string };
  };
  const tr = (await courseTrainersList(courseId)).filter((t) => t.status === "confirmed" && (t.staffStatus ?? "active") === "active")
    .sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name));
  const rm = (await courseRooms(courseId)) ?? [];
  const { data: active } = rm.length ? await supabase.from("classrooms").select("id, name, is_active").in("id", rm.map((r) => r.roomId)) : { data: [] };
  const rooms = ((active ?? []) as { id: string; name: string; is_active: boolean }[]).filter((r) => r.is_active)
    .sort((a, b) => Number(rm.find((x) => x.roomId === b.id)?.isMain) - Number(rm.find((x) => x.roomId === a.id)?.isMain) || a.name.localeCompare(b.name));
  return {
    from: f,
    trainers: await Promise.all(tr.map(async (t) => ({ id: t.staffId, name: t.name, av: await avail("trainer", t.staffId) }))),
    rooms: await Promise.all(rooms.map(async (r) => ({ id: r.id, name: r.name, av: await avail("room", r.id) }))),
  };
}

export type SlotPick = { room: string; trainer: string; roomName: string; trainerName: string };

/** onPick: Assign batch's step 1 (ASSIGN-SETS-STAFF): below the grid the trainer and room free in every picked box are chosen; the week is
 *  saved first when it was changed, then the pick goes on to the students. */
/** focusClass: CALENDAR-CLICK-LIKE-COHORTS (owner 2026-12-10: "make it easy clickable like Cohorts"): a class clicked on the Resource calendar
 *  opens this batch's box drawer at once, on "One class only" with that class picked (trainer, room, time); "Every ... class" stays one click away. */
export default function BatchSlotPlanner({ batchId, courseId, from, onSaved, onPick, focusClass }: { batchId: string; courseId?: string; from: string | null; onSaved?: () => void; onPick?: (p: SlotPick) => void;
  focusClass?: { id: string; date: string; start: string } }) {
  const [week, setWeek] = useState<{ calendar: "coe" | "voe" | null; sessions: Session[] } | null>(null);
  const [starts, setStarts] = useState<string[]>(PARTS.map((p) => p.start));
  const [len, setLen] = useState(4);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rawSlots, setSlots] = useState<Slot[] | null>(null);
  // SHARED-NOT-FREE (owner 2026-12-11: "batch 1 has the same allocation of Aalap as batch 2 and the calendar allows picking them; it should
  // show as shared, not free; show who else is using it; if someone else took it, it must be gone"): a trainer / room another batch has
  // planned at that weekday and time (its week or its held classes: batch_week_claims) is not free here and says which batch has it.
  // rule-policy: technical shared-not-free 2026-12-11 owner (SHARED-NOT-FREE): other batches' planned resources shown as taken; no configurable value.
  const [claims, setClaims] = useState<Claim[]>([]);
  useEffect(() => {
    let live = true;
    void supabase.rpc("batch_week_claims", { p_batch: batchId }).then(({ data, error: e }) => { if (live) setClaims(e ? [] : ((data as Claim[] | null) ?? [])); });
    return () => { live = false; };
  }, [batchId]);
  const slots = useMemo(() => {
    if (!rawSlots || !claims.length) return rawSlots;
    const mark = (list: Res[], kind: "t" | "r", sl: Slot) => list.map((x) => {
      const c = claims.find((y) => y.kind === kind && y.id === x.id && y.weekday === sl.weekday && toMin(y.start) < toMin(sl.end) && toMin(y.end) > toMin(sl.start));
      return c ? { ...x, free: false, taken: c.batch, why: `Shared: ${c.batch} has ${kind === "t" ? "this trainer" : "this room"} ${DAYS[c.weekday - 1]} ${clock(c.start)}–${clock(c.end)}` } : x;
    });
    return rawSlots.map((sl) => ({ ...sl, trainers: mark(sl.trainers, "t", sl), rooms: mark(sl.rooms, "r", sl) }));
  }, [rawSlots, claims]);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [savedKey, setSavedKey] = useState("");
  // STAFF-TICKS (owner 2026-12-10: "course trainers and rooms ticked by default, can be unticked, at least one must stay"): only the
  // ticked trainers and rooms are used in the boxes; null = all of them.
  const [useT, setUseT] = useState<Set<string> | null>(null);
  const [useR, setUseR] = useState<Set<string> | null>(null);
  const [local, setLocal] = useState<Local | null>(null);
  const assignMode = !!onPick;
  // BOX-STAFF (owner 2026-12-10: "a drop-down for trainer and room in the boxes, free and not free, so the user can pick; a batch can have
  // one or more trainers"): each picked box has its own trainer and room (saved per class time by batch_week_save); the drop-downs under
  // the grid set one for all the picked boxes where it is free.
  // BOX-DRAWER (owner 2026-12-10: "course trainers and room drop-downs on top; for each day open a drawer where the trainer and room can
  // be changed if available"): the drop-downs set all picked boxes; a box's "Change" opens its drawer with every trainer and room, free or why not.
  const [boxOf, setBoxOf] = useState<string | null>(null);
  // COURSE-STAFF-HERE (owner 2026-12-10: "allow adding a trainer and room for this course"): on a batch, the course's trainers and rooms
  // open in their drawers from above the grid; the grid checks again when they change.
  const [courseDrawer, setCourseDrawer] = useState<"" | "trainers" | "theory" | "practical">("");
  const [again, setAgain] = useState(0);
  // BOX-CHANGE-SCOPE (owner 2026-12-10: "the trainer and room change must be right for the current class or the future ones"): on a running
  // batch the box drawer asks: every class at this time from now on (the week, batch_week_save) or one class (batch_resources_set, scope class).
  const [bx, setBx] = useState<{ t: string; r: string }>({ t: "", r: "" });
  const [bxScope, setBxScope] = useState<"weekly" | "one">("weekly");
  const [bxClass, setBxClass] = useState("");
  // ONE-CLASS-TIME (owner, 2026-12-10: "One class is not allowing to change the time to another time with a trainer and room that are available"):
  // the picked class can also move to another time or day (Reschedule a class: only free times, trainer / room cards).
  // rule-policy: technical one-class-time 2026-12-10 owner (ONE-CLASS-TIME): opens Reschedule a class for the picked class; the database checks the move. No configurable value.
  const [moving, setMoving] = useState<{ id: string; mode: "once" | "from_here" } | null>(null);
  const [bxClasses, setBxClasses] = useState<BxClass[]>([]);
  // ONE-CLASS-DAY (owner 2026-12-10: "for One class only create a good view"): the picked class's trainers and rooms are checked for that
  // date only (batch_slot_check from that date: a resource is busy that day when its first clash is on that date).
  const [dayBusy, setDayBusy] = useState<{ date: string; t: Record<string, string | null>; r: Record<string, string | null> } | null>(null);
  const [bxBusy, setBxBusy] = useState(false);
  const openBox = (k: string) => {
    { const sl = at(Number(k.split(":")[0]), Number(k.split(":")[1])), a = assign[k] ?? { t: "", r: "" };
      // a trainer / room no longer on the course is not preselected: the admin picks one of the course's
      setBoxOf(k); setBx({ t: sl?.trainers.some((x) => x.id === a.t) ? a.t : "", r: sl?.rooms.some((x) => x.id === a.r) ? a.r : "" }); } setBxScope("weekly"); setBxClass(""); setError("");
    if (onPick) return;
    void supabase.rpc("batch_resources_classes", { p_batch: batchId }).then(({ data }) => {
      const [wd, p] = k.split(":").map(Number), today = institutionToday();
      const all = ((data as { classes?: (BxClass & { soft: boolean })[] } | null)?.classes ?? []);
      setBxClasses(all.filter((c) => !c.soft && c.session_date >= today && ((new Date(`${c.session_date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1 === wd && partOf(c.start_time) === p)
        .sort((a, b) => a.session_date.localeCompare(b.session_date)));
    });
  };
  const [assign, setAssign] = useState<Record<string, { t: string; r: string }>>({});
  // CALENDAR-CLICK-LIKE-COHORTS: open the clicked class's box once the boxes are checked, then pick the class when its list arrives.
  // rule-policy: technical calendar-click-like-cohorts 2026-12-10 owner (CALENDAR-CLICK-LIKE-COHORTS): which drawer opens first; no configurable value.
  const focusDone = useRef("");
  const [focusPending, setFocusPending] = useState("");
  useEffect(() => {
    setDayBusy(null);
    const c = bxScope === "one" ? bxClasses.find((x) => x.id === bxClass) : undefined;
    if (!c) return;
    let gone = false;
    const wd = ((new Date(`${c.session_date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    void supabase.rpc("batch_slot_check", { p_batch: batchId, p_from: c.session_date, p_slots: [{ weekday: wd, start: c.start_time.slice(0, 5), end: c.end_time.slice(0, 5) }] })
      .then(({ data }) => {
        const sl = (data as { slots?: Slot[] } | null)?.slots?.[0];
        if (gone || !sl) return;
        const tag = `${c.session_date.slice(8, 10)} ${MON[Number(c.session_date.slice(5, 7)) - 1]}`; // as the database's to_char(d, 'DD Mon')
        const that = (list: Res[]) => Object.fromEntries(list.map((x) => [x.id, x.why && x.why.startsWith(`${tag}:`) ? x.why.slice(tag.length + 2) : null]));
        setDayBusy({ date: c.session_date, t: that(sl.trainers), r: that(sl.rooms) });
      });
    return () => { gone = true; };
  }, [batchId, bxScope, bxClass, bxClasses]);
  // a trainer's or room's hours changed (e.g. in the Course rooms drawer): read their bookings again
  const live = useDataVersion();
  useEffect(() => { if (live) setLocal(null); }, [live]);

  // the saved week: its boxes picked, its part start times and class length used
  useEffect(() => {
    void Promise.all([supabase.rpc("batch_week_get", { p_batch: batchId }),
      supabase.from("intake_batches").select("room_id, default_trainer_id").eq("id", batchId).maybeSingle(),
      assignMode ? Promise.resolve({ data: null }) : supabase.rpc("batch_resources_classes", { p_batch: batchId })]).then(([{ data, error: e }, { data: bd }, { data: rc }]) => {
      if (e) { setError(e.message); return; }
      // a class without its own trainer / room uses the batch's
      const def = (bd ?? {}) as { room_id?: string | null; default_trainer_id?: string | null };
      // ACTUAL-CLASS-STAFF (owner 2026-12-10: the grid said "No trainer" while the classes had one): a time box without its own trainer /
      // room in the week shows the one most of its booked classes from today actually have
      const today = new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });
      const real: Record<string, { t: Map<string, number>; r: Map<string, number> }> = {};
      for (const c of ((rc as { classes?: { session_date: string; start_time: string; trainer_id: string | null; room_id: string | null; soft: boolean }[] } | null)?.classes ?? [])) {
        if (c.soft || c.session_date < today) continue;
        const k = key(((new Date(`${c.session_date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1, partOf(c.start_time));
        const m = (real[k] ??= { t: new Map(), r: new Map() });
        if (c.trainer_id) m.t.set(c.trainer_id, (m.t.get(c.trainer_id) ?? 0) + 1);
        if (c.room_id) m.r.set(c.room_id, (m.r.get(c.room_id) ?? 0) + 1);
      }
      const top = (m?: Map<string, number>) => (m && m.size ? [...m.entries()].sort((a, b) => b[1] - a[1])[0][0] : null);
      const w = data as { calendar: "coe" | "voe" | null; sessions: Session[] };
      setWeek(w);
      const st: string[] = PARTS.map((p) => p.start);
      for (const s of w.sessions) st[partOf(s.startTime)] = s.startTime.slice(0, 5);
      setStarts(st);
      const lens = w.sessions.map((s) => (toMin(s.endTime) - toMin(s.startTime)) / 60);
      if (lens.length) setLen(lens.sort((a, b) => lens.filter((x) => x === b).length - lens.filter((x) => x === a).length)[0]);
      const k = new Set(w.sessions.map((s) => key(s.weekday, partOf(s.startTime))));
      const as: Record<string, { t: string; r: string }> = {};
      // CLASS-STAFF-FIRST (owner 2026-12-10: "Aalap Nayak didn't get stored, after refresh it's gone"): "Every Mon 9am" saves the trainer / room
      // on the booked classes (batch_resources_set), not in the week pattern; so a box shows what most of its booked classes from today have,
      // and the week pattern's trainer / room only when no class is booked. A later "Save week" then writes the shown one into the pattern.
      // rule-policy: technical class-staff-first 2026-12-10 owner (CLASS-STAFF-FIRST): display order of saved values; no configurable value.
      for (const x of w.sessions) { const k = key(x.weekday, partOf(x.startTime));
        as[k] = { t: top(real[k]?.t) ?? x.trainerId ?? def.default_trainer_id ?? "", r: top(real[k]?.r) ?? x.roomId ?? def.room_id ?? "" }; }
      setPicked(k); setAssign(as); setSavedAs(as);
      setSavedKey(keyOf(k, st, as));
    });
  }, [batchId, assignMode]);

  const check = useCallback(async () => {
    setChecking(true); setError("");
    const ask = DAYS.flatMap((_, d) => PARTS.map((_p, p) => ({ weekday: d + 1, start: starts[p], end: addH(starts[p], len) })));
    const { data, error: e } = await supabase.rpc("batch_slot_check", { p_batch: batchId, p_from: from, p_slots: ask });
    setChecking(false);
    if (e?.code === "PGRST202" && courseId) {
      // SLOT-LOCAL-CHECK: read each trainer's and room's bookings once; the boxes are worked out below for any start / length
      if (!local) {
        setChecking(true);
        try { setLocal(await loadLocal(courseId, from)); } catch (x) { setError(x instanceof Error ? x.message : String(x)); }
        setChecking(false);
      }
      return;
    }
    if (e) { setError((e.code === "PGRST202" ? "This check needs a database update that is not applied yet. It works once the update is released." : e.message)); return; }
    setSlots((data as { slots: Slot[] }).slots);
  }, [batchId, courseId, from, starts, len, local]);
  useEffect(() => {
    if (!local) return;
    setSlots(DAYS.flatMap((_d, d) => PARTS.map((_p, p) => {
      const st = starts[p], en = addH(starts[p], len);
      const res = (list: Local["trainers"], kind: "trainer" | "room") => list.map((r) => { const why = busyWhy(r.av, d + 1, st, en, batchId, kind); return { id: r.id, name: r.name, free: why === null, why }; });
      return { weekday: d + 1, start: st, end: en, trainers: res(local.trainers, "trainer"), rooms: res(local.rooms, "room") };
    })));
  }, [local, starts, len, batchId]);
  useEffect(() => { if (week && !local) void check(); }, [week, check, local, again]);

  useEffect(() => {
    if (!focusClass || onPick || !slots || focusDone.current === focusClass.id) return;
    focusDone.current = focusClass.id;
    const wd = ((new Date(`${focusClass.date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    openBox(key(wd, partOf(focusClass.start.slice(0, 5))));
    setFocusPending(focusClass.id);
  }, [focusClass, onPick, slots]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!focusPending || !boxOf) return;
    const c = bxClasses.find((x) => x.id === focusPending);
    if (!c) return;
    setFocusPending("");
    const [wd, p] = boxOf.split(":").map(Number), sl = at(wd, p);
    setBxScope("one"); setBxClass(c.id);
    setBx({ t: c.trainer_id && sl?.trainers.some((x) => x.id === c.trainer_id) ? c.trainer_id : "", r: c.room_id && sl?.rooms.some((x) => x.id === c.room_id) ? c.room_id : "" });
  }, [focusPending, bxClasses, boxOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = (wd: number, p: number) => {
    const s = slots?.find((x) => x.weekday === wd && partOf(x.start) === p);
    return s && { ...s, trainers: s.trainers.filter((t) => !useT || useT.has(t.id)), rooms: s.rooms.filter((r) => !useR || useR.has(r.id)) };
  };
  const ok = (s: Slot | undefined) => !!s && s.rooms.some((r) => r.free) && s.trainers.some((t) => t.free);
  const target = week?.calendar ? LOAD_HOURS[week.calendar] : null;
  const hours = picked.size * len;
  const boxes = useMemo(() => [...picked].map((k) => { const [wd, p] = k.split(":").map(Number); return { k, wd, p, s: at(wd, p) }; })
    .sort((a, b) => a.wd - b.wd || a.p - b.p),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [picked, slots, useT, useR]);
  const freeIn = (s: Slot | undefined, kind: "t" | "r", id: string) => !!s && !!id && (kind === "t" ? s.trainers : s.rooms).some((x) => x.id === id && x.free);
  // every picked box keeps a free trainer and room: the one picked for all if free there, else the one used most, else the first free
  // SUGGEST-FREE-STAFF (owner 2026-12-11: "show picked by AI which is available, the user can select others too, don't show red"; replaces
  // TRAINER-MISSING-RED): on every batch a picked box with no trainer / room, or a busy one, gets a free one suggested (marked Suggested until saved).
  // rule-policy: technical suggest-free-staff 2026-12-11 owner (SUGGEST-FREE-STAFF): suggestion only, saved by the admin; the database checks it. No configurable value.
  useEffect(() => {
    if (!slots) return;
    setAssign((cur) => {
      const next: Record<string, { t: string; r: string }> = {};
      const most = (kind: "t" | "r") => { const n = new Map<string, number>(); for (const v of Object.values(cur)) if (v[kind]) n.set(v[kind], (n.get(v[kind]) ?? 0) + 1); return [...n.entries()].sort((x, y) => y[1] - x[1]).map((x) => x[0]); };
      const pickFor = (s: Slot | undefined, kind: "t" | "r", now: string, all: string) => {
        if (!s || freeIn(s, kind, now)) return now;
        const list = (kind === "t" ? s.trainers : s.rooms).filter((x) => x.free).map((x) => x.id);
        return [all, ...most(kind)].find((id) => id && list.includes(id)) ?? list[0] ?? "";
      };
      for (const b of boxes) { const c = cur[b.k] ?? { t: "", r: "" }; next[b.k] = { t: pickFor(b.s, "t", c.t, ""), r: pickFor(b.s, "r", c.r, "") }; }
      return JSON.stringify(next) === JSON.stringify(cur) ? cur : next;
    });
  }, [boxes, slots]);
  // what the database has: a box whose trainer / room differs from it is a suggestion not saved yet
  const [savedAs, setSavedAs] = useState<Record<string, { t: string; r: string }>>({});
  const suggested = (k: string, kind: "t" | "r") => !assignMode && !!assign[k]?.[kind] && assign[k]?.[kind] !== savedAs[k]?.[kind];
  const boxOk = (k: string, s: Slot | undefined) => freeIn(s, "t", assign[k]?.t ?? "") && freeIn(s, "r", assign[k]?.r ?? "");
  // STAFF-DROPDOWNS: every trainer and room of the course, with the picked boxes it is free in (or why not)
  const status = useMemo(() => {
    const raw = (kind: "t" | "r", b: { wd: number; p: number }) => slots?.find((x) => x.weekday === b.wd && partOf(x.start) === b.p);
    const of = (kind: "t" | "r") => (slots?.[0] ? (kind === "t" ? slots[0].trainers : slots[0].rooms) : []).map((r) => {
      const busy = boxes.filter((b) => !freeIn(raw(kind, b), kind, r.id));
      const first = busy[0], fs = first ? raw(kind, first) : undefined, why = first ? (kind === "t" ? fs?.trainers : fs?.rooms)?.find((x) => x.id === r.id)?.why ?? "not checked" : null;
      return { id: r.id, name: r.name, freeCount: boxes.length - busy.length, total: boxes.length, why: first ? `${DAYS[first.wd - 1]} ${clock(starts[first.p])}: ${why}` : null };
    });
    return { trainers: of("t"), rooms: of("r") };
  }, [boxes, slots, starts]);
  const tick = (kind: "t" | "r", id: string, all: string[]) => (kind === "t" ? setUseT : setUseR)((cur) => {
    const n = new Set(cur ?? all);
    if (n.has(id)) { if (n.size > 1) n.delete(id); } else n.add(id);
    return n;
  });
  const setOne = (k: string, kind: "t" | "r", id: string) => setAssign((cur) => ({ ...cur, [k]: { ...(cur[k] ?? { t: "", r: "" }), [kind]: id } }));
  // who teaches / which room, and on which boxes (the batch can have more than one)
  const usage = (kind: "t" | "r") => {
    const list = kind === "t" ? status.trainers : status.rooms, m = new Map<string, string[]>();
    for (const b of boxes) { const id = assign[b.k]?.[kind]; if (id) m.set(id, [...(m.get(id) ?? []), `${DAYS[b.wd - 1]} ${clock(starts[b.p])}`]); }
    return [...m.entries()].sort((x, y) => y[1].length - x[1].length).map(([id, at]) => ({ id, name: list.find((x) => x.id === id)?.name ?? "", at }));
  };
  // WEEK-CAP (owner 2026-12-10: "CoE can't go over 20 h and VoE over 40 h; it allows more now"): a box that would take the week over its
  // hours can't be picked (greyed); the database refuses such a week too (COE-WEEK-CAP).
  const full = (n: number) => target != null && (n + 1) * len > target;
  const toggle = (wd: number, p: number) => {
    const k = key(wd, p);
    if (!picked.has(k) && full(picked.size)) { setError(`A ${week?.calendar === "voe" ? "VoE" : "CoE"} week is ${target} h at most: drop a box first.`); return; }
    setError("");
    setPicked((cur) => { const n = new Set(cur); if (n.has(k)) n.delete(k); else if (ok(at(wd, p))) n.add(k); return n; });
  };
  const overlap = PARTS.some((_p, i) => i < 2 && toMin(addH(starts[i], len)) > toMin(starts[i + 1]));
  const allOk = boxes.length > 0 && boxes.every((b) => boxOk(b.k, b.s));

  const next = async () => {
    if (!onPick) return;
    if (keyOf(picked, starts, assign) !== savedKey && !(await save())) return;
    // the batch's main trainer and room: the ones on most of its classes (the others stay on their own classes)
    const t = usage("t")[0], r = usage("r")[0];
    onPick({ trainer: t?.id ?? "", room: r?.id ?? "", trainerName: t?.name ?? "", roomName: r?.name ?? "" });
  };
  // COMPLIANCE-RULES (owner 2026-12-23): a trainer newly given this batch needs current training and industry activity and a qualification on file.
  const newTrainers = [...new Set(Object.values(assign).map((x) => x.t).filter((t) => t && !Object.values(savedAs).some((x) => x.t === t)))];
  const [trainersOk, setTrainersOk] = useState(true);
  const save = async (as: Record<string, { t: string; r: string }> = assign): Promise<boolean> => {
    // OFF-COURSE-NOT-SENT (owner 2026-12-10: "Gourav already left, why is there a connection"): a trainer / room no longer on the course is
    // never sent back; that class is left empty (filled from the course when the database update is released)
    const onCourse = (b: { s?: Slot }, kind: "t" | "r", id: string | undefined) => (id && b.s && (kind === "t" ? b.s.trainers : b.s.rooms).some((x) => x.id === id) ? id : null);
    const sessions = boxes.map((b) => ({ weekday: b.wd, startTime: starts[b.p], endTime: addH(starts[b.p], len), type: "theory", roomId: onCourse(b, "r", as[b.k]?.r), trainerId: onCourse(b, "t", as[b.k]?.t) }))
      .sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
    setSaving(true); setError(""); setNotice("");
    const { error: e } = await supabase.rpc("batch_week_save", { p_batch: batchId, p_week: sessions });
    setSaving(false);
    if (e) { setError(e.message); return false; }
    setSavedKey(keyOf(picked, starts, as)); setSavedAs(as);
    setNotice(`Week saved: ${sessions.length} class${sessions.length === 1 ? "" : "es"} a week, ${hours} h.`);
    onSaved?.();
    return true;
  };

  if (!week) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="table" rows={3} columns={7} label="Loading the week" />;
  const sel = "rounded-md border border-background-300 bg-white px-1.5 py-1 text-xs";
  return <div className="space-y-3" data-testid="slot-planner">
    {/* STAFF-LISTS-ASSIGN-ONLY (owner 2026-12-10: "remove Course trainers / rooms here; we change them with Change trainer / room"): on a batch the lists are hidden. */}
    {onPick ? <div className="grid gap-3 sm:grid-cols-2" data-testid="slot-staff">
      {/* STAFF-CARDS (owner 2026-12-10: "make the UI a little better for Course trainers"): a card each, ticks as toggle chips, then who is on which days. */}
      {([[status.trainers, useT, "t", "trainer", "ri-user-star-line"], [status.rooms, useR, "r", "room", "ri-door-open-line"]] as const).map(([list, on, kind, word, icon]) => {
        const used = usage(kind), ids = list.map((x) => x.id), ticked = (id: string) => !on || on.has(id), count = list.filter((x) => ticked(x.id)).length;
        return <section key={kind} className="rounded-lg border border-background-200 bg-white p-3 text-xs">
          <header className="mb-2 flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-100 text-primary-700"><i className={icon} aria-hidden="true" /></span>
            <span className="text-sm font-semibold text-foreground-900">Course {word}s</span>
            <span className="ml-auto rounded-full bg-background-100 px-2 py-0.5 font-semibold text-foreground-700">{count} of {list.length} used</span>
          </header>
          <div className="flex flex-wrap gap-1.5" data-testid={`slot-use-${word}`}>
            {list.map((x) => { const t = ticked(x.id), last = t && count === 1;
              return <button key={x.id} type="button" role="checkbox" aria-checked={t} disabled={last} onClick={() => tick(kind, x.id, ids)} title={last ? `Keep at least one ${word}` : t ? `Stop using ${x.name}` : `Use ${x.name}`}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left transition ${t ? "border-primary-400 bg-primary-50 text-foreground-950" : "border-dashed border-background-300 bg-white text-foreground-500 hover:border-background-400"} ${last ? "cursor-not-allowed" : ""}`}>
                <i className={t ? "ri-checkbox-circle-fill text-primary-600" : "ri-checkbox-blank-circle-line"} aria-hidden="true" />
                <span><b className="block leading-tight">{x.name}</b>{x.total ? <span className={`block text-[10px] ${x.freeCount === x.total ? "text-emerald-700" : x.freeCount ? "text-amber-700" : "text-red-700"}`}>
                  {x.freeCount === x.total ? `Free in all ${x.total}` : x.freeCount ? `Free in ${x.freeCount} of ${x.total}` : "Busy"}</span> : null}</span></button>; })}
            {!list.length ? <span className="text-red-800">No {word} on this course yet.</span> : null}
          </div>
          {used.length ? <div className="mt-2.5 border-t border-background-100 pt-2" data-testid={`slot-used-${word}`}>
            <p className="mb-1 font-semibold text-foreground-700">On this batch</p>
            <ul className="space-y-1">{used.map((u, i) => <li key={u.id} className="flex flex-wrap items-center gap-1">
              <b className="mr-1 text-foreground-900">{u.name}</b>{i === 0 && used.length > 1 ? <span className="mr-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-900">Main</span> : null}
              {u.at.map((d) => <span key={d} className="rounded bg-background-100 px-1.5 py-0.5 text-[10px] font-semibold text-foreground-700">{d}</span>)}</li>)}</ul>
          </div> : null}
        </section>; })}
    </div> : null}
    {!onPick && courseId ? <div className="flex flex-wrap items-center gap-2" data-testid="slot-course-staff">
      {/* // rule-policy: technical course-staff-here 2026-12-10 owner (COURSE-STAFF-HERE): opens the course trainer / room drawers; no configurable value. */}
      <button type="button" onClick={() => setCourseDrawer("trainers")} className="inline-flex items-center gap-1.5 rounded-lg border border-background-300 bg-white px-3 py-1.5 text-xs font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800">
        <i className="ri-user-add-line" aria-hidden="true" />Course trainers</button>
      {/* // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): Theory and Practical rooms open as separate screens; no configurable value. */}
      <button type="button" onClick={() => setCourseDrawer("theory")} className="inline-flex items-center gap-1.5 rounded-lg border border-background-300 bg-white px-3 py-1.5 text-xs font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800">
        <i className="ri-door-open-line" aria-hidden="true" />Theory rooms</button>
      <button type="button" onClick={() => setCourseDrawer("practical")} className="inline-flex items-center gap-1.5 rounded-lg border border-background-300 bg-white px-3 py-1.5 text-xs font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800">
        <i className="ri-tools-line" aria-hidden="true" />Practical rooms</button>
      <span className="text-xs text-foreground-500">Add a trainer or room to the course; the boxes check again.</span>
    </div> : null}
    {courseDrawer === "trainers" && courseId ? <CourseTrainersDrawer courseId={courseId} onClose={() => { setCourseDrawer(""); setLocal(null); setAgain((n) => n + 1); }} /> : null}
    {(courseDrawer === "theory" || courseDrawer === "practical") && courseId ? <CourseRoomsDrawer courseId={courseId} only={courseDrawer} onClose={() => { setCourseDrawer(""); setLocal(null); setAgain((n) => n + 1); }} /> : null}
    <p className="text-xs text-foreground-600">Click the boxes the batch should use: <span className="font-semibold text-emerald-800">green</span> = a trainer and a room are free there for 12 weeks, grey = busy (with why).
      Each picked box gets a free trainer and room <span className="font-semibold text-violet-700">suggested</span>; change any with <b>Change trainer / room</b>, then save.</p>
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <label className="inline-flex items-center gap-1.5 font-semibold text-foreground-700">Class length
        <SearchableSelect value={len} onChange={(e) => setLen(Number(e.target.value))} className={sel}>{[2, 3, 4, 5, 6].map((h) => <option key={h} value={h}>{h} h</option>)}</SearchableSelect></label>
      {checking ? <span className="text-foreground-500">Checking who is free…</span> : null}
      <span className={`ml-auto rounded-full px-2.5 py-0.5 font-bold ${target != null && hours === target ? "bg-emerald-100 text-emerald-800" : target != null && hours > target ? "bg-red-100 text-red-800" : "bg-background-100 text-foreground-800"}`} data-testid="slot-hours">
        {hours} h a week{target != null ? ` of ${target} h` : ""}</span>
    </div>
    {overlap ? <p className="text-xs font-semibold text-amber-800">Two parts of the day overlap with this class length: move a start time.</p> : null}
    <div className="overflow-x-auto"><table className="w-full min-w-[1000px] table-fixed border-separate border-spacing-1 text-xs">
      <thead><tr><th className="w-28" />{DAYS.map((d) => <th key={d} className="py-1 text-center font-semibold uppercase tracking-wide text-foreground-500">{d}</th>)}</tr></thead>
      <tbody>{PARTS.map((part, p) => <tr key={part.key}>
        <th className="align-top text-left font-semibold text-foreground-800">{part.label}
          <SearchableSelect value={starts[p]} onChange={(e) => setStarts((s) => s.map((x, i) => (i === p ? e.target.value : x)))} className={`${sel} mt-1 block w-full`} aria-label={`${part.label} start`}>
            {TIMES.map((t) => <option key={t} value={t}>{clock(t)}–{clock(addH(t, len))}</option>)}</SearchableSelect></th>
        {DAYS.map((_d, d) => {
          const s = at(d + 1, p), on = picked.has(key(d + 1, p)), good = ok(s), capped = !on && full(picked.size);
          const freeT = s?.trainers.filter((t) => t.free) ?? [], freeR = s?.rooms.filter((r) => r.free) ?? [];
          const why = s ? [...(freeT.length ? [] : s.trainers.length ? s.trainers.map((t) => `${t.name}: ${t.why}`) : ["No trainer on this course"]),
            ...(freeR.length ? [] : s.rooms.length ? s.rooms.map((r) => `${r.name}: ${r.why}`) : ["No room on this course"])] : [];
          // BOX-DETAIL (owner 2026-12-10: "show each box filled with trainer and class[room] free or not and what has been selected in the batch,
          // so the user knows in one screen what the problem is"): each box lists every trainer and room of the course, free or why not, and
          // marks the times the batch uses now; the batch's own times show even before the check answers.
          const inBatch = !!week.sessions.some((x) => x.weekday === d + 1 && partOf(x.startTime) === p);
          // ON-THIS-CLASS (owner 2026-12-10: "it shows FREE with Hardik's name and his room, which makes no sense: Hardik and Room 8.1 have this
          // class"): the trainer / room the class has is tagged On this class (blue); the others Free (green) or Busy (red) for that time.
          const line = (r: Res, kind: "trainer" | "room") => { const mineHere = on && assign[key(d + 1, p)]?.[kind === "trainer" ? "t" : "r"] === r.id, sugg = mineHere && suggested(key(d + 1, p), kind === "trainer" ? "t" : "r");
            return <li key={`${kind}${r.id}`} className={`flex items-start gap-1 ${mineHere ? "-mx-0.5 rounded bg-sky-100 px-0.5 ring-1 ring-sky-300" : ""}`}>
            <i className={`${kind === "trainer" ? "ri-user-star-line" : "ri-door-open-line"} mt-px ${mineHere ? "text-sky-700" : "text-foreground-500"}`} aria-hidden="true" />
            <span className="min-w-0 flex-1"><span className={`float-right ml-1 rounded px-1 text-[9px] font-bold uppercase ${mineHere ? (sugg ? "bg-violet-600 text-white" : "bg-sky-700 text-white") : r.free ? "bg-emerald-600 text-white" : r.taken ? "bg-amber-200 text-amber-950" : "bg-background-300 text-foreground-700"}`} title={r.taken ? r.why ?? "" : undefined}>{mineHere ? (sugg ? "Suggested" : "On this class") : r.free ? "Free" : r.taken ? `Shared · ${r.taken}` : "Busy"}</span>
              <span className="font-semibold">{r.name}</span>
              {!mineHere && !r.free ? <span className="block text-[10px] leading-tight text-foreground-500">{(r.why ?? "").replace(/^\d\d \w{3}: /, "")}</span> : null}</span></li>; };
          const k = key(d + 1, p), mine = on ? assign[k] : undefined, okHere = on ? boxOk(k, s) : good;
          return <td key={d} className="align-top"><div className="space-y-1">
            <button type="button" onClick={() => toggle(d + 1, p)} disabled={!s || (!good && !on) || capped} aria-pressed={on} data-testid="slot-box"
              title={good ? `Free: ${freeT.map((t) => t.name).join(", ")} · ${freeR.map((r) => r.name).join(", ")}` : why.join("\n")}
              className={`flex min-h-28 w-full flex-col gap-1 rounded-lg border p-1.5 text-left text-[11px] transition ${!s ? (on ? "border-primary-400 bg-primary-50" : "border-background-200 bg-background-50")
                : on ? (okHere ? "border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500" : "border-amber-400 bg-amber-50 ring-2 ring-amber-300")
                : capped ? "cursor-not-allowed border-background-200 bg-background-50 opacity-50" : good ? "border-emerald-300 bg-white hover:border-emerald-500" : "cursor-not-allowed border-background-200 bg-background-50 text-foreground-500"}`}>
              <span className="flex items-center justify-between gap-1">
                <b className="text-foreground-900">{clock(starts[p])}–{clock(addH(starts[p], len))}</b>
                {on ? <span className={`rounded px-1 text-[10px] font-bold text-white ${okHere || !s ? "bg-emerald-600" : "bg-amber-600"}`}>{suggested(k, "t") || suggested(k, "r") ? "Suggested" : "Picked"}</span>
                  : capped ? <span className="rounded bg-background-200 px-1 text-[10px] font-bold text-foreground-600">Week full</span>
                  : s ? <span className={`rounded px-1 text-[10px] font-bold ${good ? "bg-emerald-100 text-emerald-800" : "bg-background-200 text-foreground-600"}`}>{good ? "Free" : "Not free"}</span> : null}
              </span>
              {inBatch ? <span className="text-[10px] font-semibold text-primary-700"><i className="ri-calendar-check-line mr-0.5" aria-hidden="true" />In this batch now</span> : null}
              {/* TRAINER-MISSING-RED (owner 2026-12-10: "trainer missing: properly show the calendar view with the error"): a class of the batch with no trainer / room says so. */}
              {/* STAFF-OFF-COURSE-RED (owner 2026-12-10: "his subject changed: it should show red"): a class whose trainer / room is no longer one of the course's says so. */}
              {on && !onPick && s && !okHere ? (() => { const a = assign[key(d + 1, p)] ?? { t: "", r: "" };
                const tOff = !!a.t && !s.trainers.some((x) => x.id === a.t), rOff = !!a.r && !s.rooms.some((x) => x.id === a.r);
                const tBad = !a.t ? "No trainer" : tOff ? "Trainer not on this course" : !freeIn(s, "t", a.t) ? "Trainer busy" : "";
                const rBad = !a.r ? "No room" : rOff ? "Room not on this course" : !freeIn(s, "r", a.r) ? "Room busy" : "";
                return [tBad, rBad].filter(Boolean).map((t) => <span key={t} className="rounded bg-amber-100 px-1 py-0.5 text-[10px] font-bold text-amber-900" data-testid="slot-box-missing">
                  <i className="ri-error-warning-line mr-0.5" aria-hidden="true" />{t}</span>); })() : null}
              {!s ? <span className="text-[10px] text-foreground-400">{checking ? "Checking…" : "Not checked yet"}</span>
                : <ul className="space-y-0.5 text-foreground-800">{s.trainers.length ? s.trainers.map((t) => line(t, "trainer")) : <li className="text-foreground-500">No trainer on this course</li>}
                  {s.rooms.length ? s.rooms.map((r) => line(r, "room")) : <li className="text-foreground-500">No room on this course</li>}</ul>}
              {on && s && !good ? <span className="mt-auto font-semibold text-amber-800">Click to drop</span> : null}
            </button>
            {on && s ? <button type="button" onClick={() => openBox(k)} data-testid="slot-box-change"
              className={`flex w-full items-center justify-center gap-1 rounded-md border px-1 py-0.5 text-[11px] font-semibold ${okHere ? "border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
              <i className="ri-edit-line" aria-hidden="true" />{okHere ? "Change trainer / room" : "Pick a free trainer / room"}</button> : null}
          </div></td>;
        })}
      </tr>)}</tbody>
    </table></div>
    {error ? <p role="alert" className="text-xs font-semibold text-red-700">{error}</p> : null}
    {notice ? <p role="status" className="text-xs font-semibold text-emerald-800">{notice}</p> : null}
    <TrainerRules batchId={batchId} trainerIds={newTrainers} onOk={setTrainersOk} />
    {onPick ? <div className="flex flex-wrap items-center gap-2">
      <Button icon="ri-arrow-right-line" disabled={saving || !allOk || !trainersOk || overlap || (target != null && hours !== target)} onClick={() => void next()} data-testid="slot-next">
        {saving ? "Saving the week…" : keyOf(picked, starts, assign) !== savedKey ? "Save these times and pick the students" : "Next: pick the students"}</Button>
      {target != null && hours !== target ? <span className="text-xs text-foreground-600">Pick boxes adding up to {target} h ({week.calendar === "coe" ? "CoE" : "VoE"} week).</span>
        : !allOk && picked.size ? <span className="text-xs text-amber-800">Give every picked box a free trainer and room.</span> : null}
    </div> : <div className="flex flex-wrap items-center gap-2">
      {/* // rule-policy: technical one-click-confirm 2026-12-11 owner (ONE-CLICK-CONFIRM): the button says when the shown week is the saved one; display only. */}
      <Button icon={keyOf(picked, starts, assign) === savedKey && !saving ? "ri-check-line" : "ri-save-line"} disabled={saving || !allOk || !trainersOk || overlap || (target != null && hours !== target) || keyOf(picked, starts, assign) === savedKey}
        onClick={() => void save()} data-testid="slot-save">{saving ? "Saving…" : keyOf(picked, starts, assign) === savedKey ? "Times saved" : "Use these times"}</Button>
      {target != null && hours !== target ? <span className="text-xs text-foreground-600">Pick boxes adding up to {target} h ({week.calendar === "coe" ? "CoE" : "VoE"} week).</span> : null}
    </div>}
    {boxOf ? (() => {
      const [wd, p] = boxOf.split(":").map(Number), s = at(wd, p), cur = onPick ? assign[boxOf] ?? { t: "", r: "" } : bx;
      const pickIt = (kind: "t" | "r", id: string) => (onPick ? setOne(boxOf, kind, id) : setBx((v) => ({ ...v, [kind]: id })));
      // KEEP-NOTHING-OFF-COURSE (owner 2026-12-10: "Hardik no longer teaches this course, he is still active"): the class always gets the
      // trainer and room picked here (both on the course and free); one no longer on the course is never kept, so a change is due then too.
      const one = !onPick && bxScope === "one", cls = one ? bxClasses.find((c) => c.id === bxClass) : undefined;
      const day = cls && dayBusy?.date === cls.session_date ? dayBusy : null;
      // SUGGEST-FREE-STAFF: a suggested trainer / room is a change against what is saved
      const was = cls ? { t: cls.trainer_id ?? "", r: cls.room_id ?? "" } : (onPick ? assign[boxOf] : savedAs[boxOf]) ?? { t: "", r: "" };
      const wasOff = !!s && ((!!was.t && !s.trainers.some((x) => x.id === was.t)) || (!!was.r && !s.rooms.some((x) => x.id === was.r)));
      const changed = !onPick && (bx.t !== was.t || bx.r !== was.r || wasOff);
      // one class: free on that date only (ONE-CLASS-DAY); every week: free for the 12 weeks
      const freeX = (kind: "t" | "r", x: Res): boolean | null => (one ? (day ? day[kind][x.id] == null : null) : x.free);
      const whyX = (kind: "t" | "r", x: Res) => (one ? day?.[kind][x.id] ?? null : x.why);
      const free = (kind: "t" | "r", id: string) => { const x = s?.[kind === "t" ? "trainers" : "rooms"].find((y) => y.id === id); return !!x && freeX(kind, x) === true; };
      const nameOf = (kind: "t" | "r", id: string) => !id ? "None" : s?.[kind === "t" ? "trainers" : "rooms"].find((y) => y.id === id)?.name ?? (kind === "t" ? "A trainer no longer on this course" : "A room no longer on this course");
      const onCourse = (kind: "t" | "r", id: string | null) => !!id && !!s?.[kind === "t" ? "trainers" : "rooms"].some((y) => y.id === id);
      const pickClass = (c: BxClass) => { setBxClass(c.id); setBx({ t: onCourse("t", c.trainer_id) ? c.trainer_id! : "", r: onCourse("r", c.room_id) ? c.room_id! : "" }); };
      const pickScope = (v: "weekly" | "one") => { setBxScope(v); setBxClass(""); const a = assign[boxOf] ?? { t: "", r: "" };
        setBx({ t: onCourse("t", a.t) ? a.t : "", r: onCourse("r", a.r) ? a.r : "" }); };
      // NO-CLASSES-WEEK (owner 2026-12-11: "Save for 0 classes"): a batch with no class booked at this time yet (a new batch waiting for its
      // first student keeps its classes on hold) gets the trainer and room in its week (batch_week_save), so its classes get them when they come.
      // rule-policy: technical no-classes-week 2026-12-11 owner (NO-CLASSES-WEEK): the existing batch_week_save; no configurable value.
      const toWeek = !one && !bxClasses.length;
      const apply = async () => {
        if (toWeek) { const as = { ...assign, [boxOf]: bx }; if (await save(as)) { setAssign(as); setBoxOf(null); } return; }
        setBxBusy(true); setError("");
        // ONLY-THIS-DAY (owner 2026-12-10: "only Monday needs to change, not daily"): "every Mon 9am" changes each upcoming Monday 9am class
        // one by one (batch_resources_set, scope class); the other days and the batch's own trainer / room are not touched.
        const ids = bxScope === "one" ? [bxClass] : bxClasses.map((c) => c.id);
        let changed = 0;
        for (const id of ids) {
          const { data, error: e } = await supabase.rpc("batch_resources_set", { p_batch: batchId, p_room: bx.r, p_trainer: bx.t,
            p_scope: "class", p_from: null, p_session: id, p_swap: false, p_reason: null, p_override: false, p_notify: false });
          if (e) { setBxBusy(false); setError(`${changed ? `${changed} class${changed === 1 ? "" : "es"} changed, then: ` : ""}${e.message}`); onSaved?.(); return; }
          changed += (data as { classes: number }).classes ?? 0;
        }
        setBxBusy(false);
        if (bxScope === "weekly") { setAssign((cur) => ({ ...cur, [boxOf]: bx })); setSavedAs((cur) => ({ ...cur, [boxOf]: bx })); } // one class leaves the weekly box as it is
        const c = bxClasses.find((x) => x.id === bxClass);
        setNotice(bxScope === "one" ? `${changed ? "Changed" : "No change to"} the class on ${c ? new Date(`${c.session_date}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "that day"}; the other weeks stay as they are.`
          : `Changed ${changed} ${DAYS[wd - 1]} ${clock(starts[p])} class${changed === 1 ? "" : "es"}; the other days stay as they are.`);
        setBoxOf(null); onSaved?.();
      };
      const group = (kind: "t" | "r", title: string, list: Res[]) => <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-semibold text-foreground-900">{title}</legend>
        {list.map((x) => { const f = freeX(kind, x), why = whyX(kind, x);
          // rule-policy: technical one-class-view 2026-12-10 owner (ONE-CLASS-DAY): display of the drawer; no configurable value.
          return <label key={x.id} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${f === false ? "cursor-not-allowed border-background-200 bg-background-50 text-foreground-500"
            : f === null ? "cursor-wait border-background-200 text-foreground-500" : cur[kind] === x.id ? "border-emerald-500 bg-emerald-50" : "cursor-pointer border-background-200 hover:bg-background-50"}`} data-testid={`slot-drawer-${kind === "t" ? "trainer" : "room"}`}>
            <input type="radio" name={`${boxOf}-${kind}`} className="mt-0.5" checked={cur[kind] === x.id} disabled={f !== true} onChange={() => pickIt(kind, x.id)} />
            <span className="min-w-0 flex-1"><b className="text-foreground-900">{x.name}</b> <span className={f ? "text-emerald-800" : "text-foreground-500"}>{f === null ? "· checking that date…" : f ? "· free" : `· busy: ${(why ?? "").replace(/^\d\d \w{3}: /, "")}`}</span></span>
            {!onPick && was[kind] === x.id ? <span className="shrink-0 rounded bg-sky-100 px-1.5 text-[10px] font-bold uppercase text-sky-800">{one ? "On this class now" : "On these classes now"}</span> : null}</label>; })}
        {!list.length ? <p className="text-sm text-red-800">None on this course yet.</p> : null}
      </fieldset>;
      const dayName = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][wd - 1];
      // rule-policy: technical one-class-view 2026-12-10 owner (ONE-CLASS-DAY): display of the drawer; no configurable value.
      const scopeCard = (v: "weekly" | "one", icon: string, head: string, sub: string) => <button type="button" onClick={() => pickScope(v)} aria-pressed={bxScope === v}
        data-testid={`slot-drawer-scope-${v}`} className={`flex items-start gap-2 rounded-lg border p-3 text-left text-sm transition ${bxScope === v ? "border-primary-500 bg-primary-50 ring-2 ring-primary-400" : "border-background-200 bg-white hover:bg-background-50"}`}>
        <i className={`${icon} mt-0.5 text-lg ${bxScope === v ? "text-primary-700" : "text-foreground-500"}`} aria-hidden="true" />
        <span><b className="text-foreground-900">{head}</b><span className="block text-xs text-foreground-600">{sub}</span></span></button>;
      const staffLine = (kind: "t" | "r", id: string | null) => <span className={`flex items-center gap-1 truncate ${!id || !onCourse(kind, id) ? "font-semibold text-red-700" : "text-foreground-700"}`}>
        <i className={kind === "t" ? "ri-user-star-line" : "ri-door-open-line"} aria-hidden="true" />{!id ? (kind === "t" ? "No trainer" : "No room") : onCourse(kind, id) ? nameOf(kind, id) : (kind === "t" ? "Trainer not on course" : "Room not on course")}</span>;
      const months = [...new Set(bxClasses.map((c) => c.session_date.slice(0, 7)))];
      const showStaff = !one || !!cls;
      return <Drawer title={`${dayName} ${PARTS[p].label.toLowerCase()} · ${clock(starts[p])}–${clock(addH(starts[p], len))}`} onClose={() => setBoxOf(null)} testId="slot-box-drawer">
        {/* // rule-policy: technical box-drawer 2026-12-10 owner (BOX-DRAWER): display and the per-class trainer / room saved by batch_week_save; no configurable value. */}
        {!onPick ? <div className="mb-4">
          <p className="mb-2 text-sm font-semibold text-foreground-900">What do you want to change?</p>
          <div className="grid gap-2 sm:grid-cols-2" data-testid="slot-drawer-scope">
            {/* // rule-policy: technical one-class-view 2026-12-10 owner (ONE-CLASS-DAY): wording of the drawer; no configurable value. */}
            {scopeCard("weekly", "ri-repeat-line", `Every ${DAYS[wd - 1]} ${clock(starts[p])} class`, bxClasses.length ? `${bxClasses.length} upcoming class${bxClasses.length === 1 ? "" : "es"} from now on; other days stay as they are.` : "No class booked yet: saved in the batch's week, its classes get it when they come.")}
            {scopeCard("one", "ri-calendar-event-line", "One class only", "Pick the date; every other week stays as it is.")}
          </div>
        </div> : null}
        {/* // rule-policy: technical one-class-view 2026-12-10 owner (ONE-CLASS-DAY): class cards, staff of each class and the date check are display only; no configurable value. */}
        {one ? <section className="mb-4" data-testid="slot-drawer-classes">
          <p className="mb-2 text-sm font-semibold text-foreground-900">1. Which class?</p>
          {/* // rule-policy: technical one-class-view 2026-12-10 owner (ONE-CLASS-DAY): wording of the drawer; no configurable value. */}
          {!bxClasses.length ? <p className="rounded-lg border border-background-200 bg-background-50 p-3 text-sm text-foreground-600">No upcoming {dayName} class at this time.</p>
            : <div className="max-h-72 space-y-3 overflow-y-auto pr-1">{months.map((m) => <div key={m}>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-foreground-500">{MON[Number(m.slice(5, 7)) - 1]} {m.slice(0, 4)}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{bxClasses.filter((c) => c.session_date.startsWith(m)).map((c) => { const sel = c.id === bxClass, first = c.id === bxClasses[0].id;
                const bad = !onCourse("t", c.trainer_id) || !onCourse("r", c.room_id);
                return <button key={c.id} type="button" onClick={() => pickClass(c)} aria-pressed={sel} data-testid="slot-drawer-class"
                  className={`flex flex-col gap-0.5 rounded-lg border p-2 text-left text-xs ${sel ? "border-primary-500 bg-primary-50 ring-2 ring-primary-400" : bad ? "border-red-300 bg-red-50 hover:bg-red-100" : "border-background-200 bg-white hover:bg-background-50"}`}>
                  <span className="flex items-center justify-between gap-1"><b className="text-sm text-foreground-900">{dayLabel(c.session_date)}</b>
                    {first ? <span className="rounded bg-sky-100 px-1 text-[10px] font-bold uppercase text-sky-800">Next</span> : null}</span>
                  <span className="text-foreground-600">{clock(c.start_time)}–{clock(c.end_time)}</span>
                  {staffLine("t", c.trainer_id)}{staffLine("r", c.room_id)}</button>; })}</div>
            </div>)}</div>}
        </section> : null}
        {/* WEEKLY-TIME (owner, 2026-12-10: "allow me to change the day also if we want, and the same day too"): every class at this time can move
            to another weekday or start (or the same weekday, another start) from the next one on: Reschedule a class, From here on. */}
        {/* rule-policy: technical weekly-time 2026-12-10 owner (WEEKLY-TIME): opens Reschedule a class from the next class; the database checks the move. No configurable value. */}
        {one && cls ? <button type="button" onClick={() => setMoving({ id: cls.id, mode: "once" })} data-testid="slot-drawer-move"
          className="mb-4 inline-flex items-center gap-1.5 rounded-lg border border-primary-300 bg-primary-50 px-3 py-1.5 text-sm font-semibold text-primary-800 hover:bg-primary-100">
          <i className="ri-time-line" aria-hidden="true" />Change the time or day of {dayLabel(cls.session_date)}&rsquo;s class</button> : null}
        {!onPick && !one && bxClasses.length ? <button type="button" onClick={() => setMoving({ id: bxClasses[0].id, mode: "from_here" })} data-testid="slot-drawer-move-weekly"
          className="mb-4 inline-flex items-center gap-1.5 rounded-lg border border-primary-300 bg-primary-50 px-3 py-1.5 text-sm font-semibold text-primary-800 hover:bg-primary-100">
          <i className="ri-time-line" aria-hidden="true" />Change the day or time of every {DAYS[wd - 1]} {clock(starts[p])} class</button> : null}
        {moving ? <RescheduleClassDialog sessionId={moving.id} startMode={moving.mode} onClose={() => setMoving(null)}
          onDone={(msg) => { setMoving(null); setBoxOf(null); setNotice(msg); onSaved?.(); }} /> : null}
        {showStaff ? <>
          {/* // rule-policy: technical one-class-view 2026-12-10 owner (ONE-CLASS-DAY): wording of the drawer; no configurable value. */}
          <p className="mb-3 text-sm text-foreground-600">{one && cls ? <><b className="text-foreground-900">2. Trainer and room for {dayLabel(cls.session_date)}</b> · checked for that date only.</>
            : <>The trainer and room for this class, checked for the 12 weeks from the first start. Only free ones can be picked{onPick ? "; the change is saved with the week" : ""}.</>}</p>
          {s ? <div className="space-y-4">{group("t", "Trainer", s.trainers)}{group("r", "Room", s.rooms)}</div> : <p className="text-sm text-foreground-500">Checking…</p>}
        </> : null}
        {!onPick && showStaff && changed && bx.t && bx.r ? <div className="mt-4 rounded-lg border border-primary-200 bg-primary-50 p-3 text-sm" data-testid="slot-drawer-summary">
          {/* // rule-policy: technical one-class-view 2026-12-10 owner (ONE-CLASS-DAY): wording of the drawer; no configurable value. */}
          <p className="mb-1 font-semibold text-foreground-900">{toWeek ? `What changes in the week (${DAYS[wd - 1]} ${clock(starts[p])})` : one && cls ? `What changes on ${dayLabel(cls.session_date)}` : `What changes on ${bxClasses.length} ${DAYS[wd - 1]} class${bxClasses.length === 1 ? "" : "es"}`}</p>
          {(["t", "r"] as const).map((k) => <p key={k} className="flex flex-wrap items-center gap-1 text-foreground-800">
            <span className="w-14 text-xs font-semibold uppercase text-foreground-500">{k === "t" ? "Trainer" : "Room"}</span>
            {bx[k] === was[k] ? <span>{nameOf(k, bx[k])} <span className="text-foreground-500">(stays)</span></span>
              : <><span className="text-foreground-500 line-through">{nameOf(k, was[k])}</span><i className="ri-arrow-right-line text-primary-700" aria-hidden="true" /><b>{nameOf(k, bx[k])}</b></>}</p>)}
        </div> : null}
        {!onPick && error ? <p role="alert" className="mt-2 text-xs font-semibold text-red-700">{error}</p> : null}
        <div className="mt-4">{onPick ? <Button icon="ri-check-line" onClick={() => setBoxOf(null)} disabled={!boxOk(boxOf, s)}>Done</Button>
          : <Button icon="ri-save-line" data-testid="slot-drawer-save" onClick={() => void apply()}
              disabled={saving || bxBusy || !changed || !free("t", bx.t) || !free("r", bx.r) || (one && !cls)}>
              {saving || bxBusy ? "Saving…" : toWeek ? "Save to the week" : one ? (cls ? `Save for ${dayLabel(cls.session_date)}` : "Pick a class first") : `Save for ${bxClasses.length} class${bxClasses.length === 1 ? "" : "es"}`}</Button>}</div>
      </Drawer>;
    })() : null}
  </div>;
}

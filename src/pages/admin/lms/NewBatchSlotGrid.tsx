// STAFF-FIRST-GRID (owner 2026-12-13: "We had view which was showing morning evening.... Vs monday,tues.... And available room and trainers
// so before asking ask to add trainer and room first for theory and practical than show view"): the week of a batch made with its first
// student (Add to batch). Step 1: the course needs a trainer, a theory room and (when a unit has practical hours) a practical room; each
// missing one opens its drawer (Course trainers / Course rooms) and the list checks again when it closes. Step 2: the week as a grid of time
// boxes (Mon-Sun x Morning / Afternoon / Evening); each box shows the course's trainers and theory rooms free or busy (and why) over the 12
// weeks from the first class (course_slot_check). Picked boxes must add up to the side's hours a week (the database checks it again); the
// trainer and room free in every picked box are offered in the Room and trainer step. "Type the times instead" keeps the table (NewBatchWeek).
// rule-policy: technical staff-first-grid 2026-12-13 owner (STAFF-FIRST-GRID): a new batch's trainer and rooms come first, then the week grid; no configurable value.
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { useDataVersion } from "@/lib/liveData";
import { toMin, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { useSideHours, type BatchSide } from "@/pages/admin/lib/batchWeek";
import type { ResBlock } from "@/pages/admin/lib/placement";
import NewBatchWeek from "@/pages/admin/lms/NewBatchWeek";
import CourseTrainersDrawer from "@/pages/admin/lms/CourseTrainersDrawer";
import CourseRoomsDrawer from "@/pages/admin/lms/CourseRoomsDrawer";
import SearchableSelect from "@/components/ui/SearchableSelect";
import Drawer from "@/components/ui/Drawer";

type Res = { id: string; name: string; free: boolean; why: string | null; kind?: "theory" | "practical"; use?: "theory" | "practical" | "both" };
type Slot = { weekday: number; start: string; end: string; rooms: Res[]; trainers: Res[] };
type Answer = { from: string; slots: Slot[]; staff: { trainers: number; theoryRooms: number; practicalRooms: number; practicalHours: boolean } };

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PARTS = [{ label: "Morning", start: "09:00" }, { label: "Afternoon", start: "13:00" }, { label: "Evening", start: "18:00" }] as const;
const TIMES = Array.from({ length: 33 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`); // 06:00 .. 22:00
// FOUR-HOUR-BLOCKS: the three blocks of a day in the new-batch grid (master-days mode)
// rule-policy: technical four-hour-blocks 2026-12-14 owner (FOUR-HOUR-BLOCKS): fixed 4 h blocks 9am, 1pm, 5pm; no configurable value.
const BLOCK_STARTS = ["09:00", "13:00", "17:00"] as const;
const addH = (t: string, h: number) => { const m = toMin(t) + h * 60; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const key = (wd: number, p: number) => `${wd}:${p}`;
const LENS = [2, 3, 4, 5, 6];
const sel = "rounded-md border border-background-300 bg-white px-1.5 py-1 text-xs font-normal";
// DAY-KIND (owner 2026-12-15: "insert thory or practical drop down"): each day of the week grid is Theory or Practical; a practical day's
// classes are practical and take a practical room (or one the course uses for both), a theory day's a theory room.
// rule-policy: technical day-kind 2026-12-15 owner (DAY-KIND): the room fits the day's kind; the database checks the save; no configurable value.
type Kind = "theory" | "practical";
const fits = (r: Res, t: Kind) => (t === "practical" ? r.kind === "practical" || r.use === "practical" || r.use === "both" : r.kind !== "practical");

/** The trainer / room block for the Room and trainer step (DAY-STAFF): the trainers and rooms tapped on the boxes (each free in its own box);
 *  the batch's own trainer and room are the ones tapped most; each class keeps its box's (placement_save). */
function dayBlock(picked: string[], at: (k: string) => Slot | undefined, tPick: Record<string, string>, rPick: Record<string, string>, kindOf: (wd: number) => Kind = () => "theory"): ResBlock | null {
  if (!picked.length || picked.some((k) => !at(k))) return null;
  const list = (pick: Record<string, string>, of: (s: Slot) => Res[]) => {
    const count = new Map<string, number>();
    for (const k of picked) count.set(pick[k], (count.get(pick[k]) ?? 0) + 1);
    const names = new Map<string, string>();
    for (const k of picked) { const o = at(k) && of(at(k) as Slot).find((x) => x.id === pick[k]); if (o) names.set(o.id, o.name); }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => ({ id, name: names.get(id) ?? "", busy: 0, reason: null, current: false, linked: true, courseTrainer: true }));
  };
  const trainers = list(tPick, (s) => s.trainers), rooms = list(rPick, (s) => s.rooms);
  return { classes: picked.length, currentRoom: null, currentTrainer: null, proposedRoom: rooms[0]?.id ?? null, proposedTrainer: trainers[0]?.id ?? null,
    noCourseTrainer: !trainers.length, rooms, trainers, grid: true, perDay: true,
    // DAY-STAFF-EDIT: every picked box's choices, for changing a day in the Room and trainer step
    days: picked.map((k) => { const s = at(k) as Slot; const o = (r: Res) => ({ id: r.id, name: r.name, free: r.free, why: r.why });
      return { weekday: s.weekday, start: s.start, trainers: s.trainers.map(o), rooms: s.rooms.filter((r) => fits(r, kindOf(s.weekday))).map(o) }; }) };
}

export default function NewBatchSlotGrid({ courseId, side, week, onChange, onStaff, disabled = false, from = "", testId = "new-batch-grid", masterDays = false, held = [], heldBy = "", heldAll = false, exceptBatch, current }: {
  courseId: string; side: BatchSide; week: WeekRow[]; onChange: (next: WeekRow[]) => void; onStaff: (block: ResBlock | null) => void;
  disabled?: boolean; from?: string; testId?: string;
  /** HELD-BLOCKS (owner 2026-12-14: "if block is taken it should not allow to regular batch also to book"): blocks picked for another
   *  batch in the same Add to batch (not saved yet); their trainer and room are busy here at those times. */
  held?: WeekRow[]; heldBy?: string;
  /** PAIR-PAGES (owner 2026-12-16: "Don't ask both on same page and same time we can't book"): the held blocks' times are taken for every
   *  trainer and room here (not only the trainer and room picked there). */
  heldAll?: boolean;
  /** RESCHEDULE-WEEK-FROM (owner 2026-12-17): the batch whose class times are being changed; its own classes and times count as free here. */
  exceptBatch?: string;
  /** NOW-TAG (owner 2026-12-17: "show which is current and which can be transfered"): the rooms and trainers the batch uses now, tagged Now. */
  current?: { rooms: string[]; trainers: string[] };
  /** MASTER-DAYS (owner 2026-12-13: "Regular and prereq batches we can't ask user to change days because it's fixed already with master
   *  calendar, only weekly schedule"): the class days are the master calendar's (Mon-Fri, the hours a week / 5 each: CoE 4 h, VoE 8 h);
   *  only the class time and each day's trainer and room are picked. */
  masterDays?: boolean }) {
  const hours = useSideHours(courseId, side);
  const version = useDataVersion();
  // coming back to this step keeps the boxes picked before (the parent holds the week)
  const init = useMemo(() => {
    if (masterDays) {
      // rule-policy: technical master-days 2026-12-13 owner (MASTER-DAYS): Mon-Fri at one class time; no configurable value.
      if (!week.length) return null;
      // FIX-PACK 2026-12-14 (owner: the "Morning" row showed "1pm–5pm", same as Afternoon): the rows keep the fixed blocks 9am / 1pm / 5pm;
      // each class sits in the block its start time falls in (an afternoon batch is ticked in the Afternoon row, Morning stays 9am–1pm).
      // rule-policy: technical four-hour-blocks 2026-12-14 owner (FIX-PACK 2026-12-14): the fixed blocks; display only, no configurable value.
      const blk = (s: string) => (toMin(s) < toMin(BLOCK_STARTS[1]) ? 0 : toMin(s) < toMin(BLOCK_STARTS[2]) ? 1 : 2);
      return { len: (toMin(week[0].end) - toMin(week[0].start)) / 60, starts: [...BLOCK_STARTS] as string[], picked: week.map((w) => key(w.weekday, blk(w.start))),
        t: Object.fromEntries(week.filter((w) => w.trainerId).map((w) => [key(w.weekday, blk(w.start)), w.trainerId])) as Record<string, string>,
        r: Object.fromEntries(week.filter((w) => w.roomId).map((w) => [key(w.weekday, blk(w.start)), w.roomId])) as Record<string, string> };
    }
    const lens = [...new Set(week.map((w) => (toMin(w.end) - toMin(w.start)) / 60))];
    if (!week.length || lens.length !== 1 || !LENS.includes(lens[0])) return null;
    const part = (t: string) => (toMin(t) < 12 * 60 ? 0 : toMin(t) < 17 * 60 ? 1 : 2);
    const st: string[] = PARTS.map((p) => p.start);
    for (const w of week) st[part(w.start)] = w.start;
    if (week.some((w) => st[part(w.start)] !== w.start)) return null;
    return { len: lens[0], starts: st, picked: week.map((w) => key(w.weekday, part(w.start))),
      t: Object.fromEntries(week.filter((w) => w.trainerId).map((w) => [key(w.weekday, part(w.start)), w.trainerId])) as Record<string, string>,
      r: Object.fromEntries(week.filter((w) => w.roomId).map((w) => [key(w.weekday, part(w.start)), w.roomId])) as Record<string, string> };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, when the grid opens
  }, []);
  const [len, setLen] = useState(init?.len ?? 4);
  const lenSet = useRef(!!init);
  useEffect(() => {
    // MASTER-DAYS: a day is the hours a week / 5 (CoE 4 h, VoE 8 h)
    // FOUR-HOUR-BLOCKS (owner 2026-12-14: "Fixed 4 h blocks"): Morning 9am-1pm, Afternoon 1pm-5pm, Evening 5pm-9pm
    if (masterDays) { setLen(4); return; }
    // a class length that divides the week's hours (CoE 20 h = 5 boxes of 4 h)
    if (lenSet.current || hours == null) return;
    lenSet.current = true;
    setLen([4, 5, 3, 6, 2].find((h) => hours % h === 0) ?? 4);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- masterDays is fixed for the grid's life
  }, [hours]);
  const [starts, setStarts] = useState<string[]>(init?.starts ?? (masterDays ? [...BLOCK_STARTS] : PARTS.map((p) => p.start)));
  // TRAINER-ROOM-APART (owner 2026-12-13: "Trainer and room r separate don't connect with each other plz"): the trainer's days and the
  // room's days are tapped separately; a day is a class of the batch once it has both (one trainer and one room for the batch).
  // DAY-STAFF (owner 2026-12-13: "Every change is independent here plz"): each box has its own trainer and its own room, tapped separately;
  // a box is a class of the batch once it has both (placement_save keeps each day's trainer and room).
  const [tPick, setTPick] = useState<Record<string, string>>(init?.t ?? {});
  const [rPick, setRPick] = useState<Record<string, string>>(init?.r ?? {});
  // GRID-SHOW-HIDE (owner 2026-12-15: "dont include all allow one room and one trainer and allow add and delete like hide and show so view
  // doesnt seem clutter"): one room and one trainer show at first (the first listed); "+ Show another" adds one, ✕ hides one; a room or
  // trainer picked in a block always shows. Display only: every room and trainer is still checked.
  // rule-policy: technical grid-show-hide 2026-12-15 owner (GRID-SHOW-HIDE): layout only; no configurable value.
  const [dayKind, setDayKind] = useState<Record<number, Kind>>(() => Object.fromEntries(week.map((w) => [w.weekday, w.type === "practical" ? "practical" : "theory"])));
  const both = useMemo(() => Object.keys(tPick).filter((k) => rPick[k]), [tPick, rPick]);
  const union = useMemo(() => [...new Set([...Object.keys(tPick), ...Object.keys(rPick)])], [tPick, rPick]);
  // ROOM-THEN-TRAINER: in the room sheet a trainer picked for a block with no room is let go (rooms are picked first).
  useEffect(() => {
    if (!masterDays) return;
    const stale = Object.keys(tPick).filter((k) => !rPick[k]);
    if (stale.length) setTPick((t) => Object.fromEntries(Object.entries(t).filter(([k]) => !!rPick[k])));
  }, [masterDays, tPick, rPick]);
  const [raw, setAnswer] = useState<Answer | null>(null);
  // BATCH-TRAINERS-COURSE-ONLY (owner 2026-12-18: "Allow to add multiple trainors who r assigned to this course only don't open all"): the
  // batch's trainers are ticked from this course's trainers only (several allowed); the week grid then offers only the ticked ones
  // (null = every course trainer). Each class still saves its own trainer, checked by the database.
  // rule-policy: technical batch-trainers-course-only 2026-12-18 owner (BATCH-TRAINERS-COURSE-ONLY): display filter of course_slot_check's trainers; no configurable value.
  const [onlyTrainers, setOnlyTrainers] = useState<string[] | null>(null);
  const answer = useMemo<Answer | null>(() => !raw || !onlyTrainers ? raw
    : { ...raw, slots: raw.slots.map((sl) => ({ ...sl, trainers: sl.trainers.filter((t) => onlyTrainers.includes(t.id)) })) }, [raw, onlyTrainers]);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [again, setAgain] = useState(0);
  // MINIMISE (owner 2026-12-17: "allow to minimize who is not needed same in rooms too"): a room or trainer folds to one line; the ones in use
  // now or picked start open, the others folded (a tap opens them).
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [drawer, setDrawer] = useState<"" | "trainers" | "allTrainers" | "theory" | "practical">("");
  // RESOURCE-MATRIX: the part of the day shown, and the busy reason last tapped.
  const [part, setPart] = useState(0);
  // TAP-TO-ASSIGN (owner 2026-12-13: "Allow me to click trainer and room to assign plz not class"): the trainer and room tapped.
  const [why, setWhy] = useState("");
  const whyRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (why) whyRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [why]);
  const [byHand, setByHand] = useState(!!week.length && !init && !masterDays);
  // WEEKEND-DAYS (owner 2026-12-13: "Saturday Sunday we can't lose"; "Pickable, same 20 h cap"): Sat and Sun can be picked in place of a
  // weekday; the hours a week stay capped (CoE 20 h, VoE 40 h), so a weekend day means dropping another day first.
  // rule-policy: technical weekend-days 2026-12-13 owner (WEEKEND-DAYS): any day Mon-Sun within the hours a week; no configurable value.
  // EIGHT-HOUR-DAYS (owner 2026-12-14: "i should be giving option to book 8 hrs per day also in same room or diff room also"; "my mostly
  // timing will be 8hr, 8hr and 4 hr"): a day can hold two classes (Class 1 and Class 2), each with its own trainer and room (the same or
  // another); the hours a week stay as they are (CoE 20 h = 8 + 8 + 4). The database already takes several classes a day and refuses overlaps.
  // rule-policy: technical eight-hour-days 2026-12-14 owner (EIGHT-HOUR-DAYS): up to two classes a day within the hours a week; no configurable value.
  const dayOk = (k: string) => k !== "";

  useEffect(() => {
    let live = true;
    setChecking(true); setError("");
    const ask = DAYS.flatMap((_d, d) => starts.map((s) => ({ weekday: d + 1, start: s, end: addH(s, len) })));
    void (exceptBatch ? supabase.rpc("course_slot_check_except", { p_course: courseId, p_from: from || null, p_slots: ask, p_batch: exceptBatch })
      : supabase.rpc("course_slot_check", { p_course: courseId, p_from: from || null, p_slots: ask })).then(({ data, error: e }) => {
      if (!live) return;
      setChecking(false);
      if (e) { setError(friendlyDbError(e)); setAnswer(null); return; }
      setAnswer(data as Answer);
    });
    return () => { live = false; };
  }, [courseId, from, starts, len, again, version, exceptBatch]);

  const at = useMemo(() => {
    const m = new Map<string, Slot>();
    // rule-policy: technical held-blocks 2026-12-14 owner (HELD-BLOCKS): a block picked for the other new batch is busy here; the database checks the save; no configurable value.
    const clash = (sl: Slot, id: string, kind: "t" | "r") => held.find((h) => h.weekday === sl.weekday && toMin(h.start) < toMin(addH(sl.start, len)) && toMin(sl.start) < toMin(h.end)
      && (heldAll || (kind === "t" ? h.trainerId === id : h.roomId === id)));
    const mark = (sl: Slot, list: Res[], kind: "t" | "r") => list.map((r) => { const h = r.free ? clash(sl, r.id, kind) : undefined;
      return h ? { ...r, free: false, why: `${heldAll ? "Same time as" : "Taken by"} ${heldBy || "the other new batch"} (${clock(h.start)}–${clock(h.end)})` } : r; });
    for (const s of answer?.slots ?? []) { const p = starts.indexOf(s.start); if (p >= 0) m.set(key(s.weekday, p), held.length ? { ...s, trainers: mark(s, s.trainers, "t"), rooms: mark(s, s.rooms, "r") } : s); }
    return (k: string) => m.get(k);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- held is compared by its content
  }, [answer, starts, len, JSON.stringify(held), heldBy, heldAll]);
  // PREREQ-LIKE-REGULAR (owner 2026-12-13: "make sure it's free at that time also"): a box whose trainer or room is busy at the dates now
  // checked (e.g. another PreReq run picked) is not a class until it is changed.
  // rule-policy: technical prereq-like-regular 2026-12-13 owner (PREREQ-LIKE-REGULAR): only free boxes count; no configurable value.
  const busyPicked = useMemo(() => both.filter((k) => { const sl = at(k); return !!sl && (!sl.trainers.find((o) => o.id === tPick[k])?.free || !sl.rooms.find((o) => o.id === rPick[k])?.free); }),
    [both, at, tPick, rPick]);
  const picked = useMemo(() => both.filter((k) => !busyPicked.includes(k) && dayOk(k)),
     
    [both, busyPicked]);

  // the picked boxes are the batch's week (theory classes; practical hours are booked on the batch's practical classes later)
  useEffect(() => {
    if (byHand) return;
    // BLOCK-NEEDS-BOTH (owner 2026-12-14: "we need to assign each block with trainer in room vs trainer than only validation is passed"):
    // while a block has only a room or only a trainer, or a pick is busy, the week is not given (Next stays blocked; the note says what is missing).
    // rule-policy: technical block-needs-both 2026-12-14 owner (BLOCK-NEEDS-BOTH): every started block needs a trainer and a room; no configurable value.
    if (union.some((k) => !both.includes(k)) || busyPicked.length) { onChange([]); return; }
    onChange(picked.map((k) => { const [wd, p] = k.split(":").map(Number); return { weekday: wd, start: starts[p], end: addH(starts[p], len), type: dayKind[wd] ?? "theory", roomId: rPick[k] ?? "", trainerId: tPick[k] ?? "" }; })
      .sort((a, b) => a.weekday - b.weekday || toMin(a.start) - toMin(b.start)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onChange is the parent's setter
  }, [picked, starts, len, byHand, tPick, rPick, union, both, busyPicked, dayKind]);
  const block = useMemo(() => (byHand || !answer ? null : dayBlock(picked, at, tPick, rPick, (wd) => dayKind[wd] ?? "theory")), [answer, picked, at, byHand, tPick, rPick, dayKind]);
  useEffect(() => { onStaff(block); }, [block, onStaff]);

  const st = answer?.staff;
  const needs = st ? [
    ...(st.trainers ? [] : [{ k: "trainers" as const, text: "A trainer for this course", hint: "Course trainers: tick who teaches it." }]),
    ...(st.theoryRooms ? [] : [{ k: "rooms" as const, text: "A theory room", hint: "Theory rooms: tick a room." }]),
    ...(st.practicalHours && !st.practicalRooms ? [{ k: "rooms" as const, text: "A practical room (its units have practical hours)", hint: "Course rooms › Practical: tick a room (a theory room can be used for both)." }] : []),
  ] : [];
  const total = picked.length * len;
  const overlap = !masterDays && starts.some((s, i) => i < 2 && toMin(addH(s, len)) > toMin(starts[i + 1]));
  const good = (s: Slot | undefined) => !!s && s.trainers.some((t) => t.free) && s.rooms.some((r) => r.kind !== "practical" && r.free);
  const closeDrawer = () => { setDrawer(""); setAgain((n) => n + 1); };
  const drawers = <>
    {drawer === "trainers" ? <Drawer title="Trainers for this batch" onClose={closeDrawer} testId="batch-trainers-drawer">
      {(() => { const list = raw?.slots[0]?.trainers ?? [], on = (id: string) => !onlyTrainers || onlyTrainers.includes(id);
        const flip = (id: string) => { const cur = onlyTrainers ?? list.map((t) => t.id); const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
          setOnlyTrainers(next.length === list.length ? null : next); };
        return list.length ? <>
          <p className="mb-3 text-sm text-foreground-600">Only the trainers of this course. Tick every trainer this batch can use (one or several); the week grid offers only the ticked ones.</p>
          <ul className="divide-y divide-background-200 rounded-xl border border-background-200">{list.map((t) => <li key={t.id} className="flex items-center gap-3 px-3 py-2.5">
            <input type="checkbox" className="h-5 w-5 accent-primary-600" checked={on(t.id)} disabled={on(t.id) && (onlyTrainers?.length ?? list.length) <= 1}
              onChange={() => flip(t.id)} aria-label={`${t.name} teaches this batch`} data-testid="batch-trainers-tick" />
            <span className="text-sm font-semibold text-foreground-950">{t.name}</span></li>)}</ul>
          <p className="mt-2 text-xs text-foreground-500">At least one stays ticked. {(onlyTrainers?.length ?? list.length)} of {list.length} ticked.</p>
        </> : <p className="text-sm text-foreground-600">No trainer teaches this course yet.</p>; })()}
      <button type="button" onClick={() => setDrawer("allTrainers")} className="mt-4 text-xs font-semibold text-primary-700 hover:underline" data-testid="batch-trainers-course">
        <i className="ri-user-settings-line mr-1" aria-hidden="true" />Change who teaches this course</button>
    </Drawer> : null}
    {drawer === "allTrainers" ? <CourseTrainersDrawer courseId={courseId} onClose={() => { setDrawer("trainers"); setAgain((n) => n + 1); }} onChanged={() => setAgain((n) => n + 1)} /> : null}
    {drawer === "theory" || drawer === "practical" ? <CourseRoomsDrawer courseId={courseId} only={drawer} onClose={closeDrawer} onChanged={() => setAgain((n) => n + 1)} /> : null}
  </>;

  if (!answer) return <div className="space-y-1" data-testid={testId}>
    {error ? <p role="alert" className="text-xs font-semibold text-red-700">{error}</p> : <p className="text-xs text-foreground-500">Checking the course&rsquo;s trainers and rooms…</p>}
  </div>;

  // step 1: the course's trainer and rooms (ROOM-USE-BOTH layout, owner 2026-12-13: one line each, names shown, Add / Change)
  const first = answer.slots[0];
  const names = (l: Res[] | undefined) => (l ?? []).map((x) => x.name).join(", ");
  const theoryRooms = first?.rooms.filter((r) => r.use !== "practical"), practicalRooms = first?.rooms.filter((r) => r.use === "practical" || r.use === "both");
  if (needs.length) return <div className="space-y-2" data-testid={`${testId}-staff`}>
    <p className="text-sm text-foreground-700">This batch is new, so the course needs its trainer and rooms first. Next stays grey until every line has a tick.</p>
    <ul className="space-y-2">
      {[{ k: (st?.trainers ? "trainers" : "allTrainers") as "trainers" | "allTrainers", text: "Trainers", done: !!st?.trainers, who: names(first?.trainers), hint: needs.find((n) => n.k === "trainers")?.hint },
        { k: "theory" as const, text: "Theory room", done: !!st?.theoryRooms, who: names(theoryRooms), hint: "Theory rooms: tick a room." },
        // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): Theory and Practical rooms are separate lines and screens; no configurable value.
        ...(st?.practicalHours ? [{ k: "practical" as const, text: "Practical room", done: !!st.practicalRooms, who: names(practicalRooms), hint: "Practical rooms: tick a room (a theory room can be used for both)." }] : [])].map((x) =>
        <li key={x.text} className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${x.done ? "border-background-200 bg-white" : "border-primary-300 bg-primary-50"}`} data-testid={`${testId}-need`}>
          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${x.done ? "bg-emerald-600 text-white" : "border-2 border-primary-600 text-primary-700"}`} aria-hidden="true">{x.done ? "✓" : "!"}</span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground-950">{x.text}</span>
            <span className="block truncate text-xs text-foreground-600">{x.done ? x.who || "Added" : x.hint}</span></span>
          <button type="button" disabled={disabled} onClick={() => setDrawer(x.k)} data-testid={`${testId}-add-${x.k}`}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${x.done ? "border border-background-300 bg-white text-foreground-800 hover:bg-background-100" : "bg-primary-600 text-white hover:bg-primary-700"}`}>{x.done ? "Change" : "Add"}</button>
        </li>)}
    </ul>
    {checking ? <p className="text-xs text-foreground-500">Checking again…</p> : null}
    {drawers}
  </div>;

  if (byHand) return <div className="space-y-2" data-testid={testId}>
    <button type="button" onClick={() => { setByHand(false); setTPick({}); setRPick({}); }} disabled={disabled} className="text-xs font-semibold text-primary-700 hover:underline">
      <i className="ri-layout-grid-line mr-1" aria-hidden="true" />Pick on the week grid instead</button>
    <NewBatchWeek courseId={courseId} side={side} week={week} onChange={onChange} disabled={disabled} from={from} testId={`${testId}-table`} />
  </div>;

  const resName = new Map<string, string>((answer.slots ?? []).flatMap((x) => [...x.trainers, ...x.rooms].map((o) => [o.id, o.name] as [string, string])));
  // step 2: the week grid
  return <div className="space-y-2" data-testid={testId}>
    {/* CLEAR-INFO (owner 2026-12-13: "clear unwanted info"): one short line; the legend under the grid explains the colours. */}
    {/* // rule-policy: technical weekend-days 2026-12-13 owner (WEEKEND-DAYS): hint wording; the hours a week come from the course; no configurable value. */}
    <p className="text-xs text-foreground-600">{masterDays ? `4 h blocks, any day Mon–Sun, several a day (an 8 h day is two blocks; 8 h + 8 h + 4 h = 20 h)${hours != null ? `, ${hours} h a week` : ""}. Tap a green tick for a trainer and one for a room in a block` : "Tap "}{masterDays ? "" : "a trainer and a room for each class day"}{answer.from ? <> (free for every class from <b>{new Date(`${answer.from}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</b>)</> : null}.</p>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {masterDays ? null : <label className="inline-flex items-center gap-1.5 font-semibold text-foreground-700">Class length
        <SearchableSelect value={len} disabled={disabled} onChange={(e) => { lenSet.current = true; setLen(Number(e.target.value)); }} className={sel} data-testid={`${testId}-len`}>
          {LENS.map((h) => <option key={h} value={h}>{h} h</option>)}</SearchableSelect></label>}
      <button type="button" onClick={() => setDrawer("trainers")} className="inline-flex items-center gap-1 rounded-lg border border-background-300 bg-white px-2 py-1 font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800">
        <i className="ri-user-add-line" aria-hidden="true" />Trainers{onlyTrainers ? ` · ${onlyTrainers.length}` : ""}</button>
      <button type="button" onClick={() => setDrawer("theory")} className="inline-flex items-center gap-1 rounded-lg border border-background-300 bg-white px-2 py-1 font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800">
        <i className="ri-door-open-line" aria-hidden="true" />Theory rooms</button>
      {/* // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE, BATCH-TRAINERS-COURSE-ONLY): display only; no configurable value. */}
      {st?.practicalHours ? <button type="button" onClick={() => setDrawer("practical")} className="inline-flex items-center gap-1 rounded-lg border border-background-300 bg-white px-2 py-1 font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800">
        <i className="ri-tools-line" aria-hidden="true" />Practical rooms</button> : null}
      {checking ? <span className="text-foreground-500">Checking who is free…</span> : null}
      <span className={`ml-auto rounded-full px-2.5 py-0.5 font-bold ${hours != null && total === hours ? "bg-emerald-100 text-emerald-800" : hours != null && total > hours ? "bg-red-100 text-red-800" : "bg-background-100 text-foreground-800"}`} data-testid={`${testId}-hours`}>
        {total} h a week{hours != null ? ` of ${hours} h` : ""}</span>
    </div>
    {overlap ? <p className="text-xs font-semibold text-amber-800">{masterDays ? "Class 1 and Class 2 overlap: move a class time." : "Two parts of the day overlap with this class length: move a start time."}</p> : null}
    {/* RESOURCE-MATRIX (owner 2026-12-13: "Still see these full view change it to this correct icons", with a Morning availability matrix:
        trainers and rooms as rows, M-S as columns, green tick / red cross): one part of the day at a time; the top row picks the days. */}
    <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Part of the day">
      {PARTS.map((pt, p) => { if (masterDays) return null; const n = union.filter((k) => k.endsWith(`:${p}`)).length; return <button key={pt.label} type="button" role="tab" aria-selected={part === p} onClick={() => { setPart(p); setWhy(""); }}
        data-testid={`${testId}-part`} className={`rounded-full border px-3 py-1 text-xs font-semibold ${part === p ? "border-primary-500 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-800 hover:bg-background-50"}`}>
        {masterDays ? `Class ${p + 1}${p ? " (8 h day)" : ""}` : pt.label}{n ? <span className={`ml-1 rounded-full px-1.5 ${part === p ? "bg-white/25" : "bg-emerald-100 text-emerald-800"}`}>{n}</span> : null}</button>; })}
      {masterDays ? null : <label className="inline-flex items-center gap-1 text-xs font-semibold text-foreground-700">Time
        <SearchableSelect value={starts[part]} disabled={disabled} onChange={(e) => setStarts((x) => x.map((v, i) => (i === part ? e.target.value : v)))} className={sel} aria-label={`${PARTS[part].label} start`}>
          {TIMES.map((t) => <option key={t} value={t}>{clock(t)}–{clock(addH(t, len))}</option>)}</SearchableSelect></label>}
    </div>
    {(() => {
      // FOUR-HOUR-BLOCKS (owner 2026-12-14: "need something like this ... u r not allowing same day 2 block daily dont add one more click"):
      // in master-days mode every block of the day is shown at once (Morning, Afternoon, Evening down, Mon-Sun across), like the timetable.
      const shownParts = masterDays ? [0, 1, 2] : [part];
      const slotsOf = (pp: number) => DAYS.map((_d, d) => at(key(d + 1, pp)));
      // rule-policy: technical tap-to-assign 2026-12-13 owner (TAP-TO-ASSIGN): tapping a free trainer / room picks that day with it; the database checks the save; no configurable value.
      // rule-policy: technical day-staff 2026-12-13 owner (DAY-STAFF): each box's trainer and room are tapped on their own; the database checks the save; no configurable value.
      const tap = (kind: "t" | "r", id: string, d: number, pp: number) => {
        const k = key(d + 1, pp), pick = kind === "t" ? tPick : rPick, setPick = kind === "t" ? setTPick : setRPick;
        setWhy("");
        if (!dayOk(k)) return;
        // ROOM-THEN-TRAINER: dropping a block's room drops its trainer too; the week's blocks are the ones with a room (a trainer alone is no block).
        if (pick[k] === id) { const n = { ...pick }; delete n[k]; setPick(n); if (masterDays && kind === "r" && tPick[k]) { const t = { ...tPick }; delete t[k]; setTPick(t); } return; }
        // SWAP-IN-BLOCK (owner 2026-12-17: "its allowing to change [time] but if we want to change trainer its not allowing"): another trainer
        // (room) tapped in a block that has one replaces it; a room swap keeps the block's trainer.
        // rule-policy: technical swap-in-block 2026-12-17 owner (SWAP-IN-BLOCK): picking only; the database checks the save; no configurable value.
        if (pick[k]) { setPick({ ...pick, [k]: id }); return; }
        if (masterDays && kind === "t" && !rPick[k]) { setWhy("Pick a room for this block first."); return; }
        const blocks = masterDays ? Object.keys(rPick) : union;
        if (!blocks.includes(k) && hours != null && (blocks.length + 1) * len > hours) {
          // MOVE-BLOCK (owner 2026-12-17: "i changed monday and thursday now not allowing it to move back ... always show currently selected
          // and allow to change"): with the week full, a room tapped in another block of a day that has one moves that day's class there
          // (its trainer goes with it when free there; else pick one); nothing is saved until Save.
          // rule-policy: technical move-block 2026-12-17 owner (MOVE-BLOCK): picking only; the database checks the save; no configurable value.
          const same = masterDays && kind === "r" ? blocks.filter((b) => b.startsWith(`${d + 1}:`) && b !== k) : [];
          if (!same.length) { setWhy(`The week is full (${hours} h): drop a block first.`); return; }
          const old = same[same.length - 1], r = { ...rPick }, t = { ...tPick }, tr = t[old];
          delete r[old]; delete t[old]; r[k] = id;
          if (tr && at(k)?.trainers.some((x) => x.id === tr && x.free)) t[k] = tr;
          setRPick(r); setTPick(t); return;
        }
        setPick({ ...pick, [k]: id });
      };
      const label = (pp: number) => (masterDays ? `${PARTS[pp].label} ${clock(starts[pp])}–${clock(addH(starts[pp], len))}` : PARTS[pp].label);
      const cell = (r: Res | undefined, name: string, d: number, kind: "t" | "r", pp: number) => {
        const k = key(d + 1, pp), on = picked.includes(k);
        if (!r || !dayOk(k)) return <td key={d} className="p-0.5"><span className="flex h-7 items-center justify-center rounded-md bg-background-100 text-foreground-400">·</span></td>;
        const chosen = (kind === "t" ? tPick : rPick)[k] === r.id;
        // FREE-OR-NOT (owner 2026-12-17: "practical is wrong show available or not simple"): a box is a tick (free) or a grey cross (not free);
        // no Theory / Practical label in the box; the database checks the room's use on save.
        // rule-policy: technical free-or-not 2026-12-17 owner (FREE-OR-NOT): display only; the database checks the save; no configurable value.
        // ONLY-FREE (owner 2026-12-16: "in availability show only available plz", picked "Hide busy ones"): a busy box is left blank (no
        // cross, nothing to tap); a trainer or room that is free in no box of the grid is not listed at all.
        // rule-policy: technical only-free 2026-12-16 owner (ONLY-FREE): display only; the database checks the save; no configurable value.
        // BUSY-CROSS (owner 2026-12-17: "still empty boxes", then "in place of r1 can u put cross showing not free and grayed out"): a taken
        // box is grey with a cross; who has it and why on hover. Not tappable.
        // rule-policy: technical busy-cross 2026-12-17 owner (BUSY-CROSS): display only; the database checks the save; no configurable value.
        if (!r.free && !chosen) return <td key={d} className={`p-0.5 ${on ? "bg-emerald-50" : ""}`}><span aria-label={`${name} ${DAYS[d]} not available: ${r.why ?? "busy"}`} title={r.why ?? "Not available"} data-testid={`${testId}-cell-busy`}
          className="flex h-7 items-center justify-center rounded-md bg-background-100 text-base text-foreground-400"><i className="ri-close-line" aria-hidden="true" /></span></td>;
        // ONE-PER-BLOCK (owner 2026-12-14: "once u click boxes dont allow other boxes of trainers to be clicked"): once a block has its
        // trainer (or room), the other trainers' (rooms') boxes for that block are greyed out until the pick is tapped again to drop it.
        // rule-policy: technical one-per-block 2026-12-14 owner (ONE-PER-BLOCK): picking only; the database checks the save; no configurable value.
        // ROOM-THEN-TRAINER (owner 2026-12-14: "once u pick up block on first part second part only show boxes which are clickable rest grayed out"):
        // in the room sheet the rooms are picked first; a trainer box is clickable only for a block that already has its room.
        // rule-policy: technical room-then-trainer 2026-12-14 owner (ROOM-THEN-TRAINER): picking order only; the database checks the save; no configurable value.
        if (masterDays && kind === "t" && !rPick[k] && !chosen) return <td key={d} className={`p-0.5 ${on ? "bg-emerald-50" : ""}`}><button type="button" disabled
          title="Pick a room for this block first" aria-label={`${name} ${DAYS[d]} ${label(pp)} needs a room first`} data-testid={`${testId}-cell`}
          className="flex h-7 w-full cursor-not-allowed items-center justify-center rounded-md bg-background-200 text-base font-bold text-foreground-400">
          <i className="ri-check-line" aria-hidden="true" /></button></td>;
        // SWAP-IN-BLOCK: the other boxes of a picked block stay tappable (a tap swaps)
        return <td key={d} className={`p-0.5 ${on ? "bg-emerald-50" : ""}`}><button type="button" disabled={disabled} onClick={() => tap(kind, r.id, d, pp)} aria-pressed={chosen}
          title={chosen ? `${name} picked for ${DAYS[d]} ${label(pp)}: tap to drop` : `Tap to pick ${name} on ${DAYS[d]} ${label(pp)}`} aria-label={`${name} ${DAYS[d]} ${label(pp)} ${chosen ? "picked" : "free"}`} data-testid={`${testId}-cell`}
          className={`flex h-7 w-full items-center justify-center rounded-md text-base font-bold ${chosen ? "bg-primary-600 text-white ring-2 ring-primary-300 ring-offset-1" : "bg-emerald-600 text-white hover:bg-emerald-700"}`}>
          <i className={chosen ? "ri-checkbox-circle-fill" : "ri-check-line"} aria-hidden="true" /></button></td>;
      };
      // TICK-ROWS (owner 2026-12-14: "no i need tick yes and cancel which is available", picked "Rooms + trainers rows"): every block of the
      // day at once (Morning, Afternoon, Evening), each with its trainers and rooms as rows, Mon-Sun across; a green tick is free (tap to pick),
      // a busy box is blank (ONLY-FREE); a block is booked once it has a trainer and a room.
      // rule-policy: technical tick-rows 2026-12-14 owner (TICK-ROWS): picking only; the database checks the save; no configurable value.
      // SHEET-ROWS (owner 2026-12-14: "looks good but add morning, afternoon and evening like attached"): as the printed timetable, each room
      // (then each trainer) has a Timeslot column with Morning / Afternoon / Evening rows, Mon-Sun across.
      // rule-policy: technical sheet-rows 2026-12-14 owner (SHEET-ROWS): layout only; the database checks the save; no configurable value.
      const sheetRows = () => {
        const all = [0, 1, 2].flatMap((pp) => slotsOf(pp)).filter(Boolean) as Slot[];
        const uniq = (list: Res[]) => [...new Map(list.map((x) => [x.id, x])).values()];
        // EVERY-RESOURCE (owner 2026-12-17: "i dont see current room"): every course room and trainer is listed, also when none of its boxes is
        // free (its boxes show the grey cross), so the room or trainer in use is always seen
        // rule-policy: technical every-resource 2026-12-17 owner (EVERY-RESOURCE): display only; the database checks the save; no configurable value.
        const freeSome = (list: Res[], _of: (sl: Slot) => Res[]) => list;
        const rooms = freeSome(uniq(all.flatMap((sl) => sl.rooms)), (sl) => sl.rooms),
          trainers = freeSome(uniq(all.flatMap((sl) => sl.trainers)), (sl) => sl.trainers);
        const group = (title: string, all: Res[], kind: "t" | "r") => {
          const usedIds = new Set(Object.values(kind === "t" ? tPick : rPick));
          // ALL-SHOWN (owner 2026-12-17: "dont see trainers", "nah hide"): every free trainer and room is listed; no Hide / Show another
          const list = all;
          const word = kind === "t" ? "trainer" : "room";
          return [
          <tr key={`g${kind}`}><td colSpan={9} className="pt-2"><span className="flex items-center gap-2 rounded bg-foreground-800 px-2 py-1 font-semibold text-white">{title}
</span></td></tr>,
          // NO-EMPTY-ROWS (owner 2026-12-17: "dont show empty spaces"): a Morning / Afternoon / Evening row of a room or trainer with nothing
          // free and nothing picked in it is left out
          // rule-policy: technical no-empty-rows 2026-12-17 owner (NO-EMPTY-ROWS): layout only; the database checks the save; no configurable value.
          ...(list.length ? list.flatMap((x) => { const pick = kind === "t" ? tPick : rPick;
            const isNow = !!(kind === "t" ? current?.trainers : current?.rooms)?.includes(x.id), used = usedIds.has(x.id);
            const isOpen = open[kind + x.id] ?? (used || isNow);
            const tags = <>{isNow ? <span className="mr-1 inline-block rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-800">Now</span> : null}
              {used ? <span className="inline-block text-[10px] font-normal text-emerald-700">{isNow ? "Picked" : "New pick"}</span> : null}</>;
            if (!isOpen) return [<tr key={`${kind}${x.id}c`}><th colSpan={2} className="border-b border-background-200 py-1 pr-1 text-left font-semibold text-foreground-700" title={x.name}>
              <span className="block truncate">{x.name}</span>{tags}</th>
              <td colSpan={DAYS.length} className="border-b border-background-200 py-1"><button type="button" onClick={() => setOpen((m) => ({ ...m, [kind + x.id]: true }))} data-testid={`${testId}-open-${kind}`}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-add-line" aria-hidden="true" />Show times</button></td></tr>];
            const rows0 = [0, 1, 2].filter((pp) => { const sl = slotsOf(pp); return DAYS.some((_d, d) => pick[key(d + 1, pp)] === x.id
              || !!(kind === "t" ? sl[d]?.trainers : sl[d]?.rooms)?.some((y) => y.id === x.id && y.free)); });
            const rows = rows0.length ? rows0 : [0, 1, 2];
            return rows.map((pp, ri) => { const slots = slotsOf(pp);
            return <tr key={`${kind}${x.id}${pp}`}>
              {ri === 0 ? <th rowSpan={rows.length} className="border-b border-background-200 py-0.5 pr-1 text-left align-middle font-semibold text-foreground-900" title={x.name}><span className="block truncate">{x.name}</span>
                <span className="block">{tags}</span>
                <button type="button" onClick={() => setOpen((m) => ({ ...m, [kind + x.id]: false }))} data-testid={`${testId}-fold-${kind}`}
                  className="mt-0.5 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-subtract-line" aria-hidden="true" />Hide times</button></th> : null}
              <td className={`whitespace-nowrap px-1 py-0.5 text-[11px] text-foreground-600 ${ri === rows.length - 1 ? "border-b border-background-200" : ""}`}>{PARTS[pp].label}<span className="block text-[10px] text-foreground-400">{clock(starts[pp])}–{clock(addH(starts[pp], len))}</span></td>
              {DAYS.map((_d, d) => cell((kind === "t" ? slots[d]?.trainers : slots[d]?.rooms)?.find((y) => y.id === x.id), x.name, d, kind, pp))}
            </tr>; }); })
            : [<tr key={`n${kind}`}><td colSpan={9} className="px-2 py-1 text-foreground-500">{checking ? "Checking…" : kind === "t" ? "No trainer is free at these times" : "No room is free at these times"}</td></tr>]),
        ]; };
        return [...group("Rooms", rooms, "r"), ...group("Trainers", trainers, "t")];
      };
      const section = (pp: number) => {
        const slots = slotsOf(pp), first = slots.find(Boolean);
        const freeHere = (x: Res, of: (sl: Slot) => Res[]) => slots.some((sl) => !!sl && of(sl).some((y) => y.id === x.id && y.free));
        const trainers = (first?.trainers ?? []).filter((t) => freeHere(t, (sl) => sl.trainers)), rooms = (first?.rooms ?? []).filter((r) => r.kind !== "practical" && freeHere(r, (sl) => sl.rooms));
        return [
          ...(masterDays ? [<tr key={`h${pp}`}><td colSpan={8} className="pt-3"><span className="block rounded bg-foreground-800 px-2 py-1 font-semibold text-white" data-testid={`${testId}-block`}>{label(pp)}</span></td></tr>] : []),
          <tr key={`th${pp}`}><td colSpan={8} className="pt-1"><span className="block rounded bg-background-100 px-2 py-0.5 font-semibold text-foreground-700">Trainers</span></td></tr>,
          ...(trainers.length ? trainers.map((t) => <tr key={`t${pp}${t.id}`}><th className="truncate py-0.5 pr-1 text-left font-medium text-foreground-900" title={t.name}>{t.name}</th>
            {DAYS.map((_d, d) => cell(slots[d]?.trainers.find((x) => x.id === t.id), t.name, d, "t", pp))}</tr>)
            : [<tr key={`tn${pp}`}><td colSpan={8} className="px-2 py-1 text-foreground-500">{checking ? "Checking…" : "No trainer is free at this time"}</td></tr>]),
          <tr key={`rh${pp}`}><td colSpan={8} className="pt-1"><span className="block rounded bg-background-100 px-2 py-0.5 font-semibold text-foreground-700">Rooms</span></td></tr>,
          ...(rooms.length ? rooms.map((r) => <tr key={`r${pp}${r.id}`}><th className="truncate py-0.5 pr-1 text-left font-medium text-foreground-900" title={r.name}>{r.name}</th>
            {DAYS.map((_d, d) => cell(slots[d]?.rooms.find((x) => x.id === r.id), r.name, d, "r", pp))}</tr>)
            : [<tr key={`rn${pp}`}><td colSpan={8} className="px-2 py-1 text-foreground-500">{checking ? "Checking…" : "No theory room is free at this time"}</td></tr>]),
        ];
      };
      return <div className="overflow-x-auto rounded-lg border border-background-200 bg-white p-2">
        {/* BUSY-WHY-IN-VIEW (owner 2026-12-14: "why its not showing"): the busy reason shows above the grid, where the tap was, not under it. */}
        {why ? <p ref={whyRef} role="status" className="mb-2 flex items-start gap-1.5 rounded-md border border-red-300 bg-red-50 px-2 py-1.5 text-xs font-semibold text-red-800" data-testid={`${testId}-why`}>
          <i className="ri-error-warning-fill mt-0.5 text-red-600" aria-hidden="true" /><span className="flex-1">{why}</span>
          <button type="button" onClick={() => setWhy("")} aria-label="Close" className="text-red-700 hover:text-red-900"><i className="ri-close-line" aria-hidden="true" /></button></p> : null}
        <table className="w-full min-w-[320px] table-fixed border-separate border-spacing-0 text-xs">
          <colgroup><col className="w-24 sm:w-32" />{masterDays ? <col className="w-20" /> : null}{DAYS.map((d) => <col key={d} />)}</colgroup>
          <thead><tr><th className="pb-1 text-left font-semibold text-foreground-500">{masterDays ? "Room / trainer" : PARTS[part].label}</th>{masterDays ? <th className="pb-1 text-left font-semibold text-foreground-500">Timeslot</th> : null}
            {DAYS.map((d, i) => { const ks = shownParts.map((pp) => key(i + 1, pp)), on = ks.some((k) => picked.includes(k)), half = !on && ks.some((k) => union.includes(k)), k = ks.find((x) => union.includes(x)) ?? ks[0]; return <th key={d} className={`pb-1 text-center font-semibold ${on ? "rounded-t-md bg-emerald-50 text-emerald-800" : half ? "text-amber-700" : "text-foreground-500"}`} title={half ? (tPick[k] ? "Needs a room" : "Needs a trainer") : undefined}>{d.slice(0, 1)}<span className="hidden sm:inline">{d.slice(1)}</span>{on ? <i className="ri-check-line block text-emerald-700" aria-hidden="true" /> : half ? <i className="ri-error-warning-line block text-amber-600" aria-hidden="true" /> : null}</th>; })}</tr>
            {masterDays ? <tr data-testid={`${testId}-kinds`}><th className="pb-1 text-left text-[11px] font-medium text-foreground-500">Theory / Practical</th><th />
              {DAYS.map((d, i) => <th key={d} className="px-0.5 pb-1"><SearchableSelect value={dayKind[i + 1] ?? "theory"} disabled={disabled} aria-label={`${d}: theory or practical`}
                onChange={(e) => {
                  // a room that does not fit the new kind is let go on that day (and the trainer picked with it)
                  const t = e.target.value as Kind, wd = i + 1;
                  const drop = Object.keys(rPick).filter((k) => Number(k.split(":")[0]) === wd && !(at(k)?.rooms.find((r) => r.id === rPick[k]) && fits(at(k)!.rooms.find((r) => r.id === rPick[k])!, t)));
                  if (drop.length) { setRPick((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !drop.includes(k)))); setTPick((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !drop.includes(k)))); }
                  setDayKind((m) => ({ ...m, [wd]: t }));
                }}
                className={`w-full rounded-md border px-0.5 py-0.5 text-[11px] font-semibold ${dayKind[i + 1] === "practical" ? "border-amber-400 bg-amber-50 text-amber-900" : "border-background-300 bg-white text-foreground-700"}`}>
                <option value="theory">Theory</option><option value="practical">Practical</option></SearchableSelect></th>)}</tr> : null}
            </thead>
          <tbody>
            {masterDays ? sheetRows() : shownParts.flatMap((pp) => section(pp))}
          </tbody>
        </table>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground-600">
          <span><i className="ri-check-line rounded bg-emerald-600 px-0.5 text-white" aria-hidden="true" /> free: tap to pick</span>
          <span><i className="ri-checkbox-circle-fill rounded bg-primary-600 px-0.5 text-white" aria-hidden="true" /> picked (tap again to drop)</span>
          <span><span className="inline-block h-3 w-4 rounded bg-background-100 align-middle" aria-hidden="true" /> <i className="ri-close-line" aria-hidden="true" /> grey cross: not free (hover for why)</span></p>
        {union.filter((k) => !both.includes(k)).length ? <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-950" data-testid={`${testId}-half`}>
          {union.filter((k) => !both.includes(k)).map((k) => { const [wd, p] = k.split(":").map(Number); return `${DAYS[wd - 1]} ${(masterDays ? label(p) : PARTS[p].label.toLowerCase())} needs a ${tPick[k] ? "room" : "trainer"}`; }).join(" · ")}: tap one in its column.</p> : null}
        {busyPicked.length ? <p className="mt-2 rounded-md border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-800" data-testid={`${testId}-busy-picked`}>
          {busyPicked.map((k) => { const [wd, p] = k.split(":").map(Number); return `${DAYS[wd - 1]} ${(masterDays ? label(p) : PARTS[p].label.toLowerCase())}`; }).join(", ")}: the trainer or room picked is busy at these dates; tap another.</p> : null}
        {picked.length ? <ul className="mt-2 space-y-0.5 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-xs text-emerald-900" data-testid={`${testId}-picked`}>
          {[...picked].sort((x, y) => Number(x.split(":")[0]) - Number(y.split(":")[0]) || Number(x.split(":")[1]) - Number(y.split(":")[1])).map((k) => { const [wd, p] = k.split(":").map(Number);
            return <li key={k}><b>{DAYS[wd - 1]} {(masterDays ? label(p) : PARTS[p].label.toLowerCase())}</b> · {resName.get(tPick[k]) ?? "Trainer"} · {resName.get(rPick[k]) ?? "Room"}</li>; })}</ul> : null}
      </div>;
    })()}
    {error ? <p role="alert" className="text-xs font-semibold text-red-700">{error}</p> : null}
    {masterDays ? null : <button type="button" onClick={() => setByHand(true)} disabled={disabled} className="text-xs font-semibold text-primary-700 hover:underline" data-testid={`${testId}-by-hand`}>
      <i className="ri-edit-line mr-1" aria-hidden="true" />Type the times instead (other lengths or times)</button>}
    {drawers}
  </div>;
}

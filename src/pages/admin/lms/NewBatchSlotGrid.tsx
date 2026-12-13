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

type Res = { id: string; name: string; free: boolean; why: string | null; kind?: "theory" | "practical"; use?: "theory" | "practical" | "both" };
type Slot = { weekday: number; start: string; end: string; rooms: Res[]; trainers: Res[] };
type Answer = { from: string; slots: Slot[]; staff: { trainers: number; theoryRooms: number; practicalRooms: number; practicalHours: boolean } };

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PARTS = [{ label: "Morning", start: "09:00" }, { label: "Afternoon", start: "13:00" }, { label: "Evening", start: "18:00" }] as const;
const TIMES = Array.from({ length: 33 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`); // 06:00 .. 22:00
const addH = (t: string, h: number) => { const m = toMin(t) + h * 60; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const key = (wd: number, p: number) => `${wd}:${p}`;
const LENS = [2, 3, 4, 5, 6];
const sel = "rounded-md border border-background-300 bg-white px-1.5 py-1 text-xs font-normal";

/** The trainer / room block for the Room and trainer step: free = free in every picked box. */
function blockOf(picked: string[], at: (k: string) => Slot | undefined, want: { t: string; r: string } = { t: "", r: "" }): ResBlock | null {
  const boxes = picked.map(at).filter((s): s is Slot => !!s);
  if (!boxes.length) return null;
  const join = (list: (s: Slot) => Res[]) => {
    const first = list(boxes[0]);
    return first.map((r) => {
      const busyAt = boxes.map((b) => list(b).find((x) => x.id === r.id)).find((x) => !x || !x.free);
      return { id: r.id, name: r.name, busy: busyAt ? 1 : 0, reason: busyAt ? busyAt.why ?? "Busy at a picked time" : null, current: false, linked: true, courseTrainer: true };
    });
  };
  const rooms = join((s) => s.rooms.filter((r) => r.kind !== "practical")), trainers = join((s) => s.trainers);
  // TAP-TO-ASSIGN: the trainer / room tapped on the grid is proposed when it is free in every picked box.
  const pref = <T extends { id: string; busy: number }>(l: T[], id: string) => (l.find((x) => x.id === id && !x.busy) ?? l.find((x) => !x.busy))?.id ?? null;
  return { classes: boxes.length, currentRoom: null, currentTrainer: null, proposedRoom: pref(rooms, want.r), proposedTrainer: pref(trainers, want.t),
    noCourseTrainer: !trainers.length, rooms, trainers, grid: true };
}

export default function NewBatchSlotGrid({ courseId, side, week, onChange, onStaff, disabled = false, from = "", testId = "new-batch-grid" }: {
  courseId: string; side: BatchSide; week: WeekRow[]; onChange: (next: WeekRow[]) => void; onStaff: (block: ResBlock | null) => void;
  disabled?: boolean; from?: string; testId?: string }) {
  const hours = useSideHours(courseId, side);
  const version = useDataVersion();
  // coming back to this step keeps the boxes picked before (the parent holds the week)
  const init = useMemo(() => {
    const lens = [...new Set(week.map((w) => (toMin(w.end) - toMin(w.start)) / 60))];
    if (!week.length || lens.length !== 1 || !LENS.includes(lens[0])) return null;
    const part = (t: string) => (toMin(t) < 12 * 60 ? 0 : toMin(t) < 17 * 60 ? 1 : 2);
    const st: string[] = PARTS.map((p) => p.start);
    for (const w of week) st[part(w.start)] = w.start;
    if (week.some((w) => st[part(w.start)] !== w.start)) return null;
    return { len: lens[0], starts: st, picked: week.map((w) => key(w.weekday, part(w.start))) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, when the grid opens
  }, []);
  const [len, setLen] = useState(init?.len ?? 4);
  const lenSet = useRef(!!init);
  useEffect(() => {
    // a class length that divides the week's hours (CoE 20 h = 5 boxes of 4 h)
    if (lenSet.current || hours == null) return;
    lenSet.current = true;
    setLen([4, 5, 3, 6, 2].find((h) => hours % h === 0) ?? 4);
  }, [hours]);
  const [starts, setStarts] = useState<string[]>(init?.starts ?? PARTS.map((p) => p.start));
  // TRAINER-ROOM-APART (owner 2026-12-13: "Trainer and room r separate don't connect with each other plz"): the trainer's days and the
  // room's days are tapped separately; a day is a class of the batch once it has both (one trainer and one room for the batch).
  const [tDays, setTDays] = useState<string[]>(init?.picked ?? []);
  const [rDays, setRDays] = useState<string[]>(init?.picked ?? []);
  const picked = useMemo(() => tDays.filter((k) => rDays.includes(k)), [tDays, rDays]);
  const union = useMemo(() => [...new Set([...tDays, ...rDays])], [tDays, rDays]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [again, setAgain] = useState(0);
  const [drawer, setDrawer] = useState<"" | "trainers" | "rooms">("");
  // RESOURCE-MATRIX: the part of the day shown, and the busy reason last tapped.
  const [part, setPart] = useState(0);
  // TAP-TO-ASSIGN (owner 2026-12-13: "Allow me to click trainer and room to assign plz not class"): the trainer and room tapped.
  const [want, setWant] = useState({ t: "", r: "" });
  const [why, setWhy] = useState("");
  const [byHand, setByHand] = useState(!!week.length && !init);

  useEffect(() => {
    let live = true;
    setChecking(true); setError("");
    const ask = DAYS.flatMap((_d, d) => starts.map((s) => ({ weekday: d + 1, start: s, end: addH(s, len) })));
    void supabase.rpc("course_slot_check", { p_course: courseId, p_from: from || null, p_slots: ask }).then(({ data, error: e }) => {
      if (!live) return;
      setChecking(false);
      if (e) { setError(friendlyDbError(e)); setAnswer(null); return; }
      setAnswer(data as Answer);
    });
    return () => { live = false; };
  }, [courseId, from, starts, len, again, version]);

  const at = useMemo(() => {
    const m = new Map<string, Slot>();
    for (const s of answer?.slots ?? []) { const p = starts.indexOf(s.start); if (p >= 0) m.set(key(s.weekday, p), s); }
    return (k: string) => m.get(k);
  }, [answer, starts]);

  // the picked boxes are the batch's week (theory classes; practical hours are booked on the batch's practical classes later)
  useEffect(() => {
    if (byHand) return;
    onChange(picked.map((k) => { const [wd, p] = k.split(":").map(Number); return { weekday: wd, start: starts[p], end: addH(starts[p], len), type: "theory" as const, roomId: "", trainerId: "" }; })
      .sort((a, b) => a.weekday - b.weekday || toMin(a.start) - toMin(b.start)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onChange is the parent's setter
  }, [picked, starts, len, byHand]);
  const block = useMemo(() => (byHand || !answer ? null : blockOf(picked, at, want)), [answer, picked, at, byHand, want]);
  useEffect(() => { onStaff(block); }, [block, onStaff]);

  const st = answer?.staff;
  const needs = st ? [
    ...(st.trainers ? [] : [{ k: "trainers" as const, text: "A trainer for this course", hint: "Course trainers: tick who teaches it." }]),
    ...(st.theoryRooms ? [] : [{ k: "rooms" as const, text: "A theory room", hint: "Course rooms › Theory: tick a room." }]),
    ...(st.practicalHours && !st.practicalRooms ? [{ k: "rooms" as const, text: "A practical room (its units have practical hours)", hint: "Course rooms › Practical: tick a room (a theory room can be used for both)." }] : []),
  ] : [];
  const total = picked.length * len;
  const overlap = starts.some((s, i) => i < 2 && toMin(addH(s, len)) > toMin(starts[i + 1]));
  const good = (s: Slot | undefined) => !!s && s.trainers.some((t) => t.free) && s.rooms.some((r) => r.kind !== "practical" && r.free);
  const closeDrawer = () => { setDrawer(""); setAgain((n) => n + 1); };
  const drawers = <>
    {drawer === "trainers" ? <CourseTrainersDrawer courseId={courseId} onClose={closeDrawer} onChanged={() => setAgain((n) => n + 1)} /> : null}
    {drawer === "rooms" ? <CourseRoomsDrawer courseId={courseId} onClose={closeDrawer} onChanged={() => setAgain((n) => n + 1)} /> : null}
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
      {[{ k: "trainers" as const, text: "Trainer", done: !!st?.trainers, who: names(first?.trainers), hint: needs.find((n) => n.k === "trainers")?.hint },
        { k: "rooms" as const, text: "Theory room", done: !!st?.theoryRooms, who: names(theoryRooms), hint: "Course rooms › Theory: tick a room." },
        ...(st?.practicalHours ? [{ k: "rooms" as const, text: "Practical room", done: !!st.practicalRooms, who: names(practicalRooms), hint: "Course rooms › Practical: tick a room (a theory room can be used for both)." }] : [])].map((x) =>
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
    <button type="button" onClick={() => { setByHand(false); setTDays([]); setRDays([]); }} disabled={disabled} className="text-xs font-semibold text-primary-700 hover:underline">
      <i className="ri-layout-grid-line mr-1" aria-hidden="true" />Pick on the week grid instead</button>
    <NewBatchWeek courseId={courseId} side={side} week={week} onChange={onChange} disabled={disabled} from={from} testId={`${testId}-table`} />
  </div>;

  const common = block ? { t: block.trainers.filter((t) => !t.busy), r: block.rooms.filter((r) => !r.busy) } : null;
  // step 2: the week grid
  return <div className="space-y-2" data-testid={testId}>
    <p className="text-xs text-foreground-600">Tap a trainer&rsquo;s green tick and a room&rsquo;s green tick for each class day; a day counts once it has both (free there for 12 weeks
      {answer.from ? ` from ${new Date(`${answer.from}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : ""}). Tap a red cross to see why it is busy.</p>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <label className="inline-flex items-center gap-1.5 font-semibold text-foreground-700">Class length
        <select value={len} disabled={disabled} onChange={(e) => { lenSet.current = true; setLen(Number(e.target.value)); }} className={sel} data-testid={`${testId}-len`}>
          {LENS.map((h) => <option key={h} value={h}>{h} h</option>)}</select></label>
      <button type="button" onClick={() => setDrawer("trainers")} className="inline-flex items-center gap-1 rounded-lg border border-background-300 bg-white px-2 py-1 font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800">
        <i className="ri-user-add-line" aria-hidden="true" />Course trainers</button>
      <button type="button" onClick={() => setDrawer("rooms")} className="inline-flex items-center gap-1 rounded-lg border border-background-300 bg-white px-2 py-1 font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800">
        <i className="ri-door-open-line" aria-hidden="true" />Course rooms</button>
      {checking ? <span className="text-foreground-500">Checking who is free…</span> : null}
      <span className={`ml-auto rounded-full px-2.5 py-0.5 font-bold ${hours != null && total === hours ? "bg-emerald-100 text-emerald-800" : hours != null && total > hours ? "bg-red-100 text-red-800" : "bg-background-100 text-foreground-800"}`} data-testid={`${testId}-hours`}>
        {total} h a week{hours != null ? ` of ${hours} h` : ""}</span>
    </div>
    {overlap ? <p className="text-xs font-semibold text-amber-800">Two parts of the day overlap with this class length: move a start time.</p> : null}
    {/* RESOURCE-MATRIX (owner 2026-12-13: "Still see these full view change it to this correct icons", with a Morning availability matrix:
        trainers and rooms as rows, M-S as columns, green tick / red cross): one part of the day at a time; the top row picks the days. */}
    <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Part of the day">
      {PARTS.map((pt, p) => { const n = union.filter((k) => k.endsWith(`:${p}`)).length; return <button key={pt.label} type="button" role="tab" aria-selected={part === p} onClick={() => { setPart(p); setWhy(""); }}
        data-testid={`${testId}-part`} className={`rounded-full border px-3 py-1 text-xs font-semibold ${part === p ? "border-primary-500 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-800 hover:bg-background-50"}`}>
        {pt.label}{n ? <span className={`ml-1 rounded-full px-1.5 ${part === p ? "bg-white/25" : "bg-emerald-100 text-emerald-800"}`}>{n}</span> : null}</button>; })}
      <label className="inline-flex items-center gap-1 text-xs font-semibold text-foreground-700">Time
        <select value={starts[part]} disabled={disabled} onChange={(e) => setStarts((x) => x.map((v, i) => (i === part ? e.target.value : v)))} className={sel} aria-label={`${PARTS[part].label} start`}>
          {TIMES.map((t) => <option key={t} value={t}>{clock(t)}–{clock(addH(t, len))}</option>)}</select></label>
    </div>
    {(() => {
      const slots = DAYS.map((_d, d) => at(key(d + 1, part)));
      const first = slots.find(Boolean);
      const trainers = first?.trainers ?? [], rooms = (first?.rooms ?? []).filter((r) => r.kind !== "practical");
      // rule-policy: technical tap-to-assign 2026-12-13 owner (TAP-TO-ASSIGN): tapping a free trainer / room picks that day with it; the database checks the save; no configurable value.
      // coming back to this step: the days are kept; the trainer / room shown are the ones free on all of them until one is tapped
      const chosenT = want.t || (tDays.length ? block?.proposedTrainer ?? "" : ""), chosenR = want.r || (rDays.length ? block?.proposedRoom ?? "" : "");
      const listOf = (kind: "t" | "r", k: string) => { const sl = at(k); return kind === "t" ? sl?.trainers ?? [] : (sl?.rooms ?? []).filter((x) => x.kind !== "practical"); };
      const tap = (kind: "t" | "r", id: string, d: number) => {
        const k = key(d + 1, part), days = kind === "t" ? tDays : rDays, setDays = kind === "t" ? setTDays : setRDays, cur = kind === "t" ? chosenT : chosenR;
        const noun = kind === "t" ? "trainer" : "room";
        setWhy("");
        if (days.includes(k) && cur === id) { setDays(days.filter((x) => x !== k)); return; }
        if (cur && cur !== id && days.length) {
          // one trainer and one room per batch: another one takes over every day already tapped, when it is free on all of them
          const busyOn = days.filter((x) => !listOf(kind, x).find((o) => o.id === id)?.free);
          if (busyOn.length) { setWhy(`One ${noun} per batch: ${listOf(kind, k).find((o) => o.id === id)?.name ?? "this one"} is busy on ${busyOn.map((x) => `${DAYS[Number(x.split(":")[0]) - 1]} ${PARTS[Number(x.split(":")[1])].label.toLowerCase()}`).join(", ")}. Drop those days first.`); return; }
        }
        setWant((w) => ({ ...w, [kind]: id }));
        if (!days.includes(k)) {
          if (!union.includes(k) && hours != null && (union.length + 1) * len > hours) { setWhy(`The week is full (${hours} h): drop a day first.`); return; }
          setDays([...days, k]);
        }
      };
      const cell = (r: Res | undefined, name: string, d: number, kind: "t" | "r") => {
        const k = key(d + 1, part), on = picked.includes(k), mine = (kind === "t" ? tDays : rDays).includes(k);
        if (!r) return <td key={d} className="p-0.5"><span className="flex h-9 items-center justify-center rounded-md bg-background-100 text-foreground-400">·</span></td>;
        const chosen = mine && (kind === "t" ? chosenT : chosenR) === r.id;
        if (!r.free) return <td key={d} className={`p-0.5 ${on ? "bg-emerald-50" : ""}`}><button type="button" onClick={() => setWhy(`${name}, ${DAYS[d]}: ${r.why ?? "busy"}`)} title={r.why ?? "Busy"}
          aria-label={`${name} ${DAYS[d]} busy`} data-testid={`${testId}-cell`} className="flex h-9 w-full items-center justify-center rounded-md bg-red-600 text-base font-bold text-white">
          <i className="ri-close-line" aria-hidden="true" /></button></td>;
        return <td key={d} className={`p-0.5 ${on ? "bg-emerald-50" : ""}`}><button type="button" disabled={disabled} onClick={() => tap(kind, r.id, d)} aria-pressed={chosen}
          title={chosen ? `${name} picked for ${DAYS[d]}: tap to drop` : `Tap to pick ${name} on ${DAYS[d]}`} aria-label={`${name} ${DAYS[d]} ${chosen ? "picked" : "free"}`} data-testid={`${testId}-cell`}
          className={`flex h-9 w-full items-center justify-center rounded-md text-base font-bold ${chosen ? "bg-primary-600 text-white ring-2 ring-primary-300 ring-offset-1" : "bg-emerald-600 text-white hover:bg-emerald-700"}`}>
          <i className={chosen ? "ri-checkbox-circle-fill" : "ri-check-line"} aria-hidden="true" /></button></td>;
      };
      const nameOf = (l: Res[], id: string) => l.find((x) => x.id === id)?.name ?? "";
      return <div className="overflow-x-auto rounded-lg border border-background-200 bg-white p-2">
        <table className="w-full min-w-[320px] table-fixed border-separate border-spacing-0 text-xs">
          <colgroup><col className="w-24 sm:w-36" />{DAYS.map((d) => <col key={d} />)}</colgroup>
          <thead><tr><th className="pb-1 text-left font-semibold text-foreground-500">{PARTS[part].label}</th>
            {DAYS.map((d, i) => { const k = key(i + 1, part), on = picked.includes(k), half = !on && union.includes(k); return <th key={d} className={`pb-1 text-center font-semibold ${on ? "rounded-t-md bg-emerald-50 text-emerald-800" : half ? "text-amber-700" : "text-foreground-500"}`} title={half ? (tDays.includes(k) ? "Needs a room" : "Needs a trainer") : undefined}>{d.slice(0, 1)}<span className="hidden sm:inline">{d.slice(1)}</span>{on ? <i className="ri-check-line block text-emerald-700" aria-hidden="true" /> : half ? <i className="ri-error-warning-line block text-amber-600" aria-hidden="true" /> : null}</th>; })}</tr>
            </thead>
          <tbody>
            <tr><td colSpan={8} className="pt-2"><span className="block rounded bg-background-100 px-2 py-1 font-semibold text-foreground-800">Trainers</span></td></tr>
            {trainers.length ? trainers.map((t) => <tr key={`t${t.id}`}><th className="truncate py-0.5 pr-1 text-left font-medium text-foreground-900" title={t.name}>{t.name}</th>
              {DAYS.map((_d, d) => cell(slots[d]?.trainers.find((x) => x.id === t.id), t.name, d, "t"))}</tr>)
              : <tr><td colSpan={8} className="px-2 py-1 text-foreground-500">{checking ? "Checking…" : "No trainer"}</td></tr>}
            <tr><td colSpan={8} className="pt-2"><span className="block rounded bg-background-100 px-2 py-1 font-semibold text-foreground-800">Rooms</span></td></tr>
            {rooms.length ? rooms.map((r) => <tr key={`r${r.id}`}><th className="truncate py-0.5 pr-1 text-left font-medium text-foreground-900" title={r.name}>{r.name}</th>
              {DAYS.map((_d, d) => cell(slots[d]?.rooms.find((x) => x.id === r.id), r.name, d, "r"))}</tr>)
              : <tr><td colSpan={8} className="px-2 py-1 text-foreground-500">{checking ? "Checking…" : "No theory room"}</td></tr>}
          </tbody>
        </table>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground-600">
          <span><i className="ri-check-line rounded bg-emerald-600 px-0.5 text-white" aria-hidden="true" /> free: tap to pick</span>
          <span><i className="ri-checkbox-circle-fill rounded bg-primary-600 px-0.5 text-white" aria-hidden="true" /> picked (tap again to drop)</span>
          <span><i className="ri-close-line rounded bg-red-600 px-0.5 text-white" aria-hidden="true" /> busy (tap to see why)</span></p>
        {union.filter((k) => !picked.includes(k)).length ? <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-950" data-testid={`${testId}-half`}>
          {union.filter((k) => !picked.includes(k)).map((k) => { const [wd, p] = k.split(":").map(Number); return `${DAYS[wd - 1]} ${PARTS[p].label.toLowerCase()} needs a ${tDays.includes(k) ? "room" : "trainer"}`; }).join(" · ")}: tap one in its column.</p> : null}
        {picked.length ? <p className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-xs text-emerald-900" data-testid={`${testId}-picked`}>
          <b>{PARTS.map((pt, p) => { const ds = DAYS.filter((_d, d) => picked.includes(key(d + 1, p))); return ds.length ? `${pt.label}: ${ds.join(", ")}` : ""; }).filter(Boolean).join(" · ")}</b>
          {chosenT ? <> · Trainer <b>{nameOf(trainers, chosenT)}</b></> : null}{chosenR ? <> · Room <b>{nameOf(rooms, chosenR)}</b></> : null}</p> : null}
        {why ? <p className="mt-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-800" data-testid={`${testId}-why`}>{why}</p> : null}
      </div>;
    })()}
    {error ? <p role="alert" className="text-xs font-semibold text-red-700">{error}</p> : null}
    {common && !(common.t.length && common.r.length) ? <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-testid={`${testId}-common`}>
      No {common.t.length ? "theory room" : common.r.length ? "trainer" : "trainer or theory room"} of the course is free on every picked day: pick other days, or add one (Course trainers / Course rooms).</p>
 : null}
    {hours != null && total !== hours ? <p className="text-xs text-foreground-600">Pick days with a trainer and a room adding up to {hours} h a week.</p> : null}
    <button type="button" onClick={() => setByHand(true)} disabled={disabled} className="text-xs font-semibold text-primary-700 hover:underline" data-testid={`${testId}-by-hand`}>
      <i className="ri-edit-line mr-1" aria-hidden="true" />Type the times instead (other lengths or times)</button>
    {drawers}
  </div>;
}

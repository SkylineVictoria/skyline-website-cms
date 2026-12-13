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
function blockOf(picked: string[], at: (k: string) => Slot | undefined): ResBlock | null {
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
  return { classes: boxes.length, currentRoom: null, currentTrainer: null, proposedRoom: rooms.find((r) => !r.busy)?.id ?? null, proposedTrainer: trainers.find((t) => !t.busy)?.id ?? null,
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
  const [picked, setPicked] = useState<string[]>(init?.picked ?? []);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [again, setAgain] = useState(0);
  const [drawer, setDrawer] = useState<"" | "trainers" | "rooms">("");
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
  const block = useMemo(() => (byHand || !answer ? null : blockOf(picked, at)), [answer, picked, at, byHand]);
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
  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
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
    <button type="button" onClick={() => { setByHand(false); setPicked([]); }} disabled={disabled} className="text-xs font-semibold text-primary-700 hover:underline">
      <i className="ri-layout-grid-line mr-1" aria-hidden="true" />Pick on the week grid instead</button>
    <NewBatchWeek courseId={courseId} side={side} week={week} onChange={onChange} disabled={disabled} from={from} testId={`${testId}-table`} />
  </div>;

  const common = block ? { t: block.trainers.filter((t) => !t.busy), r: block.rooms.filter((r) => !r.busy) } : null;
  // step 2: the week grid
  return <div className="space-y-2" data-testid={testId}>
    <p className="text-xs text-foreground-600">Click the boxes the batch should use: <span className="font-semibold text-emerald-800">green</span> = a course trainer and a theory room are free there for 12 weeks
      {answer.from ? ` from ${new Date(`${answer.from}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : ""}, grey = busy (with why).</p>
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
    <div className="overflow-x-auto"><table className="w-full min-w-[760px] table-fixed border-separate border-spacing-1 text-xs">
      <thead><tr><th className="w-24" />{DAYS.map((d) => <th key={d} className="py-1 text-center font-semibold uppercase tracking-wide text-foreground-500">{d}</th>)}</tr></thead>
      <tbody>{PARTS.map((part, p) => <tr key={part.label}>
        <th className="align-top text-left font-semibold text-foreground-800">{part.label}
          <select value={starts[p]} disabled={disabled} onChange={(e) => setStarts((s) => s.map((x, i) => (i === p ? e.target.value : x)))} className={`${sel} mt-1 block w-full`} aria-label={`${part.label} start`}>
            {TIMES.map((t) => <option key={t} value={t}>{clock(t)}–{clock(addH(t, len))}</option>)}</select></th>
        {DAYS.map((_d, d) => {
          const k = key(d + 1, p), s = at(k), on = picked.includes(k), ok = good(s), capped = !on && hours != null && (picked.length + 1) * len > hours;
          const rooms = s?.rooms.filter((r) => r.kind !== "practical") ?? [];
          const line = (r: Res, kind: "trainer" | "room") => <li key={`${kind}${r.id}`} className="flex items-start gap-1">
            <i className={`${kind === "trainer" ? "ri-user-star-line" : "ri-door-open-line"} mt-px text-foreground-500`} aria-hidden="true" />
            <span className="min-w-0 flex-1"><span className={`float-right ml-1 rounded px-1 text-[9px] font-bold uppercase ${r.free ? "bg-emerald-600 text-white" : "bg-background-300 text-foreground-700"}`}>{r.free ? "Free" : "Busy"}</span>
              <span className="font-semibold">{r.name}</span>
              {!r.free ? <span className="block text-[10px] leading-tight text-foreground-500">{r.why ?? ""}</span> : null}</span></li>;
          return <td key={d} className="align-top">
            <button type="button" onClick={() => toggle(k)} disabled={disabled || !s || (!ok && !on) || capped} aria-pressed={on} data-testid={`${testId}-box`}
              className={`flex min-h-24 w-full flex-col gap-1 rounded-lg border p-1.5 text-left text-[11px] transition ${!s ? "border-background-200 bg-background-50"
                : on ? (ok ? "border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500" : "border-amber-400 bg-amber-50 ring-2 ring-amber-300")
                : capped ? "cursor-not-allowed border-background-200 bg-background-50 opacity-50" : ok ? "border-emerald-300 bg-white hover:border-emerald-500" : "cursor-not-allowed border-background-200 bg-background-50 text-foreground-500"}`}>
              <span className="flex items-center justify-between gap-1">
                <b className="text-foreground-900">{clock(starts[p])}–{clock(addH(starts[p], len))}</b>
                {on ? <span className={`rounded px-1 text-[10px] font-bold text-white ${ok ? "bg-emerald-600" : "bg-amber-600"}`}>Picked</span>
                  : capped ? <span className="rounded bg-background-200 px-1 text-[10px] font-bold text-foreground-600">Week full</span>
                  : s ? <span className={`rounded px-1 text-[10px] font-bold ${ok ? "bg-emerald-100 text-emerald-800" : "bg-background-200 text-foreground-600"}`}>{ok ? "Free" : "Not free"}</span> : null}
              </span>
              {!s ? <span className="text-[10px] text-foreground-400">{checking ? "Checking…" : "Not checked yet"}</span>
                : <ul className="space-y-0.5 text-foreground-800">{s.trainers.map((t) => line(t, "trainer"))}{rooms.map((r) => line(r, "room"))}</ul>}
              {on && s && !ok ? <span className="mt-auto font-semibold text-amber-800">Busy now: click to drop</span> : null}
            </button></td>;
        })}
      </tr>)}</tbody>
    </table></div>
    {error ? <p role="alert" className="text-xs font-semibold text-red-700">{error}</p> : null}
    {common ? <p className={`rounded-lg border px-3 py-2 text-xs ${common.t.length && common.r.length ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-300 bg-amber-50 text-amber-950"}`} data-testid={`${testId}-common`}>
      {common.t.length && common.r.length ? <>Free in every picked box: <b>{common.t[0].name}</b> and <b>{common.r[0].name}</b> (picked for the batch in the Room and trainer step; you can change them there).</>
        : <>No {common.t.length ? "theory room" : common.r.length ? "trainer" : "trainer or theory room"} of the course is free in every picked box: pick other boxes, or add one (Course trainers / Course rooms).</>}</p> : null}
    {hours != null && total !== hours ? <p className="text-xs text-foreground-600">Pick boxes adding up to {hours} h a week.</p> : null}
    <button type="button" onClick={() => setByHand(true)} disabled={disabled} className="text-xs font-semibold text-primary-700 hover:underline" data-testid={`${testId}-by-hand`}>
      <i className="ri-edit-line mr-1" aria-hidden="true" />Type the times instead (other lengths or times)</button>
    {drawers}
  </div>;
}

// BATCH-RESCHEDULE (owner, 2026-12-13/14: "need easy way to reschedule", "Cancel is not allowed only reschedule", "build calendar on Cohorts
// and timetable"): a batch's classes as a month Calendar or a List, a tap sheet (Move / Swap trainer / room / From here on) and one Reschedule
// drawer (this class only / from this class on / shift the whole batch). Used by the batch drawer, the Cohorts batch view and the Timetable.
// rule-policy: technical batch-reschedule 2026-12-14 owner (BATCH-RESCHEDULE): shared calendar and Reschedule drawer; the database checks and refuses. No configurable value.
import { courseTrainersList } from "@/pages/admin/lib/courseTrainers";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useRoomsStaff } from "@/pages/admin/lib/roomsStaff";
import { Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { useDataChanged } from "@/lib/liveData";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import BatchResourcesDialog from "@/pages/admin/lms/BatchResourcesDialog";
import type { BatchClass, BatchView } from "@/pages/admin/lms/BatchDrawer";

import type { Pick } from "@/pages/admin/lib/roomsStaff";
import { InheritSign } from "@/components/ui/InheritSign";
import { sign } from "@/components/ui/inheritSigns";
import SearchableSelect from "@/components/ui/SearchableSelect";
export type { Pick };
type Saved = { saved: boolean; warnings: string[] };
const fmt = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "—");
const short = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const hm = (t: string | null | undefined) => (t ?? "").slice(0, 5);
const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const inp = "mt-1 w-full min-w-0 rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";
const btn = "inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-foreground-800 hover:bg-background-50 disabled:opacity-50";
const primary = "inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50";
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export function OverrideBox({ warnings, override, setOverride }: { warnings: string[]; override: boolean; setOverride: (v: boolean) => void }) {
  if (!warnings.length) return null;
  return <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950" role="status" data-testid="bd-warnings">
    <p className="font-semibold"><i className="ri-alert-line mr-1" aria-hidden="true" />{warnings.length} clash{warnings.length === 1 ? "" : "es"}</p>
    <ul className="mt-1 list-disc space-y-0.5 pl-4">{warnings.slice(0, 12).map((w, i) => <li key={i} className="break-words">{w}</li>)}</ul>
    {warnings.length > 12 ? <p className="mt-1">…and {warnings.length - 12} more.</p> : null}
    <label className="mt-2 flex items-start gap-2 font-semibold"><input type="checkbox" className="mt-0.5" checked={override} onChange={(e) => setOverride(e.target.checked)} data-testid="bd-override" />
      Override: save anyway (logged with your reason; shown under Needs attention)</label>
  </div>;
}

// BATCH-RESCHEDULE (owner, 2026-12-13: "need easy way to reschedule"; mockup approved: Calendar and List, one Reschedule drawer).
// rule-policy: technical batch-reschedule 2026-12-13 owner (BATCH-RESCHEDULE): Calendar / List of the batch's classes, tap or drag a class, one Reschedule drawer (this class only / from this class on / shift the whole batch); the database checks and refuses. No configurable value.
const isoDow = (d: string) => { const x = new Date(`${d}T00:00:00Z`).getUTCDay(); return x === 0 ? 7 : x; };
const dayShort = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const clk = (t: string | null | undefined, ampm = true) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${ampm ? (h < 12 ? "am" : "pm") : ""}`; };
const initials = (n: string | null) => (n ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
export type Scope = "once" | "from" | "shift";

/** The small tags on a class: where it was moved from, a swapped room / trainer. */
export function ClassTags({ c }: { c: BatchClass }) {
  const sw = c.tag?.swapped;
  return <>
    {c.tag?.movedFrom ? <span className="ml-1.5 inline-block whitespace-nowrap rounded-full bg-violet-100 px-1.5 text-[11px] font-semibold text-violet-800" data-testid="bd-tag-moved">Moved from {dayShort(c.tag.movedFrom)}</span> : null}
    {/* // rule-policy: technical prereq-backup-hours 2026-12-14 owner (PREREQ-BACKUP-HOURS): a backup class is tagged with the holiday it makes up for; display only, no configurable value. */}
    {typeof c.tag?.backup === "string" ? <span className="ml-1.5 inline-block rounded-full bg-emerald-100 px-1.5 text-[11px] font-semibold text-emerald-800" data-testid="bd-tag-backup">Backup{c.tag.backup ? ` · ${c.tag.backup}` : ""}</span> : null}
    {sw ? <span className="ml-1.5 inline-block whitespace-nowrap rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900" data-testid="bd-tag-swapped">{sw === "room" ? "Room swapped" : sw === "trainer" ? "Trainer swapped" : "Room and trainer swapped"}</span> : null}
  </>;
}

/** Month calendar of the batch's coming classes: tap a class for its actions, drag it to another day to move it. */
export function ClassMonth({ classes, type, today, can, picked, onPick, onDropDay, onDay, target, hint, dayExtra, onRange }: { classes: BatchClass[]; type: string; today: string; can: boolean; picked: string | null;
  onPick: (c: BatchClass) => void; onDropDay: (c: BatchClass, date: string) => void;
  /** MONTH-AVAILABILITY: more under a day (who is free), and the dates the month shows (first and last cell). */
  dayExtra?: (date: string) => ReactNode; onRange?: (from: string, to: string) => void;
  /** RESCHEDULE-CALENDAR: a tap on a day (not on a class) picks it as the new date; target = the new date picked (shown on the calendar). */
  onDay?: (date: string) => void; target?: string | null; hint?: string }) {
  const months = useMemo(() => [...new Set(classes.map((c) => c.date.slice(0, 7)))].sort(), [classes]);
  const [mi, setMi] = useState(() => { const f = classes.find((c) => c.id === picked)?.date.slice(0, 7); const k = f ? [...new Set(classes.map((c) => c.date.slice(0, 7)))].sort().indexOf(f) : 0; return Math.max(0, k); });
  const [over, setOver] = useState<string | null>(null);
  const i = Math.min(mi, Math.max(0, months.length - 1));
  const ym = months[i] ?? today.slice(0, 7);
  const first = `${ym}-01`; const gridStart = addDays(first, 1 - isoDow(first));
  const lastDay = addDays(addDays(first, 32).slice(0, 7) + "-01", -1); const gridEnd = addDays(lastDay, 7 - isoDow(lastDay));
  const days: string[] = []; for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) days.push(d);
  useEffect(() => { onRange?.(gridStart, gridEnd); }, [gridStart, gridEnd]); // eslint-disable-line react-hooks/exhaustive-deps -- tells the parent when the month changes
  const byDay = new Map<string, BatchClass[]>(); for (const c of classes) byDay.set(c.date, [...(byDay.get(c.date) ?? []), c]);
  const label = new Date(`${first}T00:00:00`).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
  const inMonthCount = classes.filter((c) => c.date.startsWith(ym)).length;
  const dot = (cl: string, t: string) => <span className="inline-flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${cl}`} aria-hidden="true" />{t}</span>;
  return <div className="rounded-xl border border-background-200 bg-white p-2.5 shadow-sm sm:p-3" data-testid="bd-class-month">
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1"><p className="text-base font-semibold text-foreground-950">{label}</p>
        <p className="text-[11px] text-foreground-500">{inMonthCount} class{inMonthCount === 1 ? "" : "es"} this month</p></div>
      <button type="button" className="h-8 w-8 rounded-full border border-background-200 text-foreground-700 hover:bg-background-50 disabled:opacity-30" disabled={i === 0} onClick={() => setMi(i - 1)} aria-label="Previous month"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
      <button type="button" className="h-8 w-8 rounded-full border border-background-200 text-foreground-700 hover:bg-background-50 disabled:opacity-30" disabled={i >= months.length - 1} onClick={() => setMi(i + 1)} aria-label="Next month"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
    </div>
    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-foreground-600">
      {dot(type === "prerequisite" ? "bg-primary-500" : "bg-green-500", type === "prerequisite" ? "PreReq class" : "Class")}{dot("bg-violet-500", "Moved")}{dot("bg-amber-500", "Needs room / trainer")}{dot("bg-foreground-300", "Held")}
    </div>
    <div className="mt-2 grid grid-cols-7 gap-1">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, k) => <p key={d} className={`pb-0.5 text-center text-[10px] font-semibold uppercase tracking-wide ${k > 4 ? "text-foreground-400" : "text-foreground-500"}`}>{d.slice(0, 1)}<span className="hidden sm:inline">{d.slice(1)}</span></p>)}
      {days.map((d) => { const cs = byDay.get(d) ?? []; const inMonth = d.startsWith(ym); const canDrop = can && d >= today; const wknd = isoDow(d) > 5;
        return <div key={d} className={`flex min-h-[4.25rem] min-w-0 flex-col rounded-lg border p-1 transition-colors ${over === d ? "border-violet-400 bg-violet-50" : cs.length ? "border-background-200 bg-white" : wknd ? "border-transparent bg-background-50" : "border-background-100 bg-background-50/60"} ${inMonth ? "" : "opacity-40"}`}
          onDragOver={canDrop ? (e) => { e.preventDefault(); setOver(d); } : undefined} onDragLeave={() => setOver((o) => (o === d ? null : o))}
          onDrop={canDrop ? (e) => { e.preventDefault(); setOver(null); const c = classes.find((x) => x.id === e.dataTransfer.getData("text/plain")); if (c && c.date !== d) onDropDay(c, d); } : undefined}
          onClick={onDay && canDrop ? () => onDay(d) : undefined} role={onDay && canDrop ? "button" : undefined}>
          <span className={`mb-0.5 inline-flex h-5 w-5 items-center justify-center self-start rounded-full text-[10px] font-semibold ${d === today ? "bg-primary-600 text-white" : "text-foreground-700"}`}>{Number(d.slice(8))}</span>
          {cs.map((c) => { const needs = !c.soft && (!c.roomId || !c.trainerId);
            const look = c.hold ? "border-foreground-300 bg-background-100 text-foreground-500" : c.tag?.movedFrom ? "border-violet-500 bg-violet-50 text-violet-800" : needs ? "border-amber-500 bg-amber-50 text-amber-900"
              : type === "prerequisite" ? "border-primary-500 bg-primary-50 text-primary-800" : "border-green-500 bg-green-50 text-green-900";
            return <button key={c.id} type="button" draggable={can} onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)} onClick={(e) => { e.stopPropagation(); onPick(c); }} data-testid="bd-month-class"
              title={`${fmt(c.date)} ${hm(c.start)}–${hm(c.end)} · ${c.unit ?? ""} · ${c.trainer ?? "No trainer"} · ${c.room ?? "No room"}`}
              className={`mt-0.5 block w-full min-w-0 rounded border-l-[3px] px-1 py-0.5 text-left leading-tight shadow-sm ${look} ${picked === c.id ? "ring-2 ring-primary-600 ring-offset-1" : ""}`}>
              <span className="block truncate text-[10px] font-semibold">{clk(c.start, false)}–{clk(c.end, false)}</span>
              <span className="block truncate text-[9px] opacity-80">{initials(c.trainer) || "—"}</span></button>; })}
          {dayExtra && inMonth ? dayExtra(d) : null}
          {target === d ? <span className="mt-0.5 block rounded border border-dashed border-primary-500 bg-primary-50 px-1 py-0.5 text-center text-[10px] font-semibold text-primary-800">New date</span> : null}
        </div>; })}
    </div>
    <p className="mt-2 text-[11px] text-foreground-500">{hint ?? (can ? "Tap a class for its actions, or drag it to another day." : "Tap a class to see it.")}</p>
  </div>;
}

/** One Reschedule drawer: this class only, from this class on, or shift the whole batch. */
// RESCHEDULE-FREE-CALENDAR (owner 2026-12-15: "show calender view with tick correct or not available so it can be easily moved. This Class only
// show date view calender with available and From this class on weekly. Shift whole batch need to be removed"): the drawer reads the
// class's free slots from the database (class_reschedule_slots: the save's own checks) and shows them: This class only = a month of days,
// ✓ free (green: free at its own time, light: free at other times), ✕ not available; From this class on = a weekly grid of weekday x
// Morning / Afternoon / Evening with the weeks free. Shift the whole batch is gone from here.
// rule-policy: technical reschedule-free-calendar 2026-12-15 owner (RESCHEDULE-FREE-CALENDAR): free days / weekly slots come from class_reschedule_slots; no configurable value.
type FreeSlot = { date: string; start: string; end: string; rooms: string[]; trainers: string[] };
const blkOfT = (t: string) => { const h = Number(t.slice(0, 2)); return h < 12 ? 0 : h < 17 ? 1 : 2; };
const BLK_NAMES = ["Morning", "Afternoon", "Evening"];
const mondayOf = (d: string) => addDays(d.slice(0, 10), 1 - isoDow(d.slice(0, 10)));
const common = (lists: string[][]) => lists.length ? lists.reduce((a, l) => a.filter((x) => l.includes(x))) : [];

export function RescheduleDrawer({ batch, cls, scope: scope0, date0, rooms, staff, onClose, onDone }: { batch: BatchView; cls: BatchClass; scope: Scope; date0?: string;
  rooms: Pick[]; staff: Pick[]; onClose: () => void; onDone: (m: string) => void; onFromHere?: (sessionId: string) => void }) {
  const [scope, setScope] = useState<"once" | "from">(scope0 === "from" ? "from" : "once");
  const own = { date: cls.date.slice(0, 10), start: hm(cls.start), end: hm(cls.end), room: cls.roomId ?? "", trainer: cls.trainerId ?? "" };
  const [date, setDate] = useState(date0 ?? own.date);
  const [start, setStart] = useState(own.start); const [end, setEnd] = useState(own.end);
  const [room, setRoom] = useState(own.room); const [trainer, setTrainer] = useState(own.trainer);
  // OWN-PAIR-MONTH (owner 2026-12-15: "dont show whatever is not scheduled and this view is pure clutter show me like correct screen"): the
  // drawer is a month like the batch's Month view, with only the class's own trainer and room as badges per day, green Free / red Busy at
  // the block picked (its own first); tap a day with both free to move the class there. From this class on: the weekdays the same way.
  // rule-policy: technical own-pair-month 2026-12-15 owner (OWN-PAIR-MONTH): display of class_reschedule_free; the save's own checks decide; no configurable value.
  const [ym, setYm] = useState((date0 ?? own.date).slice(0, 7));
  const [wd, setWd] = useState(0); const [blk, setBlk] = useState(-1);
  // RESCHEDULE-BLOCKS (owner 2026-12-15: "its not right"): the class's own unit dates (from tomorrow) are the window; the free Morning /
  // Afternoon / Evening blocks are read for the month shown (This class only) or 62 days from the class (From this class on), from
  // class_reschedule_free (class_reschedule_slots' checks at 9am, 1pm, 5pm).
  const unitOf = batch.units.find((u) => u.id === cls.unitBatchId) ?? null;
  const tomorrow = addDays(batch.today, 1);
  const win = useMemo(() => { const f = unitOf?.start ?? addDays(own.date, -28), t = unitOf?.end ?? addDays(own.date, 28);
    return { from: f > tomorrow ? f : tomorrow, to: t }; }, [unitOf?.start, unitOf?.end, own.date, tomorrow]);
  const mFirst = `${ym}-01`, mStart = addDays(mFirst, 1 - isoDow(mFirst)), mLast = addDays(addDays(mFirst, 32).slice(0, 7) + "-01", -1), mEnd = addDays(mLast, 7 - isoDow(mLast));
  const q = scope === "once"
    ? { from: mStart > win.from ? mStart : win.from, to: mEnd < win.to ? mEnd : win.to }
    : { from: own.date > tomorrow ? own.date : tomorrow, to: addDays(own.date > tomorrow ? own.date : tomorrow, 61) };
  const [slots, setSlots] = useState<FreeSlot[] | null>(null);
  useEffect(() => {
    let live = true; setSlots(null);
    if (q.to < q.from) { setSlots([]); return; }
    void supabase.rpc("class_reschedule_free", { p_session: cls.id, p_from: q.from, p_to: q.to }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setSlots([]); return; }
      setSlots(((data ?? {}) as { slots?: FreeSlot[] }).slots ?? []);
    });
    return () => { live = false; };
  }, [cls.id, q.from, q.to]);
  const [reason, setReason] = useState(""); const [notify, setNotify] = useState(true);
  const [warn, setWarn] = useState<string[] | null>(null); const [override, setOverride] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const byDate = useMemo(() => { const m = new Map<string, FreeSlot[]>(); for (const s of slots ?? []) { const d = s.date.slice(0, 10); m.set(d, [...(m.get(d) ?? []), s]); } return m; }, [slots]);
  const daySlots = byDate.get(date) ?? [];
  const slot = daySlots.find((s) => s.start === start) ?? null;
  // a day / start picked: keep the class's own room and trainer when free then, else the first free one
  // SAME-PAIR-CALENDAR (owner 2026-12-15: "ask for same trainor and room view with availability so its easy to reschedule"): each day of the
  // month shows Morning / Afternoon / Evening: green = its own trainer and room are both free then, light = free only with another trainer
  // or room, ✕ = not available; one tap picks the day and block and keeps its trainer and room; the lists show only when needed.
  // rule-policy: technical same-pair-calendar 2026-12-15 owner (SAME-PAIR-CALENDAR): display of class_reschedule_free; no configurable value.
  // the other side of a pick: its own when free, else the one already picked when free, else the first free one
  const otherOf = (k: "r" | "t", ids: string[]) => { const ownId = k === "r" ? own.room : own.trainer, cur = k === "r" ? room : trainer;
    if (ownId && ids.includes(ownId)) return ownId; if (cur && ids.includes(cur)) return cur; return ids[0] ?? ""; };
  const [other, setOther] = useState(false);
  // ASK-TRAINER-FIRST (owner 2026-12-15: "this class only looks good make from this class on should be same but it must ask same trainer or
  // different"): both choices first ask Same trainer or a Different one (picked from the staff list); the month then shows green where that
  // trainer and the class's room are free (From this class on: free every week of that weekday and time). The room stays the class's own.
  // rule-policy: technical ask-trainer-first 2026-12-15 owner (ASK-TRAINER-FIRST): display of class_reschedule_free; the save's own checks decide; no configurable value.
  const [trMode, setTrMode] = useState<"" | "same" | "diff">(""); const [tPick, setTPick] = useState("");
  // COURSE-TRAINERS-ONLY-PICK (owner 2026-12-15: "give me only trainer who are assign to this course only"): Different lists the course's
  // confirmed trainers (course_trainers_list), not every staff member.
  // rule-policy: technical course-trainers-only-pick 2026-12-15 owner (COURSE-TRAINERS-ONLY-PICK): display of course_trainers_list; no configurable value.
  const [courseTr, setCourseTr] = useState<{ staffId: string; name: string }[] | null>(null);
  useEffect(() => { let live = true; if (!batch.courseId) { setCourseTr([]); return; }
    // rule-policy: technical course-trainers-only-pick 2026-12-15 owner (COURSE-TRAINERS-ONLY-PICK): display; no configurable value.
    void courseTrainersList(batch.courseId).then((l) => { if (live) setCourseTr(l.filter((t) => t.status === "confirmed")); }, () => { if (live) setCourseTr([]); });
    return () => { live = false; }; }, [batch.courseId]);
  const tWant = trMode === "same" ? own.trainer : trMode === "diff" ? tPick : "";
  const trReady = trMode === "same" || (trMode === "diff" && !!tPick);
  const pickBlock = (d: string, x: FreeSlot) => { setDate(d); setStart(x.start); setEnd(x.end);
    setRoom(otherOf("r", x.rooms)); setTrainer(tWant || otherOf("t", x.trainers)); setOther(false); };
  // weekly: per weekday and block, the dates free (a start free on that date) out of that weekday's dates in the window
  const wdDates = useMemo(() => { const m = new Map<number, string[]>();
    for (let d = q.from; d <= q.to; d = addDays(d, 1)) { const k = isoDow(d); m.set(k, [...(m.get(k) ?? []), d]); } return m;
  }, [q.from, q.to]);
  // a weekday + block from this class on: the block's start on every date of that weekday read, the rooms / trainers free on all of them
  const weeklyAt = (w: number, b: number) => { const l = (slots ?? []).filter((x) => isoDow(x.date.slice(0, 10)) === w && blkOfT(x.start) === b && x.date.slice(0, 10) >= own.date);
    if (!l.length) return null;
    return { start: l[0].start, end: l[0].end, weeks: l.length, all: (wdDates.get(w) ?? []).length, rooms: common(l.map((x) => x.rooms)), trainers: common(l.map((x) => x.trainers)), list: l,
      roomWeeks: l.filter((x) => !own.room || x.rooms.includes(own.room)).length, trWeeks: l.filter((x) => !tWant || x.trainers.includes(tWant)).length }; };
  const wSel = wd && blk >= 0 ? weeklyAt(wd, blk) : null;
  const pickWeekly = (s: NonNullable<ReturnType<typeof weeklyAt>>) => { setStart(s.start); setEnd(s.end);
    setRoom(otherOf("r", s.rooms)); setTrainer(tWant || otherOf("t", s.trainers)); };
  const switchScope = (x: "once" | "from") => { setScope(x); setStart(own.start); setEnd(own.end); setRoom(own.room); setTrainer(own.trainer); setDate(own.date); setWd(0); setBlk(-1); setOther(false); setYm(own.date.slice(0, 7)); };
  const pickTr = (m: "same" | "diff", t = "") => { setTrMode(m); setTPick(t); setStart(own.start); setEnd(own.end); setRoom(own.room); setTrainer(own.trainer); setDate(own.date); setWd(0); setBlk(-1); };
  const changedOnce = scope === "once" && (date !== own.date || start !== own.start || room !== own.room || trainer !== own.trainer);
  useEffect(() => { setWarn(null); setOverride(false); setError(""); }, [scope, date, start, end, room, trainer]);
  useEffect(() => {
    if (scope !== "once" || !changedOnce || !date || !start || !end) return;
    let live = true;
    const t = window.setTimeout(async () => {
      const { data, error: e } = await supabase.rpc("batch_class_edit", { p_session: cls.id, p_date: date, p_start: start, p_end: end, p_room: room || null, p_trainer: trainer || null, p_reason: null, p_override: false, p_preview: true, p_notify: false });
      if (!live) return;
      if (e) { setError(e.message); return; }
      setWarn((data as Saved).warnings ?? []);
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs as the fields change
  }, [scope, date, start, end, room, trainer, cls.id]);
  const save = async () => {
    setBusy(true); setError("");
    if (scope === "from") {
      const res = await supabase.rpc("class_reschedule_submit", { p_kind: "from_here", p_data: { sessionId: cls.id, weekday: wd, start, roomId: room, trainerId: trainer, reason: reason.trim(), note: null } });
      setBusy(false);
      if (res.error) { setError(res.error.message); return; }
      const r = (res.data ?? {}) as { requested?: boolean; moved?: number; skipped?: number };
      onDone(r.requested ? "Sent to an Admin for approval." : `${r.moved ?? 0} class${r.moved === 1 ? "" : "es"} now every ${DAYS[wd]} ${clk(start)}–${clk(end)} from ${fmt(cls.date)}${r.skipped ? `; ${r.skipped} on a holiday or break stayed` : ""}.`);
      return;
    }
    const { data, error: e } = await supabase.rpc("batch_class_edit", { p_session: cls.id, p_date: date, p_start: start, p_end: end, p_room: room || null, p_trainer: trainer || null, p_reason: reason.trim(), p_override: override, p_preview: false, p_notify: notify });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as Saved;
    if (!r.saved) { setWarn(r.warnings ?? []); return; }
    onDone(`Class moved to ${fmt(date)} ${clk(start)}–${clk(end)}${r.warnings?.length ? " (override logged)" : ""}.`);
  };
  const nameOf = (list: Pick[], id: string) => list.find((x) => x.id === id)?.name ?? (id === own.room ? cls.room : id === own.trainer ? cls.trainer : null) ?? "—";
  const canSave = !busy && !!reason.trim() && (scope === "from" ? !!wd && !!wSel && !!room && !!trainer && (wd !== isoDow(own.date) || start !== own.start || room !== own.room || trainer !== own.trainer)
    : changedOnce && warn !== null && (!warn.length || override));
  const radio = (id: "once" | "from", title: string, sub: string) => <button type="button" role="radio" aria-checked={scope === id} onClick={() => switchScope(id)} data-testid={`bd-scope-${id}`}
    className={`flex flex-1 items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm ${scope === id ? "border-primary-500 bg-primary-50" : "border-background-300 bg-white"}`}>
    <span className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${scope === id ? "border-[5px] border-primary-600" : "border-foreground-300"}`} aria-hidden="true" />
    <span className="min-w-0"><b className="block text-foreground-900">{title}</b><span className="block text-xs text-foreground-600">{sub}</span></span></button>;
  const picks = (label: string, list: Pick[], ids: string[], v: string, set: (x: string) => void) => <label className="text-xs font-semibold text-foreground-700">{label} (free then)
    <SearchableSelect className={inp} value={v} onChange={(e) => set(e.target.value)}>{ids.length ? null : <option value="">None free</option>}
      {ids.map((id) => <option key={id} value={id}>{nameOf(list, id)}</option>)}</SearchableSelect></label>;
  const inWin = (d: string) => d >= win.from && d <= win.to;
  // EASY-RESCHEDULE (owner 2026-12-15: "not understanding how do i reschedule properly"): no hidden "Free at" switch: every day shows its
  // three times (9am / 1pm / 5pm), green = the class's own trainer and room are both free then (tap to pick), grey = busy (hover says who);
  // numbered steps: 1 pick a new day and time, 2 why, 3 Save.
  // rule-policy: technical easy-reschedule 2026-12-15 owner (EASY-RESCHEDULE): display of class_reschedule_free; the save's own checks decide; no configurable value.
  const tName = tWant ? (courseTr ?? []).find((x) => x.staffId === tWant)?.name ?? nameOf(staff, tWant) : "its trainer";
  const who = `${tName} and ${cls.room ?? "its room"}`;
  const busyWho = (trOk: boolean, rmOk: boolean) => [!trOk && tWant ? tName : "", !rmOk && own.room ? cls.room ?? "Its room" : ""].filter(Boolean).join(" and ") || "Not available";
  const chip = (label: string, state: "free" | "busy" | "now" | "on", title: string, onPick?: () => void) => {
    const look = state === "on" ? "border-primary-600 bg-primary-600 text-white" : state === "now" ? "border-foreground-700 bg-foreground-700 text-white"
      : state === "free" ? "border-emerald-500 bg-emerald-500 text-white hover:bg-emerald-600" : "border-background-200 bg-background-100 text-foreground-300";
    return onPick && (state === "free" || state === "on") ? <button key={label} type="button" onClick={onPick} title={title} data-testid="bd-own-time" className={`block w-full rounded border px-0.5 text-[10px] font-bold leading-4 ${look}`}>{label}</button>
      : <span key={label} title={title} className={`block w-full rounded border px-0.5 text-center text-[10px] font-semibold leading-4 ${look}`}>{state === "now" ? "Now" : label}</span>;
  };
  const T3 = ["9am", "1pm", "5pm"];
  const monthDays: string[] = []; for (let d = mStart; d <= mEnd; d = addDays(d, 1)) monthDays.push(d);
  const step = (n: number, t: string) => <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground-800"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-600 text-[11px] text-white">{n}</span>{t}</p>;
  const key3 = <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground-600">
    <span className="inline-flex items-center gap-1"><span className="h-3 w-5 rounded bg-emerald-500" aria-hidden="true" />free: tap it</span>
    <span className="inline-flex items-center gap-1"><span className="h-3 w-5 rounded border border-background-200 bg-background-100" aria-hidden="true" />busy</span>
    <span className="inline-flex items-center gap-1"><span className="h-3 w-5 rounded bg-foreground-700" aria-hidden="true" />where it is now</span>
    <span className="inline-flex items-center gap-1"><span className="h-3 w-5 rounded bg-primary-600" aria-hidden="true" />your pick</span></p>;
  const lo = scope === "once" ? win.from : q.from, hi = scope === "once" ? win.to : q.to;
  const monthView = <div className="rounded-lg border border-background-200 bg-white p-2" data-testid="bd-own-month">
    <div className="mb-1 flex items-center justify-between">
      <button type="button" className={btn} aria-label="Previous month" disabled={mFirst <= lo.slice(0, 7) + "-01"} onClick={() => setYm(addDays(mFirst, -1).slice(0, 7))}><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
      <b className="text-sm text-foreground-900">{new Date(`${mFirst}T00:00:00`).toLocaleDateString("en-AU", { month: "long", year: "numeric" })}</b>
      <button type="button" className={btn} aria-label="Next month" disabled={mLast >= hi} onClick={() => setYm(addDays(mLast, 1).slice(0, 7))}><i className="ri-arrow-right-s-line" aria-hidden="true" /></button></div>
    <div className="grid grid-cols-7 gap-1">
      {[1, 2, 3, 4, 5, 6, 7].map((w) => <p key={w} className="pb-0.5 text-center text-[10px] font-semibold uppercase tracking-wide text-foreground-500">{DAYS[w]}</p>)}
      {monthDays.map((d) => { const inM = d.startsWith(ym);
        if (!inM || !(scope === "once" ? inWin(d) : d >= own.date && d <= q.to)) return <div key={d} className={`min-h-[4.25rem] rounded-lg bg-background-50 p-1 ${inM ? "" : "opacity-40"}`}><span className="text-[10px] text-foreground-400">{Number(d.slice(8))}</span></div>;
        return <div key={d} className="flex min-h-[4.25rem] min-w-0 flex-col gap-0.5 rounded-lg border border-background-200 bg-white p-1">
          <span className="text-[10px] font-semibold text-foreground-700">{Number(d.slice(8))}</span>
          {[0, 1, 2].map((b) => { if (scope === "from") return weekChip(isoDow(d), b);
            const x = (byDate.get(d) ?? []).find((y) => blkOfT(y.start) === b);
            const trOk = !!x && (!tWant || x.trainers.includes(tWant)), rmOk = !!x && (!own.room || x.rooms.includes(own.room));
            const now = d === own.date && blkOfT(own.start) === b, on = changedOnce && d === date && !!x && x.start === start;
            return chip(T3[b], now ? "now" : on ? "on" : trOk && rmOk ? "free" : "busy",
              now ? "Where the class is now" : trOk && rmOk ? `${fmt(d)} ${BLK_NAMES[b]}: ${who} free — tap to move it here` : `${fmt(d)} ${BLK_NAMES[b]}: ${busyWho(trOk, rmOk)} busy`,
              x && trOk && rmOk && !now ? () => pickBlock(d, x) : undefined); })}
        </div>; })}
    </div>
  </div>;
  // From this class on: a weekday and time is green when the trainer and room are free on every one of its weeks
  const weekChip = (w: number, b: number) => { const x = weeklyAt(w, b), trOk = !!x && x.trWeeks === x.all, rmOk = !!x && x.roomWeeks === x.all;
    const now = isoDow(own.date) === w && blkOfT(own.start) === b && !(wd === w && blk === b), on = wd === w && blk === b && !!x;
    return chip(T3[b], now ? "now" : on ? "on" : trOk && rmOk ? "free" : "busy",
      now ? "Its weekly class now" : trOk && rmOk ? `Every ${DAYS[w]} ${BLK_NAMES[b]}: ${who} free every week — tap to move it here` : x ? `Every ${DAYS[w]} ${BLK_NAMES[b]}: ${busyWho(trOk, rmOk)} busy in ${x.all - Math.min(x.trWeeks, x.roomWeeks)} of ${x.all} weeks` : `Every ${DAYS[w]} ${BLK_NAMES[b]}: busy`,
      x && trOk && rmOk && !now ? () => { setWd(w); setBlk(b); pickWeekly(x); setOther(false); } : undefined); };
  const missing = busy ? "" : !trReady ? "Same trainer or a different one (step 1)." : scope === "once" ? (!changedOnce ? "Pick a new day and time (step 2)." : warn === null ? "Checking…" : warn.length && !override ? "Clash: tick Override or pick another time." : !reason.trim() ? "Say why (step 3)." : "")
    : !wSel ? "Pick a new weekday and time (step 2)." : !reason.trim() ? "Say why (step 3)." : "";
  return <Modal open title="Reschedule" width="max-w-xl" onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2">
    <button type="button" className={btn} onClick={onClose}>Cancel</button>
    {missing ? <span className="mr-auto self-center text-xs text-foreground-500">{missing}</span> : null}
    <button type="button" className={primary} disabled={!canSave} onClick={() => void save()} data-testid="bd-resched-save">{busy ? "Saving…" : "4. Save"}</button></div>}>
    <div className="space-y-3 text-sm" data-testid="bd-resched">
      <p className="text-xs text-foreground-600"><b className="text-foreground-900">{fmt(cls.date)} · {clk(cls.start)}–{clk(cls.end)}</b>{cls.unit ? ` · ${cls.unit}` : ""} · {cls.room ?? "No room"} · {cls.trainer ?? "No trainer"}</p>
      <div className="flex flex-col gap-1.5 sm:flex-row" role="radiogroup" aria-label="What changes">
        {radio("once", "This class only", "Pick a free day")}{radio("from", "From this class on", `Every week from ${dayShort(cls.date)}`)}</div>
      {step(1, "Same trainer or a different one?")}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm" role="radiogroup" aria-label="Trainer" data-testid="bd-tr-mode">
        <label className="inline-flex items-center gap-1.5"><input type="radio" name="bd-tr" checked={trMode === "same"} onChange={() => pickTr("same")} />Same: <b>{cls.trainer ?? "no trainer"}</b></label>
        <label className="inline-flex items-center gap-1.5"><input type="radio" name="bd-tr" checked={trMode === "diff"} onChange={() => pickTr("diff", tPick)} />Different</label>
        {trMode === "diff" ? <SearchableSelect className={`${inp} !mt-0 w-auto`} value={tPick} onChange={(e) => pickTr("diff", e.target.value)} data-testid="bd-tr-pick">
          <option value="">{courseTr === null ? "Loading the course's trainers…" : courseTr.filter((x) => x.staffId !== own.trainer).length ? "Pick a trainer of this course…" : "No other trainer on this course"}</option>
          {(courseTr ?? []).filter((x) => x.staffId !== own.trainer).map((x) => <option key={x.staffId} value={x.staffId}>{x.name}</option>)}</SearchableSelect> : null}</div>
      {!trReady ? null : slots === null ? <p className="text-xs text-foreground-500">Reading the free days…</p> : scope === "once" ? <>
        {step(2, `Pick a new day and time (${who} both free)`)}{key3}{monthView}
        {!slots.length ? <p className="text-xs text-amber-800">Nothing free this month within the unit&rsquo;s dates: try another month.</p> : null}
        {changedOnce && slot ? <>
          <p className="rounded-md bg-primary-50 px-2.5 py-1.5 text-xs text-primary-950">Now {fmt(own.date)} {clk(own.start)} <i className="ri-arrow-right-line mx-1" aria-hidden="true" /><b>{fmt(date)} {clk(start)}–{clk(end)}</b> · {nameOf(staff, trainer)} · {nameOf(rooms, room)}</p>
          {other ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{picks("Room", rooms, slot.rooms, room, setRoom)}</div>
            : <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setOther(true)}>Use another room</button>}
          {warn && !warn.length ? <p className="rounded-md bg-green-50 px-2.5 py-1.5 text-xs text-green-900" role="status" data-testid="bd-resched-free"><i className="ri-check-line mr-1" aria-hidden="true" />No clash: ready to save.</p> : null}
          <OverrideBox warnings={warn ?? []} override={override} setOverride={setOverride} />
          <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Tell the students (kept with the change)</label>
        </> : null}
      </> : <>
        {step(2, `Pick a day: the class moves to that weekday and time every week (${who} free every week)`)}{key3}{monthView}
        {wSel ? <p className="rounded-md bg-primary-50 px-2.5 py-1.5 text-xs text-primary-950">Every {DAYS[isoDow(own.date)]} {clk(own.start)} <i className="ri-arrow-right-line mx-1" aria-hidden="true" /><b>every {DAYS[wd]} {clk(start)}–{clk(end)}</b> · {nameOf(staff, trainer)} · {nameOf(rooms, room)}</p> : null}
        {wSel ? (other ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{picks("Room", rooms, wSel.rooms, room, setRoom)}</div>
          : <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setOther(true)}>Use another room</button>) : null}
        {wSel ? <p className="text-xs text-foreground-600">The database checks rooms, trainers, students, holidays and unit dates when you save; a class on a holiday or break stays where it is.</p> : null}
      </>}
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      {step(3, "Why (kept in the log)")}
      <ReasonPick reason={reason} setReason={setReason} />
    </div>
  </Modal>;
}

/** One class in the List: date, time, unit, room · trainer, tags and its Reschedule button. */
export function ClassRow({ c, can, onReschedule }: { c: BatchClass; can: boolean; onReschedule: (c: BatchClass) => void }) {
  const missing = !c.soft && (!c.roomId || !c.trainerId);
  return <li className={`flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-sm ${missing ? "bg-amber-50" : c.override ? "bg-orange-50" : ""}`} data-testid="bd-class-row">
    <span className="min-w-0 flex-1">
      <span className="font-semibold text-foreground-900">{fmt(c.date)} {hm(c.start)}–{hm(c.end)}</span>{c.unit ? <span className="ml-1.5 text-foreground-600">{c.unit}</span> : null}
      {/* INHERIT-SIGNS: a class follows the batch week unless it was moved or its room / trainer set by hand */}
      {!c.past ? <InheritSign sign={c.tag?.movedFrom ? sign("changed", "Moved here", `Moved from ${dayShort(c.tag.movedFrom)}.`) : c.manual ? sign("changed", "Changed here", "Its room or trainer was set by hand.")
        : sign("inherited", "Batch week", "Laid from the batch's weekly class times.")} /> : null}
      <span className="block break-words text-xs text-foreground-600">{c.room ?? <b className="text-amber-900">No room free</b>} · {c.trainer ?? <b className="text-amber-900">No trainer free</b>}
        {c.hold ? <span className="ml-1.5 rounded-full bg-primary-50 px-1.5 text-[11px] text-primary-800">Held</span> : null}
        {c.override ? <span className="ml-1.5 rounded-full bg-orange-100 px-1.5 text-[11px] font-semibold text-orange-900">Override</span> : null}<ClassTags c={c} /></span>
    </span>
    {can && !c.past ? <button type="button" className="shrink-0 rounded-md border border-primary-500 bg-white px-2.5 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50"
      onClick={() => onReschedule(c)} data-testid="bd-class-reschedule">Reschedule</button> : null}
  </li>;
}

type Dlg = { kind: "resched"; cls: BatchClass; scope: Scope; date?: string } | { kind: "fromHere"; sessionId: string } | null;

/** A batch's coming classes: Calendar / List, the tap sheet, Change weekly days / Shift batch and the Reschedule drawer. */
// WEEK-TICKS (owner 2026-12-15: "Replace this view like tick boxes"; "make sure all 3 are here"): a batch's upcoming classes as the tick-box
// week (rooms and trainers x Mon-Sun x Morning / Afternoon / Evening, as the new-batch grid); a green tick = the batch has classes there with
// that room / trainer (a number = only some of the block's classes). Tapping a tick lists that block's dates; a date opens the class sheet
// (Move / Swap trainer / room / From here on).
// rule-policy: technical week-ticks 2026-12-15 owner (WEEK-TICKS): display and picking only; the reschedule drawer and the database check changes; no configurable value.
const BLOCKS = [{ label: "Morning", time: "9am–1pm" }, { label: "Afternoon", time: "1pm–5pm" }, { label: "Evening", time: "5pm–9pm" }];
const blockOf = (t: string) => { const [h] = t.split(":").map(Number); return h < 13 ? 0 : h < 17 ? 1 : 2; };
const weekdayOf = (d: string) => { const x = new Date(`${d.slice(0, 10)}T00:00:00Z`).getUTCDay(); return x === 0 ? 7 : x; };
type Sel = { wd: number; blk: number; kind: "r" | "t"; id: string; name: string };
// WEEK-ADD-CHANGE (owner 2026-12-15: "allow me to add Room and Trainer from here and also change from here"): the Rooms / Trainers bars have
// "+ Add / change", each row's name changes that room / trainer, and a tick's dates drawer changes them from a date or for one class; all
// through BatchResourcesDialog (batch_resources_options / _set: only free ones, all or nothing, logged).
// rule-policy: technical week-add-change 2026-12-15 owner (WEEK-ADD-CHANGE): opens the existing resources drawer; no configurable value.
export function ClassWeekTicks({ classes, picked, onPick, onResources }: { classes: BatchClass[]; picked: string | null; onPick: (c: BatchClass | null) => void;
  onResources?: (only: "room" | "trainer", c?: BatchClass) => void }) {
  const [sel, setSel] = useState<Sel | null>(null);
  const live = useMemo(() => classes.filter((c) => c.status !== "cancelled"), [classes]);
  const at = (c: BatchClass) => `${weekdayOf(c.date)}:${blockOf(c.start)}`;
  const total = useMemo(() => { const m = new Map<string, number>(); for (const c of live) m.set(at(c), (m.get(at(c)) ?? 0) + 1); return m; }, [live]);
  const rows = (kind: "r" | "t") => {
    const m = new Map<string, { name: string; n: Map<string, number> }>();
    for (const c of live) {
      const id = kind === "r" ? c.roomId : c.trainerId, name = kind === "r" ? c.room : c.trainer;
      if (!id) continue;
      const e = m.get(id) ?? { name: name ?? (kind === "r" ? "A room" : "A trainer"), n: new Map<string, number>() };
      e.n.set(at(c), (e.n.get(at(c)) ?? 0) + 1); m.set(id, e);
    }
    return [...m.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  };
  const dates = sel ? live.filter((c) => at(c) === `${sel.wd}:${sel.blk}` && (sel.kind === "r" ? c.roomId : c.trainerId) === sel.id) : [];
  const missing = live.filter((c) => !c.roomId || !c.trainerId).length;
  const group = (title: string, kind: "r" | "t") => {
    const list = rows(kind);
    return [<tr key={`g${kind}`}><td colSpan={9} className="pt-2"><span className="flex items-center justify-between rounded bg-foreground-800 px-2 py-1 font-semibold text-white">{title}
        {onResources ? <button type="button" onClick={() => onResources(kind === "r" ? "room" : "trainer")} data-testid={`bd-week-add-${kind}`}
          className="inline-flex items-center gap-1 rounded bg-white/15 px-2 py-0.5 text-[11px] font-semibold hover:bg-white/25"><i className="ri-add-line" aria-hidden="true" />{kind === "r" ? "Add / change room" : "Add / change trainer"}</button> : null}</span></td></tr>,
      ...(list.length ? list.flatMap(([id, e]) => BLOCKS.map((bk, p) => <tr key={`${kind}${id}${p}`}>
        {p === 0 ? <th rowSpan={3} className="truncate border-b border-background-200 py-0.5 pr-1 text-left align-middle font-semibold text-foreground-900" title={e.name}>{e.name}
          {onResources ? <button type="button" onClick={() => onResources(kind === "r" ? "room" : "trainer")} className="mt-0.5 flex items-center gap-0.5 text-[11px] font-semibold text-primary-700 hover:underline">
            <i className="ri-arrow-left-right-line" aria-hidden="true" />Change</button> : null}</th> : null}
        <td className={`py-0.5 pr-1 text-foreground-700 ${p === 2 ? "border-b border-background-200" : ""}`}>{bk.label}<span className="block text-[10px] text-foreground-400">{bk.time}</span></td>
        {[1, 2, 3, 4, 5, 6, 7].map((wd) => {
          const k = `${wd}:${p}`, n = e.n.get(k) ?? 0, all = total.get(k) ?? 0, on = sel?.kind === kind && sel.id === id && sel.wd === wd && sel.blk === p;
          if (!n) return <td key={wd} className={`p-0.5 ${p === 2 ? "border-b border-background-200" : ""}`}><span className="flex h-7 items-center justify-center rounded-md bg-background-100 text-foreground-300">·</span></td>;
          return <td key={wd} className={`p-0.5 ${p === 2 ? "border-b border-background-200" : ""}`}><button type="button" aria-pressed={on} data-testid="bd-week-tick"
            title={`${e.name} · ${DAYS[wd]} ${bk.label}: ${n} class${n === 1 ? "" : "es"}${n < all ? ` of ${all}` : ""} ahead. Tap for the dates.`}
            onClick={() => { if (on) { setSel(null); onPick(null); return; } setSel({ wd, blk: p, kind, id, name: e.name });
              onPick(null); }}
            className={`flex h-7 w-full items-center justify-center gap-0.5 rounded-md text-base font-bold text-white ${on ? "bg-emerald-800 ring-2 ring-emerald-300" : n < all ? "bg-emerald-400" : "bg-emerald-600"} hover:bg-emerald-700`}>
            <i className="ri-check-line" aria-hidden="true" />{n < all ? <span className="text-[10px]">{n}</span> : null}</button></td>;
        })}</tr>))
        : [<tr key={`n${kind}`}><td colSpan={9} className="px-2 py-1 text-foreground-500">{kind === "r" ? "No room" : "No trainer"}
          {onResources ? <button type="button" onClick={() => onResources(kind === "r" ? "room" : "trainer")} className="ml-2 font-semibold text-primary-700 hover:underline">+ Add {kind === "r" ? "a room" : "a trainer"}</button> : null}</td></tr>])];
  };
  return <div className="space-y-2" data-testid="bd-week-ticks">
    <div className="overflow-x-auto rounded-lg border border-background-200 bg-white p-2">
      <table className="w-full min-w-[520px] table-fixed border-separate border-spacing-0 text-xs">
        <colgroup><col className="w-24 sm:w-32" /><col className="w-20" />{[1, 2, 3, 4, 5, 6, 7].map((d) => <col key={d} />)}</colgroup>
        <thead><tr><th className="pb-1 text-left font-semibold text-foreground-500">Room / trainer</th><th className="pb-1 text-left font-semibold text-foreground-500">Timeslot</th>
          {[1, 2, 3, 4, 5, 6, 7].map((wd) => <th key={wd} className="pb-1 text-center font-semibold text-foreground-500">{DAYS[wd]}</th>)}</tr></thead>
        <tbody>{group("Rooms", "r")}{group("Trainers", "t")}</tbody>
      </table>
      <p className="mt-1 text-[11px] text-foreground-500">Green = the batch's classes ahead in that block (a number: only some of them). Tap a tick for its dates, then a date to reschedule it.
        {missing ? <span className="ml-1 font-semibold text-amber-800">{missing} class{missing === 1 ? "" : "es"} without a room or trainer (List shows them).</span> : null}</p>
    </div>
    {sel ? <Modal open title={`${sel.name} · ${DAYS[sel.wd]} ${BLOCKS[sel.blk].label}`} onClose={() => setSel(null)}>
      <div data-testid="bd-week-dates">
      <p className="mb-2 text-sm text-foreground-700">{dates.length} class{dates.length === 1 ? "" : "es"} ahead. Tap one to reschedule it.</p>
      <div className="flex flex-wrap gap-1.5">{dates.map((c) => <button key={c.id} type="button" onClick={() => { setSel(null); onPick(c); }} aria-pressed={picked === c.id}
        className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${picked === c.id ? "border-primary-500 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-800 hover:bg-background-100"}`}>
        {short(c.date)} · {clk(c.start)}–{clk(c.end)}</button>)}</div>
      {onResources && dates[0] ? <div className="mt-3 flex flex-wrap gap-2 border-t border-background-200 pt-3">
        <button type="button" className={btn} onClick={() => { setSel(null); onResources(sel.kind === "r" ? "room" : "trainer", dates[0]); }}><i className="ri-arrow-left-right-line" aria-hidden="true" />
          Change {sel.kind === "r" ? "room" : "trainer"} (from {short(dates[0].date)} or one class)</button></div> : null}
    </div></Modal> : null}
  </div>;
}

// QUICK-CLASS-EDIT (owner 2026-12-15: "Allow me to move, Swap trainer without this many clicks give me ui"; "for one class one batch move student
// all with ease"): the class picked in the week opens one card: new date, Morning / Afternoon / Evening, trainer and room, checked as they change
// (batch_class_edit preview), a one-tap reason and Save. "From here on" and "Shift the whole batch" are one tap from the same card.
// rule-policy: technical quick-class-edit 2026-12-15 owner (QUICK-CLASS-EDIT): the same batch_class_edit save and checks as the Reschedule drawer; no configurable value.
const QUICK_BLOCKS = [["Morning", "09:00", "13:00"], ["Afternoon", "13:00", "17:00"], ["Evening", "17:00", "21:00"]] as const;
const REASONS = ["Trainer away", "Room not free", "Public holiday", "Student request"];

// RESCHEDULE-VIEW (owner 2026-12-15: "add one more view as Reschedule next to Week / List and give me one good view which allow Batch Reschedule,
// Class Reschedule one time, all the time; class definition is combine ROOM, Trainer, Morning evening"): one screen, three kinds of change;
// a class is its day + Morning / Afternoon / Evening + room + trainer, edited the same way in each:
//  - One class: its date and definition (batch_class_edit, checked as it changes, Override when it clashes);
//  - Every week from a date: a weekly class's weekday and definition from a date on (class_reschedule_submit from_here; the database checks);
//  - Whole batch: removed (owner 2026-12-15, NO-WHOLE-BATCH-TAB: "remove"); batch_unit_move stays for its other callers.
// rule-policy: technical reschedule-view 2026-12-15 owner (RESCHEDULE-VIEW): the existing reschedule calls and checks; no configurable value.
type Def = { wd: number; start: string; end: string; room: string; trainer: string };
const toM = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
function DefEditor({ def, set, rooms, staff, day }: { def: Def; set: (d: Def) => void; rooms: Pick[]; staff: Pick[]; day: "date" | "weekday" | "none"; }) {
  const len = toM(def.end) - toM(def.start);
  const blk = QUICK_BLOCKS.findIndex(([, a, b]) => def.start >= a && def.start < b);
  const sel = "mt-0.5 w-full min-w-0 rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";
  const seg = (on: boolean) => `flex-1 px-2 py-1.5 text-xs font-semibold ${on ? "bg-primary-600 text-white" : "bg-white text-foreground-700 hover:bg-background-100"}`;
  return <div className="grid gap-2 rounded-lg border border-background-200 bg-background-50 p-2 md:grid-cols-2">
    {day === "weekday" ? <div className="text-xs font-semibold text-foreground-700 md:col-span-2">Day
      <div className="mt-0.5 flex overflow-hidden rounded-md border border-background-300">{[1, 2, 3, 4, 5, 6, 7].map((w) =>
        <button key={w} type="button" aria-pressed={def.wd === w} onClick={() => set({ ...def, wd: w })} className={seg(def.wd === w)}>{DAYS[w]}</button>)}</div></div> : null}
    <div className="text-xs font-semibold text-foreground-700 md:col-span-2">Time
      <div className="mt-0.5 flex overflow-hidden rounded-md border border-background-300">{QUICK_BLOCKS.map(([label, a], i) =>
        <button key={label} type="button" aria-pressed={blk === i} onClick={() => set({ ...def, start: a, end: fromM(toM(a) + len) })} className={seg(blk === i)}>
          {label}<span className="block text-[10px] font-normal">{clk(a)}–{clk(fromM(toM(a) + len))}</span></button>)}</div></div>
    <label className="text-xs font-semibold text-foreground-700">Room<SearchableSelect className={sel} value={def.room} onChange={(e) => set({ ...def, room: e.target.value })}><option value="">No room</option>
      {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SearchableSelect></label>
    <label className="text-xs font-semibold text-foreground-700">Trainer<SearchableSelect className={sel} value={def.trainer} onChange={(e) => set({ ...def, trainer: e.target.value })}><option value="">No trainer</option>
      {staff.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SearchableSelect></label>
  </div>;
}
function ReasonPick({ reason, setReason, notify, setNotify }: { reason: string; setReason: (r: string) => void; notify?: boolean; setNotify?: (v: boolean) => void }) {
  return <div>
    <p className="text-xs font-semibold text-foreground-700">Why</p>
    <div className="mt-0.5 flex flex-wrap gap-1">{REASONS.map((r) => <button key={r} type="button" onClick={() => setReason(r)} aria-pressed={reason === r}
      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${reason === r ? "border-primary-500 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-700 hover:bg-background-100"}`}>{r}</button>)}
      <input value={REASONS.includes(reason) ? "" : reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="or type a reason" className="min-w-[10rem] flex-1 rounded-md border border-background-300 px-2 py-0.5 text-xs" /></div>
    {setNotify ? <label className="mt-1 flex items-center gap-1.5 text-[11px] text-foreground-600"><input type="checkbox" checked={!!notify} onChange={(e) => setNotify(e.target.checked)} />Tell the students</label> : null}
  </div>;
}
export function RescheduleView({ b, rooms, staff, onDone, startClass }: { b: BatchView; rooms: Pick[]; staff: Pick[]; onDone: (m: string) => void; startClass?: string | null }) {
  const upcoming = useMemo(() => b.classes.filter((c) => !c.past && c.status !== "cancelled"), [b]);
  const [kind, setKind] = useState<"one" | "weekly" | "batch">("one");
  // CLASS-DRAWER (owner 2026-12-15: "on click of class open drawer not downwindow"): a class tapped (or dragged to a day) on the month
  // opens its Reschedule drawer (date, time, room, trainer, check, reason) instead of a form under the calendar.
  const [open, setOpen] = useState<{ cls: BatchClass; date?: string } | null>(() => { const c = startClass ? upcoming.find((x) => x.id === startClass) : null; return c ? { cls: c } : null; });
  // the batch's weekly classes (day + time, with the room and trainer they have most)
  const weekly = useMemo(() => {
    const m = new Map<string, { wd: number; start: string; end: string; room: Map<string, number>; trainer: Map<string, number>; first: BatchClass }>();
    for (const c of upcoming) { const k = `${isoDow(c.date)}|${hm(c.start)}|${hm(c.end)}`;
      const e = m.get(k) ?? { wd: isoDow(c.date), start: hm(c.start), end: hm(c.end), room: new Map(), trainer: new Map(), first: c };
      if (c.roomId) e.room.set(c.roomId, (e.room.get(c.roomId) ?? 0) + 1); if (c.trainerId) e.trainer.set(c.trainerId, (e.trainer.get(c.trainerId) ?? 0) + 1); m.set(k, e); }
    const top = (x: Map<string, number>) => [...x.entries()].sort((a, z) => z[1] - a[1])[0]?.[0] ?? "";
    return [...m.entries()].map(([k, e]) => ({ k, wd: e.wd, start: e.start, end: e.end, room: top(e.room), trainer: top(e.trainer), first: e.first })).sort((a, z) => a.wd - z.wd || a.start.localeCompare(z.start));
  }, [upcoming]);
  const [wk, setWk] = useState(weekly[0]?.k ?? "");
  const wrow = weekly.find((w) => w.k === wk) ?? null;
  const [fromId, setFromId] = useState("");
  const fromList = wrow ? upcoming.filter((c) => `${isoDow(c.date)}|${hm(c.start)}|${hm(c.end)}` === wrow.k) : [];
  const fromCls = fromList.find((c) => c.id === fromId) ?? fromList[0] ?? null;
  const [def, setDef] = useState<Def | null>(null);
  useEffect(() => { if (kind === "weekly" && wrow) { setDef({ wd: wrow.wd, start: wrow.start, end: wrow.end, room: wrow.room, trainer: wrow.trainer }); setFromId(""); } }, [kind, wrow?.k]); // eslint-disable-line react-hooks/exhaustive-deps
  const units = [...b.units].sort((a, z) => a.start.localeCompare(z.start));
  const shiftUnit = units.find((u) => !u.started && u.end >= b.today);
  const [n, setN] = useState(1); const [per, setPer] = useState<"weeks" | "days">("weeks");
  const [reason, setReason] = useState("");
  const [warn, setWarn] = useState<string[] | null>(null); const [override, setOverride] = useState(false);
  const [blocks, setBlocks] = useState<{ code: string; from: string; to: string; newFrom: string; newTo: string; students: number }[]>([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const days = per === "weeks" ? n * 7 : n;
  const changedWeekly = !!wrow && !!def && (def.wd !== wrow.wd || def.start !== wrow.start || def.room !== wrow.room || def.trainer !== wrow.trainer);
  useEffect(() => {
    setWarn(null); setOverride(false); setError(""); setBlocks([]);
    if (kind !== "batch" || !shiftUnit || !n) return;
    let live = true;
    const t = window.setTimeout(async () => {
      const { data, error: e } = await supabase.rpc("batch_unit_move", { p_unit_batch: shiftUnit!.id, p_start: addDays(shiftUnit!.start, days), p_reason: null, p_override: false, p_preview: true });
      if (!live) return;
      if (e) { setError(e.message); return; }
      const r = (data ?? {}) as Saved & { blocks?: typeof blocks };
      setWarn(r.warnings ?? []); setBlocks(r.blocks ?? []);
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs as the fields change
  }, [kind, n, per, shiftUnit?.id]);
  const save = async () => {
    setBusy(true); setError("");
    if (kind === "weekly") {
      const res = await supabase.rpc("class_reschedule_submit", { p_kind: "from_here", p_data: { sessionId: fromCls!.id, weekday: def!.wd, start: def!.start, roomId: def!.room, trainerId: def!.trainer, reason: reason.trim(), note: null } });
      setBusy(false);
      if (res.error) { setError(res.error.message); return; }
      const r = (res.data ?? {}) as { requested?: boolean; moved?: number; skipped?: number };
      onDone(r.requested ? "Sent to an Admin for approval." : `${r.moved ?? 0} class${r.moved === 1 ? "" : "es"} now every ${DAYS[def!.wd]} ${clk(def!.start)}–${clk(def!.end)} from ${fmt(fromCls!.date)}${r.skipped ? `; ${r.skipped} on a holiday or break stayed` : ""}.`);
      return;
    }
    const { data, error: e } = await supabase.rpc("batch_unit_move", { p_unit_batch: shiftUnit!.id, p_start: addDays(shiftUnit!.start, days), p_reason: reason.trim(), p_override: override, p_preview: false });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = (data ?? {}) as Saved;
    if (!r.saved) { setWarn(r.warnings ?? []); return; }
    onDone(`Batch moved ${n} ${per === "weeks" ? (n === 1 ? "week" : "weeks") : (n === 1 ? "day" : "days")} later from ${shiftUnit!.code}${r.warnings?.length ? " (override logged)" : ""}.`);
  };
  const ready = !busy && !!reason.trim() && (kind === "weekly" ? changedWeekly && !!fromCls && !!def?.room && !!def?.trainer
    : !!shiftUnit && warn !== null && (!warn.length || override));
  const name = (list: Pick[], id: string) => list.find((x) => x.id === id)?.name ?? "—";
  const tab = (id: typeof kind, label: string, icon: string) => <button type="button" role="tab" aria-selected={kind === id} onClick={() => setKind(id)}
    className={`inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-sm font-semibold ${kind === id ? "bg-primary-600 text-white" : "bg-white text-foreground-700 hover:bg-background-100"}`}><i className={icon} aria-hidden="true" />{label}</button>;
  if (!upcoming.length) return <p className="text-sm text-foreground-500">No upcoming classes to reschedule.</p>;
  return <div className="space-y-3" data-testid="bd-reschedule-view">
    <div role="tablist" aria-label="What to change" className="flex overflow-hidden rounded-lg border border-background-300">
      {tab("one", "One class", "ri-calendar-event-line")}{tab("weekly", "Every week from a date", "ri-repeat-line")}</div>
    {kind === "one" ? <>
      <ClassMonth classes={upcoming} type={b.type} today={b.today} can picked={open?.cls.id ?? null}
        onPick={(c) => setOpen({ cls: c })} onDropDay={(c, d) => setOpen({ cls: c, date: d })}
        hint="Tap a class to open it (date, time, room, trainer), or drag it to a new day." />
    </> : kind === "weekly" ? <>
      <div className="text-xs font-semibold text-foreground-700">Weekly class
        <div className="mt-0.5 grid gap-1 sm:grid-cols-2">{weekly.map((w) => <button key={w.k} type="button" aria-pressed={wk === w.k} onClick={() => setWk(w.k)}
          className={`rounded-lg border px-2 py-1.5 text-left text-xs ${wk === w.k ? "border-primary-500 bg-primary-50" : "border-background-300 bg-white hover:bg-background-100"}`}>
          <b>{DAYS[w.wd]} {clk(w.start)}–{clk(w.end)}</b><span className="block text-foreground-600">{name(rooms, w.room)} · {name(staff, w.trainer)}</span></button>)}</div></div>
      {wrow && def ? <>
        <label className="block max-w-xs text-xs font-semibold text-foreground-700">From
          <SearchableSelect className="mt-0.5 w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm" value={fromCls?.id ?? ""} onChange={(e) => setFromId(e.target.value)}>
            {fromList.map((c) => <option key={c.id} value={c.id}>{fmt(c.date)}</option>)}</SearchableSelect></label>
        <p className="text-xs font-semibold text-foreground-700">Every week from then</p>
        <DefEditor def={def} set={setDef} rooms={rooms} staff={staff} day="weekday" />
        {changedWeekly && (!def.room || !def.trainer) ? <p className="text-xs text-amber-800">Pick a room and a trainer.</p> : null}
        {changedWeekly ? <p className="text-xs text-foreground-600">The database checks rooms, trainers, students, holidays and unit dates when you save; a class on a holiday or break stays where it is.</p> : null}</> : null}
    </> : <>
      {shiftUnit ? <>
        <p className="text-sm text-foreground-800">Every class and unit from <b>{shiftUnit.code}</b> ({fmt(shiftUnit.start)}) moves later by</p>
        <div className="flex items-center gap-2"><input type="number" min={1} max={52} value={n} onChange={(e) => setN(Math.max(1, Number(e.target.value) || 1))} className="w-20 rounded-md border border-background-300 px-2 py-1.5 text-sm" />
          <div className="inline-flex overflow-hidden rounded-md border border-background-300">{(["weeks", "days"] as const).map((x) => <button key={x} type="button" aria-pressed={per === x} onClick={() => setPer(x)}
            className={`px-3 py-1.5 text-xs font-semibold ${per === x ? "bg-primary-600 text-white" : "bg-white text-foreground-700"}`}>{x}</button>)}</div></div>
        {blocks.length ? <ul className="rounded-lg border border-background-200 bg-white text-xs">{blocks.slice(0, 12).map((x) => <li key={x.code + x.from} className="flex justify-between border-b border-background-100 px-2 py-1 last:border-0">
          <b>{x.code}</b><span>{short(x.from)}–{short(x.to)} → <b>{short(x.newFrom)}–{short(x.newTo)}</b></span></li>)}</ul> : null}
      </> : <p className="text-sm text-foreground-600">Every unit of this batch has started, so the batch cannot move as a whole. Change one class or every week from a date.</p>}
    </>}
    {kind === "batch" && warn ? (warn.length ? <OverrideBox warnings={warn} override={override} setOverride={setOverride} />
      : <p className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800"><i className="ri-check-line mr-1" aria-hidden="true" />No clash: ready to save.</p>) : null}
    {kind !== "one" ? <>
    <ReasonPick reason={reason} setReason={setReason} />
    {error ? <p role="alert" className="text-xs text-red-700">{error}</p> : null}
    <button type="button" disabled={!ready} onClick={() => void save()} data-testid="bd-reschedule-save"
      className="inline-flex items-center gap-1 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
      {busy ? "Saving…" : kind === "weekly" ? "Save every week from then" : "Move the batch"}</button></> : null}
    {open ? <RescheduleDrawer batch={b} cls={open.cls} scope="once" date0={open.date} rooms={rooms} staff={staff} onClose={() => setOpen(null)}
      onDone={(m) => { setOpen(null); onDone(m); }}
      onFromHere={(id) => { const c = upcoming.find((x) => x.id === id); setOpen(null); if (!c) return;
        const k = `${isoDow(c.date)}|${hm(c.start)}|${hm(c.end)}`; setWk(k); setKind("weekly"); window.setTimeout(() => setFromId(id), 0); }} /> : null}
  </div>;
}

// MONTH-AVAILABILITY (owner 2026-12-15: "show month view inplace of weekly vew with all trainer and rooms available so its easy to
// reschedule"): the Classes tab opens on a month of the batch's coming classes; under each day every trainer and room of the course (the
// batch's own, its backups, the course's confirmed ones) is a small badge: green = free, red = another batch's class, amber = only pencilled
// in (a batch with no students), blue = this batch, grey = time off / closed, for the block picked (Morning / Afternoon / Evening). Tap a
// class to reschedule it (the Reschedule drawer), drag it to a day (opens on that date), tap a day for who is free all day.
// rule-policy: technical month-availability 2026-12-15 owner (MONTH-AVAILABILITY): display of resource_availability; the save's own checks decide. No configurable value.
type MAvClass = { start: string; end: string; batchId: string | null; batchName: string | null; tentative: boolean };
type MAv = { openHours: { weekday: number; start: string; end: string }[]; days: { date: string; timeOff: string | null; blocks: { classes: MAvClass[] }[] }[] };
type MRes = { kind: "trainer" | "room"; id: string; name: string; role: "batch" | "backup" | "course" };
type MSt = { s: "free" | "busy" | "shared" | "own" | "off"; why: string };
const M_BLOCKS = [["Morning", "09:00", "13:00"], ["Afternoon", "13:00", "17:00"], ["Evening", "17:00", "21:00"]] as const;
// FREE-OR-BUSY (owner 2026-12-15: "only free or busy plz"): two looks only: green Free, red Busy (another batch, pencilled in, this batch's
// own class, time off or closed); the reason stays in the hover text and the day drawer.
// rule-policy: technical free-or-busy 2026-12-15 owner (FREE-OR-BUSY): display only; no configurable value.
const M_FREE = "bg-emerald-100 text-emerald-800 border-emerald-300", M_BUSY = "bg-red-100 text-red-700 border-red-300";
const M_LOOK: Record<MSt["s"], string> = { free: M_FREE, busy: M_BUSY, shared: M_BUSY, own: M_BUSY, off: M_BUSY };
const M_WORD: Record<MSt["s"], string> = { free: "Free", busy: "Busy", shared: "Busy", own: "Busy", off: "Busy" };
const resTag = (r: MRes) => r.kind === "trainer" ? initials(r.name) || "?" : r.name.replace(/^room\s*/i, "").slice(0, 6) || "?";
function mState(av: MAv | undefined, byDate: Map<string, MAv["days"][number]> | undefined, date: string, start: string, end: string, batchId: string, kind: MRes["kind"]): MSt | null {
  if (!av) return null;
  const s = toM(start), e = toM(end), day = byDate?.get(date);
  if (day && day.timeOff !== null) return { s: "off", why: day.timeOff || "Time off" };
  const sun0 = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (av.openHours.length && !av.openHours.some((h) => h.weekday === sun0 && toM(h.start) <= s && toM(h.end) >= e)) {
    const open = av.openHours.filter((h) => h.weekday === sun0).map((h) => `${clk(h.start)}–${clk(h.end)}`).join(", ");
    return { s: "off", why: kind === "room" ? `Open ${open || "no hours"} that day` : `Works ${open || "no hours"} that day` };
  }
  let mine = false, shared: MAvClass | null = null;
  for (const b of day?.blocks ?? []) for (const c of b.classes) {
    if (toM(c.end) <= s || toM(c.start) >= e) continue;
    if (c.batchId === batchId) { mine = true; continue; }
    if (!c.tentative) return { s: "busy", why: `${c.batchName ?? "Another class"} ${clk(c.start)}–${clk(c.end)}` };
    shared = shared ?? c;
  }
  if (mine) return { s: "own", why: "This batch's class" };
  if (shared) return { s: "shared", why: `Pencilled in: ${shared.batchName ?? "another batch"} ${clk(shared.start)}–${clk(shared.end)}` };
  return { s: "free", why: "Free" };
}
export function MonthAvailability({ b, classes, can, backups, picked, onPick, onDropDay, onResources, onRemoveBackup }: { b: BatchView; classes: BatchClass[]; can: boolean;
  backups: { trainers: { id: string; name: string }[]; rooms: { id: string; name: string }[] }; picked: string | null;
  onPick: (c: BatchClass) => void; onDropDay: (c: BatchClass, date: string) => void; onResources?: (only: "room" | "trainer") => void; onRemoveBackup?: (kind: "trainer" | "room", id: string, name: string) => void }) {
  const live = useMemo(() => classes.filter((c) => c.status !== "cancelled"), [classes]);
  const [cands, setCands] = useState<{ trainers: { id: string; name: string }[]; rooms: { id: string; name: string }[] }>({ trainers: [], rooms: [] });
  useEffect(() => { let on = true;
    void supabase.rpc("batch_backup_candidates", { p_batch: b.id }).then(({ data, error: e }) => { if (!on || e) return;
      const x = (data ?? {}) as { trainers?: { id: string; name: string }[]; rooms?: { id: string; name: string }[] }; setCands({ trainers: x.trainers ?? [], rooms: x.rooms ?? [] }); });
    return () => { on = false; }; }, [b.id]);
  // the batch's own (its classes and its default), then its backups, then the course's other confirmed trainers / rooms
  const res = useMemo(() => {
    const out: MRes[] = []; const seen = new Set<string>();
    const add = (kind: MRes["kind"], id: string | null, name: string | null, role: MRes["role"]) => { if (!id || seen.has(kind + id)) return; seen.add(kind + id); out.push({ kind, id, name: name ?? (kind === "room" ? "A room" : "A trainer"), role }); };
    add("trainer", b.trainerId, b.trainer, "batch"); for (const c of live) add("trainer", c.trainerId, c.trainer, "batch");
    for (const x of backups.trainers) add("trainer", x.id, x.name, "backup"); for (const x of cands.trainers) add("trainer", x.id, x.name, "course");
    add("room", b.roomId, b.room, "batch"); for (const c of live) add("room", c.roomId, c.room, "batch");
    for (const x of backups.rooms) add("room", x.id, x.name, "backup"); for (const x of cands.rooms) add("room", x.id, x.name, "course");
    return out;
  }, [b.trainerId, b.trainer, b.roomId, b.room, live, backups, cands]);
  // MONTH-HIDE (owner 2026-12-15: "allow me to delete rooms and trainer too"; chose: hide from this view): a course trainer / room (not the
  // batch's own, not a backup) can be hidden from this batch's Month view; kept in this browser per batch; nothing changes on the course.
  // rule-policy: technical month-hide 2026-12-15 owner (MONTH-HIDE): a view preference only; no configurable value.
  const hideKey = `skyline.monthHidden.${b.id}`;
  const [hidden, setHidden] = useState<Set<string>>(() => { try { return new Set(JSON.parse(window.localStorage.getItem(hideKey) ?? "[]") as string[]); } catch { return new Set(); } });
  const setHide = (k: string, on: boolean) => setHidden((h) => { const n = new Set(h); if (on) n.add(k); else n.delete(k); try { window.localStorage.setItem(hideKey, JSON.stringify([...n])); } catch { /* storage off: this visit only */ } return n; });
  const shown = useMemo(() => res.filter((r) => r.role !== "course" || !hidden.has(r.kind + r.id)), [res, hidden]);
  const hiddenList = res.filter((r) => r.role === "course" && hidden.has(r.kind + r.id));
  // the block shown under the days: the batch's usual one at first; the class's usual length
  const usual = useMemo(() => { const n = [0, 0, 0]; const len = new Map<number, number>();
    for (const c of live) { n[blkOfT(c.start)]++; const l = toM(c.end) - toM(c.start); if (l > 0) len.set(l, (len.get(l) ?? 0) + 1); }
    return { blk: n.indexOf(Math.max(...n)), len: Math.min(240, [...len.entries()].sort((a, z) => z[1] - a[1])[0]?.[0] ?? 240) }; }, [live]);
  const [blk, setBlk] = useState(usual.blk);
  const bStart = M_BLOCKS[blk][1], bEnd = fromM(toM(bStart) + usual.len);
  const [range, setRange] = useState<[string, string] | null>(null);
  const [avs, setAvs] = useState<Map<string, MAv>>(new Map()); const [avErr, setAvErr] = useState(""); const [loading, setLoading] = useState(false);
  const from = range ? (range[0] > b.today ? range[0] : addDays(b.today, 1)) : null, to = range?.[1] ?? null;
  const resKey = shown.map((r) => r.kind + r.id).join(",");
  useEffect(() => {
    if (!from || !to || from > to || !shown.length) { setAvs(new Map()); return; }
    let on = true; setLoading(true); setAvErr("");
    void Promise.all(shown.map(async (r) => { const { data, error: e } = await supabase.rpc("resource_availability", { p_kind: r.kind, p_id: r.id, p_from: from, p_to: to });
      if (e) throw new Error(e.message); return [r.kind + r.id, data as MAv] as const; }))
      .then((list) => { if (on) setAvs(new Map(list)); }, (e: Error) => { if (on) { setAvs(new Map()); setAvErr(e.message); } })
      .finally(() => { if (on) setLoading(false); });
    return () => { on = false; };
  }, [from, to, resKey]); // eslint-disable-line react-hooks/exhaustive-deps -- res is keyed by resKey
  const byDate = useMemo(() => { const m = new Map<string, Map<string, MAv["days"][number]>>(); for (const [k, av] of avs) m.set(k, new Map(av.days.map((d) => [d.date, d]))); return m; }, [avs]);
  const st = (r: MRes, date: string, s = bStart, e = bEnd) => mState(avs.get(r.kind + r.id), byDate.get(r.kind + r.id), date, s, e, b.id, r.kind);
  const [day, setDay] = useState<string | null>(null);
  const badge = (r: MRes, x: MSt) => <span key={r.kind + r.id} title={`${r.name}: ${M_WORD[x.s]}${x.s === "free" ? "" : ` (${x.why})`}`} className={`rounded border px-0.5 text-[9px] font-bold leading-tight ${M_LOOK[x.s]}`}>{resTag(r)}</span>;
  const dayExtra = (d: string) => { if (d <= b.today || !avs.size) return null;
    const row = (kind: MRes["kind"]) => shown.filter((r) => r.kind === kind).map((r) => { const x = st(r, d); return x ? badge(r, x) : null; });
    return <span className="mt-auto flex flex-col gap-0.5 pt-0.5" data-testid="bd-month-avail"><span className="flex flex-wrap gap-0.5">{row("trainer")}</span><span className="flex flex-wrap gap-0.5">{row("room")}</span></span>; };
  const role = (r: MRes) => r.role === "batch" ? "this batch" : r.role === "backup" ? "backup" : "course";
  const legend = (kind: MRes["kind"]) => <div className="flex flex-wrap items-center gap-1.5">
    <span className="w-16 font-semibold text-foreground-700">{kind === "trainer" ? "Trainers" : "Rooms"}</span>
    {shown.filter((r) => r.kind === kind).map((r) => <span key={r.id} className="inline-flex items-center gap-1 rounded-full border border-background-200 bg-white px-1.5 py-0.5">
      <b className="rounded bg-background-100 px-0.5 text-[10px]">{resTag(r)}</b>{r.name}<span className="text-foreground-400">· {role(r)}</span>
      {r.role === "course" ? <button type="button" onClick={() => setHide(r.kind + r.id, true)} aria-label={`Hide ${r.name} from this view`} title="Hide from this view (nothing changes on the course)" data-testid="bd-month-hide"
        className="ml-0.5 text-foreground-400 hover:text-red-700"><i className="ri-close-line" aria-hidden="true" /></button> : null}
      {r.role === "backup" && onRemoveBackup ? <button type="button" onClick={() => onRemoveBackup(r.kind, r.id, r.name)} aria-label={`Remove ${r.name} from the backups`} title="Remove from the backups" data-testid="bd-month-backup-remove"
        className="ml-0.5 text-foreground-400 hover:text-red-700"><i className="ri-close-line" aria-hidden="true" /></button> : null}</span>)}
    {onResources ? <button type="button" onClick={() => onResources(kind)} data-testid={`bd-month-change-${kind}`} className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-primary-400 px-2 py-0.5 font-semibold text-primary-700 hover:bg-primary-50">
      <i className="ri-arrow-left-right-line" aria-hidden="true" />Add / change {kind}</button> : null}
    {hiddenList.some((r) => r.kind === kind) ? <button type="button" onClick={() => hiddenList.filter((r) => r.kind === kind).forEach((r) => setHide(r.kind + r.id, false))} data-testid={`bd-month-unhide-${kind}`}
      title={hiddenList.filter((r) => r.kind === kind).map((r) => r.name).join(", ")} className="font-semibold text-primary-700 hover:underline">
      Show {hiddenList.filter((r) => r.kind === kind).length} hidden</button> : null}</div>;
  const dayCls = day ? live.filter((c) => c.date === day) : [];
  const [moveId, setMoveId] = useState("");
  return <div className="space-y-2" data-testid="bd-month-availability">
    <div className="space-y-1.5 rounded-lg border border-background-200 bg-background-50 p-2 text-xs">
      {legend("trainer")}{legend("room")}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <span className="font-semibold text-foreground-700">Free at</span>
        <div className="inline-flex overflow-hidden rounded-md border border-background-300">{M_BLOCKS.map(([label, a], i) => <button key={label} type="button" aria-pressed={blk === i} onClick={() => setBlk(i)}
          className={`px-2 py-1 text-[11px] font-semibold ${blk === i ? "bg-primary-600 text-white" : "bg-white text-foreground-700 hover:bg-background-100"}`}>{label} <span className="font-normal">{clk(a)}–{clk(fromM(toM(a) + usual.len))}</span></button>)}</div>
        {(["free", "busy"] as const).map((k) => <span key={k} className="inline-flex items-center gap-1"><span className={`h-2.5 w-2.5 rounded-sm border ${M_LOOK[k]}`} aria-hidden="true" />{M_WORD[k]}</span>)}
        {loading ? <span className="text-foreground-500">Reading who is free…</span> : null}
      </div>
      {avErr ? <p role="alert" className="text-red-700">Who is free could not be read: {avErr}</p> : null}
    </div>
    <ClassMonth classes={live} type={b.type} today={b.today} can={can} picked={picked} onPick={onPick} onDropDay={onDropDay}
      onDay={(d) => { setDay(d); setMoveId(""); }} dayExtra={dayExtra} onRange={(f, t) => setRange((o) => (o && o[0] === f && o[1] === t ? o : [f, t]))}
      hint={can ? "Tap a class to reschedule it, drag it to a day with its trainer and room free, or tap a day to see who is free all day." : "Tap a day to see who is free."} />
    {day ? <Modal open title={`Who is free · ${fmt(day)}`} onClose={() => setDay(null)}>
      <div className="space-y-3 text-sm" data-testid="bd-month-day">
        {dayCls.length ? <div><p className="text-xs font-semibold text-foreground-700">This batch that day</p>
          <ul className="mt-1 space-y-1">{dayCls.map((c) => <li key={c.id}><button type="button" onClick={() => { setDay(null); onPick(c); }} className="flex w-full items-center gap-2 rounded-lg border border-background-300 bg-white px-3 py-2 text-left text-xs hover:bg-background-50">
            <b>{clk(c.start)}–{clk(c.end)}</b><span className="min-w-0 flex-1 truncate">{c.unit ?? ""} · {c.trainer ?? "No trainer"} · {c.room ?? "No room"}</span>{can ? <span className="font-semibold text-primary-700">Reschedule</span> : null}</button></li>)}</ul></div> : null}
        <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-xs">
          <thead><tr><th className="pb-1 text-left font-semibold text-foreground-500">Trainer / room</th>{M_BLOCKS.map(([label, a]) => <th key={label} className="pb-1 text-center font-semibold text-foreground-500">{label}<span className="block font-normal">{clk(a)}–{clk(fromM(toM(a) + usual.len))}</span></th>)}</tr></thead>
          <tbody>{res.map((r) => <tr key={r.kind + r.id} className="border-t border-background-100">
            <th className="py-1 pr-2 text-left font-semibold text-foreground-900"><i className={`${r.kind === "trainer" ? "ri-user-line" : "ri-door-open-line"} mr-1 text-foreground-400`} aria-hidden="true" />{r.name}<span className="block text-[10px] font-normal text-foreground-500">{role(r)}</span></th>
            {M_BLOCKS.map(([label, a]) => { const x = st(r, day, a, fromM(toM(a) + usual.len));
              return <td key={label} className="p-0.5 text-center">{x ? <span title={x.why} className={`flex min-h-7 flex-col items-center justify-center rounded-md border px-1 text-[10px] font-semibold ${M_LOOK[x.s]}`}>
                {x.s === "free" ? <i className="ri-check-line text-base" aria-hidden="true" /> : M_WORD[x.s]}{x.s !== "free" ? <span className="block truncate font-normal">{x.why}</span> : null}</span> : <span className="text-foreground-300">·</span>}</td>; })}</tr>)}</tbody>
        </table></div>
        {!avs.size ? <p className="text-xs text-foreground-500">{avErr ? `Who is free could not be read: ${avErr}` : "Reading who is free…"}</p> : null}
        {can && day > b.today ? <div className="flex flex-wrap items-end gap-2 border-t border-background-200 pt-3">
          <label className="min-w-0 flex-1 text-xs font-semibold text-foreground-700">Move a class to this day
            <SearchableSelect className={inp} value={moveId} onChange={(e) => setMoveId(e.target.value)}><option value="">Pick a class</option>
              {live.filter((c) => c.date !== day && c.date > b.today).slice(0, 150).map((c) => <option key={c.id} value={c.id}>{fmt(c.date)} {clk(c.start)}–{clk(c.end)} · {c.unit ?? ""}</option>)}</SearchableSelect></label>
          <button type="button" className={primary} disabled={!moveId} onClick={() => { const c = live.find((x) => x.id === moveId); if (!c) return; const d = day; setDay(null); onDropDay(c, d); }}>Move here…</button></div> : null}
      </div>
    </Modal> : null}
  </div>;
}

export function BatchClassesView({ b, rooms, staff, onDone, extra, focusClass }: { b: BatchView; rooms: Pick[]; staff: Pick[]; onDone: (m: string) => void; extra?: ReactNode; focusClass?: string | null }) {
  // RESCHEDULE-ONLY (owner 2026-12-15: "remove month view and allow only reschedule view only"): the Classes tab is the Reschedule view only
  // (no Month / List tabs); someone who cannot reschedule sees the list of coming classes. Add / change trainer / room sit beside the backups.
  // rule-policy: technical reschedule-only 2026-12-15 owner (RESCHEDULE-ONLY): layout only; no configurable value.
  const [picked, setPicked] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dlg>(null);
  const [res, setRes] = useState<{ only: "room" | "trainer"; c?: BatchClass } | null>(null);
  const can = b.canManage;
  const view: "list" | "reschedule" = can ? "reschedule" : "list";
  // BATCH-BACKUPS (owner 2026-12-15: "how about if u want to just add someone" -> a backup list; "Move up and also add Backup Room also"):
  // the batch's backup trainers and rooms on the Week / List / Reschedule row, "+ Add" (a drawer to pick from) and ✕ to remove; a list only
  // (nothing booked, no class, student or assessment access).
  // rule-policy: technical batch-backups 2026-12-15 owner (BATCH-BACKUPS): batch_backup_list / _set; no configurable value.
  type Bk = { id: string; name: string; active: boolean };
  const [backups, setBackups] = useState<{ trainers: Bk[]; rooms: Bk[] }>({ trainers: [], rooms: [] });
  // owner 2026-12-15 ("only assign trainer and room should be visible"): the course's confirmed trainers / rooms only (batch_backup_candidates)
  const [cands, setCands] = useState<{ trainers: { id: string; name: string }[]; rooms: { id: string; name: string }[] } | null>(null);
  const [addBackup, setAddBackup] = useState<"trainer" | "room" | null>(null); const [bq, setBq] = useState(""); const [bErr, setBErr] = useState(""); const [bBusy, setBBusy] = useState(false);
  const bkSet = (d: unknown) => { const x = (d ?? {}) as { trainers?: Bk[]; rooms?: Bk[] }; setBackups({ trainers: x.trainers ?? [], rooms: x.rooms ?? [] }); };
  // the database functions missing (migration 20261215130000 not applied): "+ Add" greyed with why, no misleading empty list
  const [bkMissing, setBkMissing] = useState(false);
  // BACKUP-REMOVE (owner 2026-12-15: "allow me to delete trainer and room also from backup"): ✕ on a backup (the row above the calendar and the
  // Month legend) asks first in a drawer, then takes it off the list (batch_backup_set off; classes keep their room / trainer).
  // rule-policy: technical backup-remove 2026-12-15 owner (BACKUP-REMOVE): confirm then batch_backup_set; no configurable value.
  const [rmBk, setRmBk] = useState<{ kind: "trainer" | "room"; id: string; name: string } | null>(null);
  const missingFn = (e: { code?: string; message?: string } | null) => !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message ?? ""));
  useEffect(() => { let live = true; void supabase.rpc("batch_backup_list", { p_batch: b.id }).then(({ data, error: e }) => { if (!live) return; setBkMissing(missingFn(e)); if (data) bkSet(data); }); return () => { live = false; }; }, [b.id]); // eslint-disable-line react-hooks/exhaustive-deps -- bkSet only sets state
  useEffect(() => { if (!addBackup) return; let live = true; setCands(null);
    void supabase.rpc("batch_backup_candidates", { p_batch: b.id }).then(({ data, error: e }) => { if (!live) return; if (e) { if (missingFn(e)) setBkMissing(true); else setBErr(e.message); setCands({ trainers: [], rooms: [] }); return; }
      const x = (data ?? {}) as { trainers?: { id: string; name: string }[]; rooms?: { id: string; name: string }[] }; // the batch's own trainer / room is not a backup
      setCands({ trainers: (x.trainers ?? []).filter((y) => y.id !== b.trainerId), rooms: (x.rooms ?? []).filter((y) => y.id !== b.roomId) }); });
    return () => { live = false; }; }, [addBackup, b.id, b.trainerId, b.roomId]);
  const backupSet = async (kind: "trainer" | "room", id: string, on: boolean) => {
    setBBusy(true); setBErr("");
    const { data, error: e } = await supabase.rpc("batch_backup_set", { p_batch: b.id, p_kind: kind, p_id: id, p_on: on });
    setBBusy(false);
    if (e) { setBErr(e.message); return false; }
    bkSet(data); setAddBackup(null); setBq(""); return true;
  };
  const bkGroup = (kind: "trainer" | "room") => { const list = kind === "trainer" ? backups.trainers : backups.rooms;
    return <span className="inline-flex flex-wrap items-center gap-1" data-testid={`bd-backup-${kind}s`}>
      <span className="font-semibold text-foreground-700">Backup {kind}s</span>
      {list.map((x) => <span key={x.id} className="inline-flex items-center gap-1 rounded-full border border-background-300 bg-white px-2 py-0.5 font-semibold text-foreground-800">
        <i className={`${kind === "trainer" ? "ri-user-shared-line" : "ri-door-open-line"} text-foreground-500`} aria-hidden="true" />{x.name}{x.active ? null : <span className="font-normal text-amber-800">(not active)</span>}
        {can ? <button type="button" disabled={bBusy} onClick={() => setRmBk({ kind, id: x.id, name: x.name })} aria-label={`Remove ${x.name}`} className="text-foreground-400 hover:text-red-700"><i className="ri-close-line" aria-hidden="true" /></button> : null}</span>)}
      {!list.length && !can ? <span className="text-foreground-500">None</span> : null}
      {can ? <button type="button" onClick={() => setAddBackup(kind)} disabled={bkMissing} title={bkMissing ? "Backups need a database update that is not released yet." : undefined} data-testid={`bd-backup-add-${kind}`} className="disabled:cursor-not-allowed disabled:opacity-50 inline-flex items-center gap-0.5 rounded-full border border-dashed border-primary-400 px-2 py-0.5 font-semibold text-primary-700 hover:bg-primary-50">
        <i className="ri-add-line" aria-hidden="true" />Add</button> : null}</span>; };
  const upcoming = useMemo(() => b.classes.filter((c) => !c.past), [b]);
  const firstClass = upcoming.find((c) => !c.soft) ?? upcoming[0] ?? null;
  useEffect(() => {
    if (!focusClass) return;
    const c = b.classes.find((x) => x.id === focusClass.split("#")[0]);
    if (c && can) setDialog({ kind: "resched", cls: c, scope: "once" });
    // only when the class to open changes, not on every reload of the batch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusClass]);
  const done = (m: string) => { setDialog(null); setPicked(null); onDone(m); };
  return <section className="space-y-2" data-testid="batch-classes">
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">{bkGroup("trainer")}{bkGroup("room")}
        {can ? (["trainer", "room"] as const).map((k) => <button key={k} type="button" onClick={() => setRes({ only: k })} data-testid={`bd-change-${k}`}
          className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-primary-400 px-2 py-0.5 font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-arrow-left-right-line" aria-hidden="true" />Add / change {k}</button>) : null}
        {bErr && !addBackup && !rmBk ? <span role="alert" className="text-red-700">{bErr}</span> : null}</div>
      {b.attention.noRoomOrTrainer ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{b.attention.noRoomOrTrainer} without room or trainer</span> : null}
      {/* PANEL-DECLUTTER (owner 2026-12-15: "its opening something which is not making any sence"): no Change weekly days / Shift batch here;
          a class's sheet (tap a tick, then a date) has Move, Swap trainer / room and From here on. */}
    </div>
    {can && extra ? <div className="flex justify-end">{extra}</div> : null}
    {!upcoming.length ? <p className="text-sm text-foreground-500">No upcoming classes.</p> : view === "reschedule"
      ? <RescheduleView key={picked ?? "first"} b={b} rooms={rooms} staff={staff} onDone={done} startClass={picked} />
      : <ul className="divide-y divide-background-100 rounded-lg border border-background-200 bg-white">{upcoming.slice(0, 200).map((c) =>
          <ClassRow key={c.id} c={c} can={can} onReschedule={(x) => setDialog({ kind: "resched", cls: x, scope: "once" })} />)}</ul>}
    {dialog?.kind === "resched" ? <RescheduleDrawer batch={b} cls={dialog.cls} scope={dialog.scope} date0={dialog.date} rooms={rooms} staff={staff} onClose={() => setDialog(null)}
      onDone={done} onFromHere={(id) => setDialog({ kind: "fromHere", sessionId: id })} /> : null}
    {addBackup ? <Modal open title={`Add a backup ${addBackup}`} onClose={() => { setAddBackup(null); setBq(""); setBErr(""); }}>
      <div className="space-y-2 text-sm" data-testid="bd-backup-pick">
        <p className="text-xs text-foreground-600">Only this course&rsquo;s {addBackup}s are listed. A backup {addBackup} is listed on this batch and offered first when you change the {addBackup}. Nothing is booked{addBackup === "trainer" ? " and they get no class, student or assessment access" : ""} until you put {addBackup === "trainer" ? "them" : "it"} on a class.</p>
        <input className={inp} placeholder={addBackup === "trainer" ? "Search staff" : "Search rooms"} value={bq} onChange={(e) => setBq(e.target.value)} autoFocus />
        {bErr ? <p role="alert" className="text-xs text-red-700">{bErr}</p> : null}
        {bkMissing ? <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Backup trainers and rooms need a database update that is not released yet (migration 20261215130000). They work once it is applied.</p>
          : !cands ? <p className="text-xs text-foreground-500">Reading this course&rsquo;s {addBackup}s…</p>
          : !(addBackup === "trainer" ? cands.trainers : cands.rooms).length ? <p className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-xs text-foreground-700">
            No other {addBackup} is linked to this course. Link {addBackup === "trainer" ? "trainers on the course's Trainers tab" : "rooms on the course's Rooms tab"} first.</p> : null}
        <ul className="max-h-[60vh] space-y-1 overflow-y-auto">{(addBackup === "trainer" ? cands?.trainers ?? [] : cands?.rooms ?? []).filter((x) => x.name.toLowerCase().includes(bq.trim().toLowerCase())).map((x) =>
          <li key={x.id}><button type="button" disabled={bBusy} onClick={() => void backupSet(addBackup, x.id, true)} className="flex w-full items-center gap-2 rounded-lg border border-background-300 bg-white px-3 py-2 text-left hover:bg-background-50 disabled:opacity-50">
            <i className={`${addBackup === "trainer" ? "ri-user-add-line" : "ri-door-open-line"} text-primary-600`} aria-hidden="true" /><span className="font-semibold text-foreground-900">{x.name}</span></button></li>)}</ul>
      </div>
    </Modal> : null}
    {rmBk ? <Modal open title={`Remove a backup ${rmBk.kind}`} onClose={() => { setRmBk(null); setBErr(""); }} footer={<div className="flex flex-wrap justify-end gap-2">
      <button type="button" className={btn} onClick={() => { setRmBk(null); setBErr(""); }}>Cancel</button>
      <button type="button" disabled={bBusy} data-testid="bd-backup-remove-yes" onClick={() => { const x = rmBk; void backupSet(x.kind, x.id, false).then((ok) => { if (ok) setRmBk(null); }); }}
        className="inline-flex items-center gap-1 rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">{bBusy ? "Removing…" : `Yes, remove ${rmBk.name}`}</button></div>}>
      <div className="space-y-2 text-sm" data-testid="bd-backup-remove">
        <p className="text-foreground-800">Remove <b>{rmBk.name}</b> from this batch&rsquo;s backup {rmBk.kind}s?</p>
        <p className="text-xs text-foreground-600">Only the backup list changes. Classes that already have {rmBk.kind === "trainer" ? "this trainer" : "this room"} keep {rmBk.kind === "trainer" ? "them" : "it"}; change those with Add / change {rmBk.kind}. You can add {rmBk.kind === "trainer" ? "them" : "it"} back any time.</p>
        {bErr ? <p role="alert" className="text-xs text-red-700">{bErr}</p> : null}
      </div>
    </Modal> : null}
    {res ? <BatchResourcesDialog batchId={b.id} sessionId={res.c?.id ?? null} sessionDate={res.c?.date ?? null} only={res.only} onClose={() => setRes(null)} onDone={(m) => { setRes(null); done(m); }} /> : null}
    {dialog?.kind === "fromHere" ? <RescheduleClassDialog sessionId={dialog.sessionId} startMode="from_here" onClose={() => setDialog(null)} onDone={done} /> : null}
  </section>;
}

/** The batch's classes on their own (Cohorts batch view): loads the batch and shows BatchClassesView. */
export function BatchClassesPanel({ batchId }: { batchId: string }) {
  const [b, setB] = useState<BatchView | null>(null); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const { rooms, staff } = useRoomsStaff();
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("batch_drawer", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    setB(data as BatchView); setError("");
  }, [batchId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  if (error && !b) return <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>;
  if (!b) return <LoadingState variant="table" rows={4} columns={3} label="Loading the classes" />;
  return <div className="space-y-2">
    {notice ? <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-900">{notice}</p> : null}
    <BatchClassesView b={b} rooms={rooms} staff={staff} onDone={(m) => { setNotice(m); void load(); }} />
  </div>;
}

/** Reschedule one class from another screen (Timetable): loads its batch and opens the Reschedule drawer on it. */
export function ClassRescheduleDrawer({ batchId, sessionId, onClose, onDone }: { batchId: string; sessionId: string; onClose: () => void; onDone: (m: string) => void }) {
  const [b, setB] = useState<BatchView | null>(null); const [error, setError] = useState(""); const [fromHere, setFromHere] = useState<string | null>(null);
  const { rooms, staff } = useRoomsStaff();
  useEffect(() => {
    let live = true;
    void supabase.rpc("batch_drawer", { p_batch: batchId }).then(({ data, error: e }) => { if (!live) return; if (e) setError(e.message); else setB(data as BatchView); });
    return () => { live = false; };
  }, [batchId]);
  const cls = b?.classes.find((c) => c.id === sessionId) ?? null;
  if (fromHere) return <RescheduleClassDialog sessionId={fromHere} startMode="from_here" onClose={onClose} onDone={onDone} />;
  if (!b || !cls) return <Modal open title="Reschedule" onClose={onClose}>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : !b ? <LoadingState variant="list" rows={3} label="Loading the class" />
      : <p className="text-sm text-foreground-700">This class is not one of the batch&apos;s coming classes, so it can&apos;t be rescheduled here.</p>}
  </Modal>;
  if (!b.canManage) return <Modal open title="Reschedule" onClose={onClose}><p className="text-sm text-foreground-700">Only an Admin or RTO Manager can reschedule a class.</p></Modal>;
  return <RescheduleDrawer batch={b} cls={cls} scope="once" rooms={rooms} staff={staff} onClose={onClose} onDone={onDone} onFromHere={setFromHere} />;
}

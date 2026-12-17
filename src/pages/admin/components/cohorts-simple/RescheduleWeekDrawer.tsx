// RESCHEDULE-WEEK-FROM (owner 2026-12-17: "allow me to reschedule class,trainer and room and time from here"; "cant change past nor whole
// batch we can change future so give option of from a date only"; "i like this view only plz"): a batch's class times, trainer and room
// change from a date picked (tomorrow at the earliest) on the same grid as Move and New batch (NewBatchSlotGrid: a green tick for a free
// trainer and a free room in a block); the batch's own classes count as free (course_slot_check_except). Saved by batch_week_reschedule:
// classes from that date are laid again; past, hand-changed and attended classes stay.
// rule-policy: technical reschedule-week-from 2026-12-17 owner (RESCHEDULE-WEEK-FROM): class times change from a future date only; the database checks the save; no configurable value.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import type { BatchSide } from "@/pages/admin/lib/batchWeek";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";
import { RefusalBanner, Skeleton } from "./batchKit";
import { addDays, btnPrimary, btnSoft, day, dayName, field, hm, melbourneToday, refusal } from "./batchUtil";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import { courseTrainersList } from "@/pages/admin/lib/courseTrainers";
import type { BatchClass } from "@/pages/admin/lms/BatchDrawer";

type Week = { type: string; calendar: string | null; courseId: string; active: boolean;
  sessions: { weekday: number; startTime: string; endTime: string; type: string; roomId: string | null; room: string | null; trainerId: string | null; trainer: string | null }[] };
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function RescheduleWeekDrawer({ batchId, name, onClose, onDone }: { batchId: string; name: string; onClose: () => void; onDone: (message: string) => void }) {
  const tomorrow = addDays(melbourneToday(), 1);
  const [w, setW] = useState<Week | null>(null);
  const [draft, setDraft] = useState<WeekRow[]>([]);
  const [from, setFrom] = useState(tomorrow);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  // ONE-CLASS-OR-FROM (owner 2026-12-17: "its not allowing one class reschedule"): From a date (every class) or One class (the class grid)
  const [mode, setMode] = useState<"from" | "one">("from");
  const [classes, setClasses] = useState<BatchClass[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (mode !== "one") return;
    let live = true;
    void supabase.rpc("batch_drawer", { p_batch: batchId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(refusal(e)); return; }
      setClasses(((data as { classes?: BatchClass[] } | null)?.classes ?? []).filter((c) => !c.past && c.status !== "cancelled").slice(0, 40));
    });
    return () => { live = false; };
  }, [mode, batchId, reload]);
  // names for the rooms and trainers picked on the grid (Now vs New)
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!w?.courseId) return;
    let live = true;
    void Promise.all([courseTrainersList(w.courseId).catch(() => []),
      supabase.from("classrooms").select("id, name").eq("is_active", true).then((r) => (r.data ?? []) as { id: string; name: string }[])]).then(([tr, rooms]) => {
      if (live) setNames(Object.fromEntries([...tr.map((t) => [t.staffId, t.name]), ...rooms.map((r) => [r.id, r.name])]));
    });
    return () => { live = false; };
  }, [w?.courseId]);
  useEffect(() => {
    let live = true;
    void supabase.rpc("batch_week_get", { p_batch: batchId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(refusal(e)); return; }
      const x = data as Week;
      setW(x);
      setDraft(x.sessions.map((r) => ({ weekday: r.weekday, start: r.startTime, end: r.endTime, type: (r.type === "practical" ? "practical" : r.type === "assessment" ? "assessment" : "theory"), roomId: r.roomId ?? "", trainerId: r.trainerId ?? "" })));
    });
    return () => { live = false; };
  }, [batchId]);
  const side = (w ? `${w.calendar === "voe" ? "voe" : "coe"}${w.type === "prerequisite" ? "_prereq" : ""}` : "coe") as BatchSide;
  const ready = draft.length > 0 && draft.every((r) => r.roomId && r.trainerId) && from >= tomorrow;
  const save = async () => {
    setBusy(true); setError(null);
    const { data, error: e } = await supabase.rpc("batch_week_reschedule", { p_batch: batchId, p_from: from,
      p_week: draft.map((r) => ({ weekday: r.weekday, startTime: r.start, endTime: r.end, type: r.type, roomId: r.roomId, trainerId: r.trainerId })) });
    setBusy(false);
    if (e) { setError(refusal(e)); return; }
    const out = data as { classes: number; from: string };
    onDone(`${name}: ${out.classes} class${out.classes === 1 ? "" : "es"} from ${day(out.from)} on the new times; earlier classes stay as they were.`);
  };
  return <Drawer title={`Reschedule · ${name}`} width="wide" onClose={onClose} testId="reschedule-week">
    <div className="space-y-4">
      <RefusalBanner error={error} onClose={() => setError(null)} />
      <div className="grid max-w-md grid-cols-2 gap-1 rounded-xl bg-background-100 p-1" role="radiogroup" aria-label="What to reschedule">
        {([["from", "From a date", "Every class from then on"], ["one", "One class", "Just one class, or it and later ones"]] as const).map(([id, label, help]) =>
          <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)} data-testid={`reschedule-mode-${id}`}
            className={`rounded-lg px-2 py-1.5 text-center ${mode === id ? "bg-white font-semibold text-primary-800 shadow-sm" : "text-foreground-700 hover:bg-white/60"}`}>
            <span className="block text-sm">{label}</span><span className="block text-[11px] font-normal text-foreground-500">{help}</span></button>)}
      </div>
      {mode === "one" ? (!classes ? <Skeleton className="h-40 w-full" /> : !classes.length ? <p className="text-sm text-foreground-600">No class booked ahead.</p>
        : <ul className="divide-y divide-background-100 overflow-hidden rounded-2xl border border-background-200 bg-white" data-testid="reschedule-one-list">
          {classes.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
            <span className="w-28 shrink-0 font-medium">{dayName(c.date)}</span>
            <span className="w-24 shrink-0 tabular-nums text-foreground-600">{hm(c.start)}–{hm(c.end)}</span>
            <span className="min-w-0 flex-1 truncate text-foreground-600">{[c.room, c.trainer].filter(Boolean).join(" · ") || "No room or trainer"}</span>
            <button type="button" className={btnSoft} onClick={() => setMoving(c.id)} data-testid="class-reschedule"><i className="ri-calendar-event-line" aria-hidden="true" />Reschedule</button>
          </li>)}</ul>) : <>
      <label className="block max-w-xs text-sm font-semibold text-foreground-800">From
        <input type="date" className={field} value={from} min={tomorrow} onChange={(e) => setFrom(e.target.value < tomorrow ? tomorrow : e.target.value)} data-testid="reschedule-from" />
        <span className="mt-1 block text-xs font-normal text-foreground-500">Classes before this date stay as they are.</span></label>
      {w && w.active ? <NowVsNew now={w.sessions} next={draft} names={names} /> : null}
      {!w ? <Skeleton className="h-64 w-full" />
        : !w.active ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">This batch is inactive: it has no class times. Move a student in to set them.</p>
        : <NewBatchSlotGrid key={from} courseId={w.courseId} side={side} week={draft} onChange={setDraft} onStaff={() => undefined} disabled={busy}
            from={from} exceptBatch={batchId} testId="reschedule-week-grid" masterDays />}
      </>}
      {mode === "from" ? <div className="flex justify-end gap-2 border-t border-background-200 pt-3">
        <button type="button" className={btnSoft} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className={btnPrimary} onClick={() => void save()} disabled={busy || !ready} data-testid="reschedule-week-save">{busy ? "Saving…" : `Save from ${day(from)}`}</button>
      </div> : null}
      {moving ? <RescheduleClassDialog sessionId={moving} onClose={() => setMoving(null)} onDone={(m) => { setMoving(null); setReload((n) => n + 1); onDone(m); }} /> : null}
    </div>
  </Drawer>;
}

/** NOW-VS-NEW (owner 2026-12-17: "show properly what is currently selected so doesnt confuse user"): per day, the saved class time, room and
 *  trainer next to what is picked on the grid; a changed day is highlighted. Display only. */
function NowVsNew({ now, next, names }: { now: Week["sessions"]; next: WeekRow[]; names: Record<string, string> }) {
  const days = [...new Set([...now.map((x) => x.weekday), ...next.map((x) => x.weekday)])].sort((a, b) => a - b);
  const roomName = new Map(now.filter((x) => x.roomId).map((x) => [x.roomId!, x.room ?? "Room"]));
  const trainerName = new Map(now.filter((x) => x.trainerId).map((x) => [x.trainerId!, x.trainer ?? "Trainer"]));
  const line = (rows: { start: string; end: string; roomId: string | null; trainerId: string | null; room?: string | null; trainer?: string | null }[]) => rows.length
    ? rows.map((r) => `${hm(r.start)}–${hm(r.end)} · ${r.room ?? (r.roomId ? names[r.roomId] ?? roomName.get(r.roomId) ?? "a room" : "no room")} · ${r.trainer ?? (r.trainerId ? names[r.trainerId] ?? trainerName.get(r.trainerId) ?? "a trainer" : "no trainer")}`).join(", ")
    : "No class";
  return <div className="overflow-hidden rounded-xl border border-background-200 bg-white text-sm" data-testid="reschedule-now-new">
    <div className="grid grid-cols-[4rem_1fr_1fr] bg-background-50 px-3 py-1.5 text-xs font-semibold text-foreground-600"><span>Day</span><span>Now (saved)</span><span>New (picked below)</span></div>
    {days.map((d) => {
      const a = now.filter((x) => x.weekday === d).map((x) => ({ start: x.startTime, end: x.endTime, roomId: x.roomId, trainerId: x.trainerId, room: x.room, trainer: x.trainer }));
      const b = next.filter((x) => x.weekday === d).map((x) => ({ start: x.start, end: x.end, roomId: x.roomId || null, trainerId: x.trainerId || null }));
      const key = (r: { start: string; roomId: string | null; trainerId: string | null }[]) => r.map((x) => `${x.start.slice(0, 5)}|${x.roomId}|${x.trainerId}`).sort().join(",");
      const changed = key(a) !== key(b);
      return <div key={d} className={`grid grid-cols-[4rem_1fr_1fr] gap-2 border-t border-background-100 px-3 py-1.5 ${changed ? "bg-primary-50" : ""}`}>
        <span className="font-semibold text-foreground-900">{DAY_NAMES[d - 1]}</span>
        <span className={changed ? "text-foreground-500 line-through" : "text-foreground-700"}>{line(a)}</span>
        <span className={changed ? "font-semibold text-primary-800" : "text-foreground-500"}>{changed ? line(b) : "Same"}</span>
      </div>; })}
  </div>;
}

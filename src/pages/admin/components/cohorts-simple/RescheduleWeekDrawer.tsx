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
import { addDays, btnPrimary, btnSoft, day, field, melbourneToday, refusal } from "./batchUtil";

type Week = { type: string; calendar: string | null; courseId: string; active: boolean;
  sessions: { weekday: number; startTime: string; endTime: string; type: string; roomId: string | null; trainerId: string | null }[] };

export default function RescheduleWeekDrawer({ batchId, name, onClose, onDone }: { batchId: string; name: string; onClose: () => void; onDone: (message: string) => void }) {
  const tomorrow = addDays(melbourneToday(), 1);
  const [w, setW] = useState<Week | null>(null);
  const [draft, setDraft] = useState<WeekRow[]>([]);
  const [from, setFrom] = useState(tomorrow);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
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
      <label className="block max-w-xs text-sm font-semibold text-foreground-800">From
        <input type="date" className={field} value={from} min={tomorrow} onChange={(e) => setFrom(e.target.value < tomorrow ? tomorrow : e.target.value)} data-testid="reschedule-from" />
        <span className="mt-1 block text-xs font-normal text-foreground-500">Classes before this date stay as they are.</span></label>
      {!w ? <Skeleton className="h-64 w-full" />
        : !w.active ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">This batch is inactive: it has no class times. Move a student in to set them.</p>
        : <NewBatchSlotGrid key={from} courseId={w.courseId} side={side} week={draft} onChange={setDraft} onStaff={() => undefined} disabled={busy}
            from={from} exceptBatch={batchId} testId="reschedule-week-grid" masterDays />}
      <div className="flex justify-end gap-2 border-t border-background-200 pt-3">
        <button type="button" className={btnSoft} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className={btnPrimary} onClick={() => void save()} disabled={busy || !ready} data-testid="reschedule-week-save">{busy ? "Saving…" : `Save from ${day(from)}`}</button>
      </div>
    </div>
  </Drawer>;
}

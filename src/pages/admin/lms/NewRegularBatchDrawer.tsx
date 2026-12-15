// REGULAR-NAMES-MANUAL (owner 2026-12-15: "Lets give regular name R1(Regular) for default allow me to create batches manually too all regular
// batch must follow master calender"): an Admin makes a Regular batch by hand, before any student. Its dates are the master calendar's: the
// intake's first Regular batch starts on a master-calendar unit start; a next one runs beside the first on the same units and dates. Only the
// weekly class time and each day's trainer and room are picked (the same grid as Add to batch). The database names it R<n> (Regular).
// rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): a hand-made Regular batch on the master calendar; no configurable value.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { useSideHours, weekJsonWithStaff, weekShort } from "@/pages/admin/lib/batchWeek";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";

export interface MasterStart { date: string; end?: string; units: string }

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

export default function NewRegularBatchDrawer({ groupId, courseId, cal, nextName, first, starts, beside, onClose, onMade }: {
  groupId: string; courseId: string; cal: "coe" | "voe"; nextName: string;
  /** No Regular batch yet: pick the master-calendar start. Otherwise the new batch runs beside the first one. */
  first: boolean; starts: MasterStart[]; beside?: { name: string; start: string | null; end: string | null };
  onClose: () => void; onMade: (name: string) => void }) {
  const [start, setStart] = useState(first ? starts[0]?.date ?? "" : "");
  const [week, setWeek] = useState<WeekRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hours = useSideHours(courseId, cal);
  const side = cal === "coe" ? "CoE" : "VoE";
  const short = weekShort(week, hours);
  const noStaff = week.some((w) => !w.roomId || !w.trainerId);
  const blocked = busy || (first && !start) || !!short || noStaff;
  const save = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("regular_batch_create", { p_group: groupId, p_start: first ? start : null, p_week: weekJsonWithStaff(week) });
    setBusy(false);
    if (e) { setError(friendlyDbError(e)); return; }
    onMade((data as { name?: string } | null)?.name ?? nextName);
  };
  return <Drawer title={`New Regular batch · ${nextName}`} onClose={onClose} testId="new-regular-batch-drawer"
    actions={<>
      <button type="button" onClick={onClose} className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold text-foreground-700 hover:bg-background-100">Cancel</button>
      <button type="button" disabled={blocked} onClick={() => void save()} data-testid="new-regular-batch-save"
        title={first && !start ? "Pick the start date" : short || (noStaff ? "Pick a trainer and a room for every class" : "")}
        className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Making the batch…" : `Make ${nextName}`}</button></>}>
    <div className="space-y-3">
      <p className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-950">
        <i className="ri-calendar-check-line mr-1" aria-hidden="true" />Every Regular batch follows the master {side} calendar: its units and dates come from it.
        You pick only the class time and each day's trainer and room. The batch keeps them before any student is assigned.</p>
      {first ? <div>
        <p className="mb-1 text-sm font-semibold text-foreground-900">1. Start (a unit start on the master {side} calendar)</p>
        {starts.length ? <div className="grid gap-1.5" role="radiogroup" aria-label="Start date">
          {starts.map((s) => <label key={s.date} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${start === s.date ? "border-primary-400 bg-primary-50" : "border-background-200 hover:bg-background-100"}`}>
            <input type="radio" name="new-reg-start" checked={start === s.date} onChange={() => { setStart(s.date); setWeek([]); }} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">{fmt(s.date)}</span>{s.end ? <span className="text-foreground-600"> to {fmt(s.end)}</span> : null}
              <span className="block text-xs text-foreground-600">{s.units}</span></span></label>)}
        </div> : <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">The master {side} calendar has no unit start ahead. Add the next cycle on Master calendars first.</p>}
      </div> : <p className="rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-800">
        <i className="ri-git-branch-line mr-1" aria-hidden="true" />Runs beside <span className="font-semibold">{beside?.name ?? "the first Regular batch"}</span> on the same units and dates
        {beside?.start ? <> ({fmt(beside.start)}{beside.end ? ` to ${fmt(beside.end)}` : ""})</> : null}, from the next class on.</p>}
      {first && !start ? null : <div>
        <p className="mb-1 text-sm font-semibold text-foreground-900">{first ? "2. " : ""}Class time, trainer and room</p>
        <NewBatchSlotGrid courseId={courseId} side={cal} week={week} onChange={setWeek} onStaff={() => undefined} disabled={busy} from={first ? start : [beside?.start ?? "", new Date().toISOString().slice(0, 10)].sort()[1]} testId="new-regular-batch-grid" masterDays />
        {week.length && (short || noStaff) ? <p className="mt-1 text-xs text-amber-800">{short || "Pick a trainer and a room for every class."}</p> : null}
      </div>}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    </div>
  </Drawer>;
}

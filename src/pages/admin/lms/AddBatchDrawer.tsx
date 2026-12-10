// AUTO-PARALLEL-BATCH (owner 2026-12-08, step 6 of resource links): "Add batch" when every Regular batch of an intake side is full. The extra
// batch is suggested by parallel_week_suggest (same class days and classes per day as the first batch; same time first, else the nearest
// start within 3 h; another trainer; rooms and trainers checked over 8 weeks), shown in the Week preview with an editable name and seats,
// and made by parallel_batch_add (which checks it again). Nothing is made until "Create batch".
// rule-policy: technical auto-parallel-batch 2026-12-08 owner (AUTO-PARALLEL-BATCH): the extra batch's week suggested from the first batch and the course's links; no configurable value.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { blockProblems, parallelBatchAdd, parallelWeekSuggest, weekHours, type ParallelSuggestion, type WeekBlock } from "@/pages/admin/lib/weekSuggest";
import WeekPreview from "./WeekPreview";

export type MadeBatch = { batchId: string; name: string; classes: number };

export default function AddBatchDrawer({ groupId, type = "regular", onClose, onCreated, layer }: { groupId: string; type?: "regular" | "prerequisite";
  onClose: () => void; onCreated: (made: MadeBatch) => void; layer?: string }) {
  const [sugg, setSugg] = useState<ParallelSuggestion | null>(null);
  const [blocks, setBlocks] = useState<WeekBlock[]>([]);
  const [name, setName] = useState("");
  const [seats, setSeats] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setBusy(true); setError("");
    parallelWeekSuggest(groupId, type).then((s) => {
      if (!live) return;
      setSugg(s); setBlocks(s.blocks); setName(s.name ?? ""); setSeats(s.seats != null ? String(s.seats) : "");
    }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "The extra batch could not be suggested."); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [groupId, type]);
  const seatsN = seats.trim() ? Number(seats) : null;
  const problems = [
    ...(!name.trim() ? ["Give the batch a name."] : []),
    ...(seatsN !== null && (!Number.isInteger(seatsN) || seatsN < 1) ? ["Seats must be a whole number, 1 or more."] : []),
    ...(sugg && !blocks.length ? ["The week has no classes."] : []),
    ...blockProblems(blocks),
  ];
  const create = async () => {
    if (busy || problems.length) return;
    setBusy(true); setError("");
    try { onCreated(await parallelBatchAdd(groupId, type, name.trim(), seatsN, blocks)); }
    catch (e) { setError(e instanceof Error ? e.message : "The batch was not created."); setBusy(false); }
  };
  const field = "mt-1 w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm font-normal";
  return <Drawer title={`Add ${type === "regular" ? "a Regular" : "a PreReq"} batch`} onClose={() => { if (!busy || !sugg) onClose(); }} width="narrow" testId="add-batch-drawer" layer={layer}
    actions={<div className="flex justify-end gap-2">
      <button type="button" className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold" onClick={onClose} disabled={busy && !!sugg}>Cancel</button>
      <button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void create()}
        disabled={busy || !sugg || problems.length > 0} data-testid="add-batch-create">{busy && sugg ? "Creating…" : "Create batch"}</button>
    </div>}>
    {!sugg ? (error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>
      : <p className="py-8 text-center text-sm text-foreground-500">Suggesting the extra batch…</p>)
    : <div className="space-y-3">
      <p className="text-xs text-foreground-600">Follows {sugg.sourceName}: the same class days and units, with its own rooms, trainers and times. Weekly hours {String(weekHours(blocks))}.</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
        <label className="text-sm font-semibold text-foreground-800">Name<input value={name} onChange={(e) => setName(e.target.value)} className={field} data-testid="add-batch-name" /></label>
        <label className="text-sm font-semibold text-foreground-800">Seats<input type="number" min={1} inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} placeholder="Room size" className={field} /></label>
      </div>
      {sugg.checkProblem ? <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">{sugg.checkProblem}</p> : null}
      {sugg.unfilled.map((u, i) => <p key={i} className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700">{u.reason}</p>)}
      <WeekPreview blocks={blocks} onChange={setBlocks} courseId={sugg.courseId} seats={seatsN} disabled={busy} />
      {problems.length ? <ul className="list-disc rounded-md border border-amber-200 bg-amber-50 py-1.5 pl-6 pr-2 text-xs text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    </div>}
  </Drawer>;
}

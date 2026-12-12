// NEW-BATCH-FROM-SCRATCH (owner 2026-12-11: "new batch can't inherit main regular batch, we need to set it up from scratch"): "Add batch"
// makes an extra Regular / PreReq batch of the intake side with its name and seats only: it takes the side's units (they follow the master
// calendar) and no classes; its days and times (exactly the side's hours a week, WEEKLY-HOURS-ONLY), trainer and room are set in its week afterwards (parallel_batch_add with an empty week).
// It replaces AUTO-PARALLEL-BATCH (2026-12-08), which copied the first batch's class days.
// rule-policy: technical new-batch-from-scratch 2026-12-11 owner (NEW-BATCH-FROM-SCRATCH): name and seats only; the week is set afterwards; no configurable value.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";

export type MadeBatch = { batchId: string; name: string; classes: number };

export default function AddBatchDrawer({ groupId, type = "regular", onClose, onCreated, layer }: { groupId: string; type?: "regular" | "prerequisite";
  onClose: () => void; onCreated: (made: MadeBatch) => void; layer?: string }) {
  const [name, setName] = useState("");
  const [seats, setSeats] = useState("10");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const seatsN = seats.trim() ? Number(seats) : null;
  const problems = [
    ...(!name.trim() ? ["Give the batch a name."] : []),
    ...(seatsN !== null && (!Number.isInteger(seatsN) || seatsN < 1) ? ["Seats must be a whole number, 1 or more."] : []),
  ];
  const create = async () => {
    if (busy || problems.length) return;
    setBusy(true); setError("");
    try {
      const { data, error: e } = await supabase.rpc("parallel_batch_add", { p_group: groupId, p_type: type, p_name: name.trim(), p_seats: seatsN, p_week: [] });
      if (e) throw new Error(e.message);
      onCreated(data as MadeBatch);
    }
    catch (e) { setError(e instanceof Error ? e.message : "The batch was not created."); setBusy(false); }
  };
  const field = "mt-1 w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm font-normal";
  return <Drawer title={`Add ${type === "regular" ? "a Regular" : "a PreReq"} batch`} onClose={() => { if (!busy) onClose(); }} width="narrow" testId="add-batch-drawer" layer={layer}
    actions={<div className="flex justify-end gap-2">
      <button type="button" className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void create()}
        disabled={busy || problems.length > 0} data-testid="add-batch-create">{busy ? "Creating…" : "Create batch"}</button>
    </div>}>
    <div className="space-y-3">
      <p className="text-xs text-foreground-600">A new batch starts empty: it takes the course&rsquo;s units from the master calendar and nothing else. After Create batch, set its
        days, times, trainer and room in its Session weekly timetable.</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
        <label className="text-sm font-semibold text-foreground-800">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={field} data-testid="add-batch-name" /></label>
        <label className="text-sm font-semibold text-foreground-800">Seats<input type="number" min={1} inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} className={field} /></label>
      </div>
      {problems.length && (name || seats !== "10") ? <ul className="list-disc rounded-md border border-amber-200 bg-amber-50 py-1.5 pl-6 pr-2 text-xs text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    </div>
  </Drawer>;
}

import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { myHours, type TrainerHoursRow } from "@/lib/hrmsApi";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Staff Portal: class hours delivered this or last month (whole weeks), billable and non-billable (TRAINER-BILLABLE-SPLIT), by batch. */
// rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): hours from delivered classes, split by the trainer's billable hours; no configurable value.
export default function MyHoursSummary({ refreshKey = 0 }: { refreshKey?: number }) {
  const [last, setLast] = useState(false);
  const [r, setR] = useState<TrainerHoursRow | null>(null);
  const [error, setError] = useState("");
  const t = new Date();
  const from = last ? iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)) : iso(new Date(t.getFullYear(), t.getMonth(), 1));
  const to = last ? iso(new Date(t.getFullYear(), t.getMonth(), 0)) : iso(t);
  const load = useCallback(async () => {
    // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
    try { setError(""); setR(await myHours(from, to)); } catch (e) { setError(e instanceof Error ? e.message : "Your hours could not be loaded."); }
  }, [from, to]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  return (
    <div className="space-y-3">
      <div className="flex gap-2" role="group" aria-label="Period">
        {[["This month", false], ["Last month", true]].map(([label, v]) => <button key={String(label)} type="button" aria-pressed={last === v} onClick={() => setLast(v as boolean)}
          className={`rounded-full border px-3 py-1 text-xs font-semibold ${last === v ? "border-primary-500 bg-primary-50 text-primary-900" : "border-background-300 text-foreground-700"}`}>{label}</button>)}
      </div>
      {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
      {error ? <p className="text-sm text-primary-700" role="alert">{error}</p> : !r ? <LoadingState variant="panel" rows={2} label="Loading your hours" /> : <>
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
          {[["Billable", r.billable], ["Non-billable", r.nonBillable], ["Total delivered", r.classHours]].map(([label, v]) =>
            <div key={String(label)} className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-600">{label}</p><p className="text-lg font-semibold">{Number(v).toLocaleString("en-AU", { maximumFractionDigits: 2 })} h</p></div>)}
        </div>
        {r.batches.length ? <ul className="text-sm text-foreground-700">{r.batches.map((b) => <li key={b.batchId ?? b.batch}>{b.batch} · <b>{b.hours} h</b> ({b.classes} class{b.classes === 1 ? "" : "es"})</li>)}</ul> : null}
      </>}
    </div>
  );
}

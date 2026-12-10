import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { myHours, type TrainerHoursRow } from "@/lib/hrmsApi";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });

/** Staff Portal: this month's days worked (from punch in / out) and class hours delivered (from the batches they teach). */
// rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value.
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
  const noPunch = r?.flags.filter((f) => f.kind === "class_no_punch") ?? [];
  const noOut = r?.flags.filter((f) => f.kind === "no_punch_out") ?? [];
  return (
    <div className="space-y-3">
      <div className="flex gap-2" role="group" aria-label="Period">
        {[["This month", false], ["Last month", true]].map(([label, v]) => <button key={String(label)} type="button" aria-pressed={last === v} onClick={() => setLast(v as boolean)}
          className={`rounded-full border px-3 py-1 text-xs font-semibold ${last === v ? "border-primary-500 bg-primary-50 text-primary-900" : "border-background-300 text-foreground-700"}`}>{label}</button>)}
      </div>
      {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
      {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : !r ? <p className="text-sm text-foreground-600" role="status">Loading…</p> : <>
        <div className="grid grid-cols-2 gap-2 text-center text-sm">
          {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
          <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-600">Days worked</p><p className="text-lg font-semibold">{r.daysWorked}</p></div>
          {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
          <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-600">Class hours delivered</p><p className="text-lg font-semibold">{Number(r.classHours).toLocaleString("en-AU", { maximumFractionDigits: 2 })} h</p></div>
        </div>
        {/* // rule-policy: technical trainer-hours 2026-12-06 owner (TRAINER-HOURS): days worked from punches, hours from delivered classes; no configurable value. */}
        {r.batches.length ? <ul className="text-sm text-foreground-700">{r.batches.map((b) => <li key={b.batchId ?? b.batch}>{b.batch} · <b>{b.hours} h</b> ({b.classes} class{b.classes === 1 ? "" : "es"})</li>)}</ul> : null}
        {noPunch.length || noOut.length ? <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900"><i className="ri-error-warning-line" aria-hidden="true" />{" "}
          {noPunch.length ? `No punch on ${noPunch.slice(0, 3).map((f) => day(f.date)).join(", ")}${noPunch.length > 3 ? ` and ${noPunch.length - 3} more` : ""} (you had classes). ` : ""}
          {noOut.length ? `No punch out on ${noOut.map((f) => day(f.date)).join(", ")}. ` : ""}Ask HR to add the times.</p> : null}
      </>}
    </div>
  );
}

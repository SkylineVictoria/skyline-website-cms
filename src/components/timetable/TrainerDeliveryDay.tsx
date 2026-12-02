import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

type Row = { id: string; date: string; start: string; end: string; hours: number; unit: string; unitName: string; batch: string | null; room: string | null; done: boolean; doneAt: string | null; canMark: boolean; started?: boolean };
type Day = { trainer: boolean; today?: string; classes: Row[] };

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });

/**
 * Trainer › Classes delivered (TRAINER-DELIVERY-DAY, owner 2026-12-02: "add this view also for the trainer, daily"): the trainer's classes of
 * today, the last 14 days and the next 7, each with Punch in (Mark delivered for an upcoming one) (class_done; the hours come from the timetable, nothing is typed).
 * A unit completes only when SLIT has delivered its RTO hours and the assessment and office use are done.
 */
export default function TrainerDeliveryDay({ className = "" }: { className?: string }) {
  const [data, setData] = useState<Day | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const { data: d, error: e } = await supabase.rpc("trainer_delivery_day");
    if (!e) setData(d as Day);
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!data?.trainer || !data.classes.length) return null;
  const punch = async (r: Row) => {
    setBusy(r.id); setError("");
    const { error: e } = await supabase.rpc("class_done", { p_session: r.id });
    setBusy("");
    if (e) { setError(e.message); return; }
    await load();
  };
  const toPunch = data.classes.filter((r) => r.canMark && r.started).length;
  const days = [...new Set(data.classes.map((r) => r.date))];
  return (
    <section className={`rounded-2xl border border-background-200 bg-white p-5 ${className}`} data-testid="trainer-delivery-day">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-heading text-lg font-semibold text-foreground-950">Classes delivered</h2>
        {toPunch ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{toPunch} to punch in</span> : <span className="text-xs text-green-700">All punched in</span>}
      </div>
      {/* // rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY-UPCOMING): delivery text shown only; the database checks it; no configurable value. */}
      <p className="mt-1 text-xs text-foreground-500">Punch in each class (or mark an upcoming one delivered). The hours come from the timetable.</p>
      {error ? <p role="alert" className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      <div className="mt-3 space-y-3">{days.map((d) => <div key={d}>
        <p className="text-xs font-semibold uppercase text-foreground-500">{d === data.today ? "Today" : day(d)}</p>
        <ul className="mt-1 divide-y divide-background-100">{data.classes.filter((r) => r.date === d).map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
          <div className="min-w-[160px] flex-1"><span className="font-semibold text-foreground-950">{r.unit}</span> <span className="text-sm text-foreground-600">{r.start}–{r.end}</span>
            <div className="truncate text-xs text-foreground-500">{[r.batch, r.room, `${r.hours} h`].filter(Boolean).join(" · ")}</div></div>
          {r.done ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">Delivered{r.doneAt ? ` ${new Date(r.doneAt).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })}` : ""}</span>
            : r.canMark ? <button type="button" data-testid="trainer-punch-in" disabled={!!busy} onClick={() => void punch(r)} className={`rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-50 ${r.started ? "bg-primary-500 text-background-50" : "border border-primary-500 bg-white text-primary-700"}`}>{busy === r.id ? "Saving…" : r.started ? "Punch in" : "Mark delivered"}</button>
            : null}
        </li>)}</ul>
      </div>)}</div>
    </section>
  );
}

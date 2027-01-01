import { rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

type Row = { id: string; date: string; start: string; end: string; hours: number; unit: string; unitName: string; batch: string | null; room: string | null; done: boolean; doneAt: string | null; canMark: boolean; started?: boolean; ended?: boolean; trainerOff?: string | null };
type Day = { trainer: boolean; today?: string; classes: Row[] };

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });

/**
 * Trainer › Classes delivered (TRAINER-DELIVERY-DAY, owner 2026-12-02: "add this view also for the trainer, daily"): the trainer's classes of
 * today, the last 14 days and the next 7. CLASS-DELIVERY-AUTOMATIC (owner 2026-12-03: "No need punch in punch out"): a class is delivered once
 * it ends; a class on a day the trainer is off is rescheduled by the admin. The hours come from the timetable, nothing is typed.
 * A unit completes only when SLIT has delivered its RTO hours and the assessment and office use are done.
 */
export default function TrainerDeliveryDay({ className = "" }: { className?: string }) {
  const [data, setData] = useState<Day | null>(null);
  const load = useCallback(async () => {
    const { data: d, error: e } = await supabase.rpc("trainer_delivery_day");
    if (!e) setData(d as Day);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  if (!data?.trainer || !data.classes.length) return null;
  // rule-policy: technical class-delivery-automatic 2026-12-03 owner (CLASS-DELIVERY-AUTOMATIC): no punch in; classes delivered once they end; no configurable value.
  const off = data.classes.filter((r) => !r.done && r.trainerOff).length;
  const days = [...new Set(data.classes.map((r) => r.date))];
  return (
    <section className={`rounded-2xl border border-background-200 bg-white p-5 ${className}`} data-testid="trainer-delivery-day">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-heading text-lg font-semibold text-foreground-950">Classes delivered</h2>
        {off ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{off} on your days off</span> : null}
      </div>
      {/* // rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY-UPCOMING): delivery text shown only; the database checks it; no configurable value. */}
      <p className="mt-1 text-xs text-foreground-500">Each class counts as delivered once it ends: nothing to punch in. A class on your day off is rescheduled by the admin. The hours come from the timetable.</p>
      <div className="mt-3 space-y-3">{days.map((d) => <div key={d}>
        <p className="text-xs font-semibold uppercase text-foreground-500">{d === data.today ? "Today" : day(d)}</p>
        <ul className="mt-1 divide-y divide-background-100">{data.classes.filter((r) => r.date === d).map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
          <div className="min-w-[160px] flex-1"><span className="font-semibold text-foreground-950">{r.unit}</span> <span className="text-sm text-foreground-600">{r.start}–{r.end}</span>
            <div className="truncate text-xs text-foreground-500">{[r.batch, r.room, `${r.hours} h`].filter(Boolean).join(" · ")}</div></div>
          {/* // rule-policy: technical reschedule-only 2026-12-06 owner (RESCHEDULE-ONLY): delivered shown greyed out as plain text, not a button; no configurable value. */}
          {r.done ? <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground-400"><i className="ri-check-line" aria-hidden="true" />Delivered{r.doneAt ? ` ${new Date(r.doneAt).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit", timeZone: rtoZone() })}` : ""}</span>
            : r.trainerOff ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" title={r.trainerOff}>Day off · to be rescheduled</span>
            : r.started && !r.ended ? <span className="rounded-full bg-primary-100 px-2 py-0.5 text-xs font-semibold text-primary-900">In class now</span>
            : !r.started ? <span className="rounded-full bg-background-100 px-2 py-0.5 text-xs font-semibold text-foreground-600">Upcoming</span>
            : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Not delivered</span>}
        </li>)}</ul>
      </div>)}</div>
    </section>
  );
}

// A Regular batch's units laid out the master calendar's way, per cycle (read only): every Regular batch follows its course's master
// calendar (owner 2026-12-18: no batch-own calendars), so these are the dates the batch follows; they move when the master is saved.
// Weeks are teaching weeks (term-break days are not counted, as public.course_master_layout does for the master).
import LoadingState from "@/components/ui/LoadingState";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { LOAD_HOURS, shortDate } from "@/pages/admin/lib/rto";
import { InheritSign } from "@/components/ui/InheritSign";
import { sign } from "@/components/ui/inheritSigns";

interface Row {
  unitBatchId: string; unitId: string; code: string; name: string; unitType: string; hours: number | null; prerequisites: string[];
  cycle: number | null; start: string; end: string; heldFrom: string | null; started: boolean; finished: boolean; students: number; sessions: number;
}
interface Break { id: string; label: string; startDate: string; endDate: string; courseId: string | null }
interface Cal { batchId: string; name: string; calendar: string | null; today: string; rows: Row[]; breaks: Break[] }

const DAY = 86400000;
const t = (iso: string) => Date.parse(iso + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => iso(t(date) + n * DAY);
const weeksLabel = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
const th = "px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500";
/** Teaching days from `from` to `to` (term-break days not counted). */
function teachingDays(breaks: Break[], from: string, to: string) {
  let n = 0;
  for (let d = t(from), e = t(to); d <= e; d += DAY) { const day = iso(d); if (!breaks.some((b) => day >= b.startDate && day <= b.endDate)) n++; }
  return n;
}
const weeksOf = (breaks: Break[], from: string, to: string) => Math.max(0.1, Math.round((teachingDays(breaks, from, to) / 7) * 10) / 10);

export default function BatchCalendarView({ batchId }: { batchId: string }) {
  const [cal, setCal] = useState<Cal | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("batch_calendar_get", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    setCal(data as Cal);
  }, [batchId]);
  useEffect(() => { setCal(null); setError(""); void load(); }, [load]);

  const breaks = useMemo(() => cal?.breaks ?? [], [cal]);
  /** The batch's units by cycle, in date order. */
  const cycles = useMemo(() => {
    const out = new Map<string, Row[]>();
    for (const r of cal?.rows ?? []) { const k = r.cycle === null ? "-" : String(r.cycle); out.set(k, [...(out.get(k) ?? []), r]); }
    return [...out.entries()].map(([k, list]) => [k, [...list].sort((a, b) => a.start.localeCompare(b.start) || a.code.localeCompare(b.code))] as const)
      .sort((a, b) => a[1][0].start.localeCompare(b[1][0].start));
  }, [cal]);

  if (!cal) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="table" rows={5} columns={6} label="Loading the calendar" />;
  const maxWeek = LOAD_HOURS.voe;
  const shown = cycles.filter(([, list]) => showDone || !list.every((r) => r.finished));
  const hidden = cycles.length - shown.length;
  const calName = cal.calendar === "voe" ? "VoE" : "CoE";
  /** Term breaks shown before a unit: those ending after the previous unit's start and starting before this one. */
  const breaksBefore = (prev: string | null, start: string, used: Set<string>) => breaks.filter((b) => !used.has(b.id) && b.startDate < start && (!prev || b.endDate >= prev));
  const cycleTitle = (key: string, list: readonly Row[]) =>
    `${key === "-" ? "Cycle 1" : `Cycle ${key}`}${list.length ? ` · ${shortDate(list[0].start)} – ${shortDate(list.reduce((m, x) => (x.end > m ? x.end : m), ""))}` : ""}`;

  return <div className="space-y-3" data-testid="batch-calendar-view">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-background-200 bg-background-100/60 px-3 py-2">
      <p className="text-xs text-foreground-600">{/* INHERIT-SIGNS */}<InheritSign className="!ml-0 mr-1" sign={sign("inherited", `Master ${calName}`, "These dates move when the master calendar is saved.")} /><b className="text-foreground-900">{`Master ${calName} calendar`}</b> · read only: these are the dates the batch follows, and they move when the master calendar is saved</p>
      {hidden || showDone ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide finished cycles" : `Show finished cycles (${hidden})`}</button> : null}
    </div>
    {!cal.rows.length ? <p className="py-6 text-center text-sm text-foreground-500">No units in this batch yet.</p> : <>
      {/* Phone: one card per unit (weeks, then its dates); the table from sm up. */}
      <div className="space-y-3 sm:hidden" data-testid="batch-calendar-cards">{shown.map(([key, list]) => {
        const used = new Set<string>();
        return <section key={key} className="space-y-2">
          <div className="rounded-md bg-background-100 px-2 py-1.5"><span className="text-xs font-semibold uppercase text-foreground-600">{cycleTitle(key, list)}</span></div>
          {list.map((r, index) => {
            const weeks = weeksOf(breaks, r.start, r.end);
            const perWeek = r.hours && weeks > 0 ? r.hours / weeks : null;
            const before = breaksBefore(index ? list[index - 1].start : addDays(r.start, -60), r.start, used);
            before.forEach((b) => used.add(b.id));
            return <Fragment key={r.unitBatchId}>
              {before.map((b) => <p key={key + b.id} className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-950">
                <i className="ri-calendar-close-line mr-1" aria-hidden="true" /><b>{b.label}</b> · term break · {shortDate(b.startDate)} – {shortDate(b.endDate)}</p>)}
              <div className={`rounded-lg border border-background-200 p-2.5 ${r.finished ? "opacity-60" : ""}`}>
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 w-5 shrink-0 text-xs tabular-nums text-foreground-500">{r.finished ? "✓" : index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm"><b>{r.code}</b>{r.started && !r.finished ? <span className="ml-1.5 rounded-full bg-green-100 px-1.5 py-px text-2xs font-semibold text-green-800">Running</span> : null}</p>
                    <p className="truncate text-xs text-foreground-600">{r.name}</p>
                    <p className="text-[11px] text-foreground-500">{r.hours ?? "—"} h{perWeek ? <> · <span className={perWeek > maxWeek ? "font-semibold text-red-700" : ""}>{perWeek.toFixed(1).replace(/\.0$/, "")} h/wk</span></> : null}
                      {r.prerequisites.length ? ` · after ${r.prerequisites.join(", ")}` : ""}</p>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-foreground-600">Weeks <span className="tabular-nums">{weeksLabel(weeks)}</span></span>
                  <span className="font-semibold text-foreground-900">{shortDate(r.start)} – {shortDate(r.end)}</span>
                </div>
              </div>
            </Fragment>;
          })}
        </section>;
      })}</div>
      <div className="relative hidden overflow-x-auto rounded-lg border border-background-200 sm:block">
        <table className="w-full min-w-[700px] text-sm">
          <thead className="border-b border-background-200 bg-background-100"><tr>
            <th className={th + " w-10"}>#</th><th className={th}>Unit</th>
            <th className={th + " text-right"} title="Classroom hours">Hours</th><th className={th + " text-right"} title="Teaching weeks (term breaks not counted)">Weeks</th>
            <th className={th + " text-right"} title="Hours divided by weeks">Hrs / wk</th><th className={th}>Starts</th><th className={th}>Ends</th>
          </tr></thead>
          <tbody>{shown.map(([key, list]) => {
            const used = new Set<string>();
            return <Fragment key={key}>
              <tr className="border-b border-background-200 bg-background-100/70"><td colSpan={7} className="px-2 py-1.5">
                <span className="text-xs font-semibold uppercase text-foreground-600">{cycleTitle(key, list)}</span></td></tr>
              {list.map((r, index) => {
                const weeks = weeksOf(breaks, r.start, r.end);
                const perWeek = r.hours && weeks > 0 ? r.hours / weeks : null;
                const before = breaksBefore(index ? list[index - 1].start : addDays(r.start, -60), r.start, used);
                before.forEach((b) => used.add(b.id));
                return <Fragment key={r.unitBatchId}>
                  {before.map((b) => <tr key={key + b.id} className="border-b border-amber-200 bg-amber-50 text-amber-950">
                    <td className="px-2 py-1.5 text-center"><i className="ri-calendar-close-line" aria-hidden="true" /></td>
                    <td className="px-2 py-1.5 font-semibold" colSpan={4}>{b.label}<span className="ml-2 text-xs font-normal">Term break{b.courseId ? "" : " · all courses"}</span></td>
                    <td className="whitespace-nowrap px-2 py-1.5">{shortDate(b.startDate)}</td><td className="whitespace-nowrap px-2 py-1.5">{shortDate(b.endDate)}</td>
                  </tr>)}
                  <tr className={`border-b border-background-100 align-top ${r.finished ? "opacity-60" : ""}`}>
                    <td className="px-2 py-2.5 tabular-nums text-foreground-500">{r.finished ? <i className="ri-check-line text-green-600" aria-label="Finished" /> : index + 1}</td>
                    <td className="px-2 py-2.5">
                      <span className="flex flex-wrap items-center gap-x-2"><span className="font-semibold text-foreground-950">{r.code}</span>
                        <span className={"rounded-full px-1.5 py-px text-2xs font-semibold " + (r.unitType === "core" ? "bg-primary-100 text-primary-800" : "bg-background-200 text-foreground-700")}>{r.unitType === "core" ? "Core" : "Elective"}</span>
                        {r.started && !r.finished ? <span className="rounded-full bg-green-100 px-1.5 py-px text-2xs font-semibold text-green-800">Running</span> : null}</span>
                      <span className="block text-foreground-700">{r.name}</span>
                      {r.prerequisites.length ? <span className="mt-0.5 block text-xs text-foreground-500"><i className="ri-git-merge-line mr-1" aria-hidden="true" />After {r.prerequisites.join(", ")}</span> : null}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{r.hours ?? "—"}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{weeksLabel(weeks)}</td>
                    <td className={"px-2 py-2.5 text-right tabular-nums " + ((perWeek ?? 0) > maxWeek ? "font-semibold text-red-700" : "text-foreground-700")}>{perWeek?.toFixed(1).replace(/\.0$/, "") ?? "—"}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 font-medium">{shortDate(r.start)}</td><td className="whitespace-nowrap px-2 py-2.5 font-medium">{shortDate(r.end)}</td>
                  </tr>
                </Fragment>;
              })}
            </Fragment>;
          })}</tbody>
        </table>
      </div>
    </>}
  </div>;
}

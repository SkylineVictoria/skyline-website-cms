// BATCH-OWN-CALENDAR-EDITOR (owner, 2026-12-03: "its own calendar must allow a custom timetable for each unit: give the user the same view
// as the master calendar"; "you can't give an open calendar, copy the master calendar view which follows dates"). A batch's units laid out
// the master calendar's way, per cycle: the cycle's start date, then each unit's weeks in order; every unit starts the day after the one
// before ends, and term-break days are not counted (as public.course_master_layout does for the master). Up / down changes the order.
// Started units keep their start; finished units keep their weeks. Save sends the changed units (public.batch_calendar_save): the server
// checks them and lays the batch's classes out again from tomorrow. Read only (canEdit false): the dates as they are.
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { LOAD_HOURS, shortDate } from "@/pages/admin/lib/rto";
import { MAX_WEEKS } from "@/pages/admin/lib/masterDates";

interface Row {
  unitBatchId: string; unitId: string; code: string; name: string; unitType: string; hours: number | null; prerequisites: string[];
  cycle: number | null; start: string; end: string; heldFrom: string | null; started: boolean; finished: boolean; students: number; sessions: number;
}
interface Break { id: string; label: string; startDate: string; endDate: string; courseId: string | null }
interface Cal { batchId: string; name: string; ownCalendar: boolean; calendar: string | null; today: string; rows: Row[]; breaks: Break[] }
/** A cycle's plan: its start date and its units in order with their weeks. */
interface Plan { start: string; order: { id: string; weeks: number }[]; touched: boolean }

const DAY = 86400000;
const t = (iso: string) => Date.parse(iso + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => iso(t(date) + n * DAY);
const weeksLabel = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
const input = "rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-sm";
const th = "px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500";
/** Teaching days from `from` to `to` (term-break days not counted). */
function teachingDays(breaks: Break[], from: string, to: string) {
  let n = 0;
  for (let d = t(from), e = t(to); d <= e; d += DAY) { const day = iso(d); if (!breaks.some((b) => day >= b.startDate && day <= b.endDate)) n++; }
  return n;
}
const weeksOf = (breaks: Break[], from: string, to: string) => Math.max(0.1, Math.round((teachingDays(breaks, from, to) / 7) * 10) / 10);

/** A unit's dates in a draft (the new batch is matched to it by unit and cycle when it is made). */
export interface DraftDates { unitId: string; cycle: number | null; start: string; end: string }

/** batchId: the batch shown. With onDraft (the New batch window), it is the batch the new one copies: nothing is saved here; every
 *  change is handed to onDraft and saved on the new batch once it is made. */
export default function BatchCalendarEditor({ batchId, canEdit, onSaved, onDraft }: { batchId: string; canEdit: boolean; onSaved?: () => void;
  onDraft?: (changed: DraftDates[]) => void }) {
  const [cal, setCal] = useState<Cal | null>(null);
  const [plans, setPlans] = useState<Record<string, Plan>>({});
  const [showDone, setShowDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const breaks = useMemo(() => cal?.breaks ?? [], [cal]);
  /** As course_master_layout: the unit takes round(weeks × 7) teaching days from `from`; break days are skipped. */
  const layout = useCallback((from: string, weeks: number) => {
    let left = Math.max(1, Math.round(weeks * 7)), d = from, first: string | null = null, guard = 0;
    for (;;) {
      if (++guard > 3000) return null;
      if (!breaks.some((b) => d >= b.startDate && d <= b.endDate)) { if (!first) first = d; if (--left === 0) break; }
      d = addDays(d, 1);
    }
    return { start: first as string, end: d };
  }, [breaks]);

  const initialPlans = useCallback((c: Cal) => {
    const out = new Map<string, Row[]>();
    for (const r of c.rows) { const k = r.cycle === null ? "-" : String(r.cycle); out.set(k, [...(out.get(k) ?? []), r]); }
    return Object.fromEntries([...out.entries()].map(([k, list]) => {
      list.sort((a, b) => a.start.localeCompare(b.start) || a.code.localeCompare(b.code));
      return [k, { start: list[0].start, touched: false, order: list.map((r) => ({ id: r.unitBatchId, weeks: weeksOf(c.breaks, r.start, r.end) })) }];
    })) as Record<string, Plan>;
  }, []);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("batch_calendar_get", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    const c = data as Cal;
    setCal(c); setPlans(initialPlans(c));
  }, [batchId, initialPlans]);
  useEffect(() => { setCal(null); setError(""); setNotice(""); void load(); }, [load]);

  const rowById = useMemo(() => new Map((cal?.rows ?? []).map((r) => [r.unitBatchId, r])), [cal]);
  /** Every unit's dates from the plans (a cycle nobody touched keeps its dates as they are). */
  const dates = useMemo(() => {
    const out: Record<string, { start: string; end: string; weeks: number }> = {};
    for (const plan of Object.values(plans)) {
      let d = plan.start;
      for (const item of plan.order) {
        const r = rowById.get(item.id);
        if (!r) continue;
        if (!plan.touched) { out[item.id] = { start: r.start, end: r.end, weeks: item.weeks }; continue; }
        if (r.started) {
          const end = item.weeks === weeksOf(breaks, r.start, r.end) ? r.end : layout(r.start, item.weeks)?.end ?? r.end;
          out[item.id] = { start: r.start, end, weeks: item.weeks }; d = addDays(end, 1); continue;
        }
        const x = layout(d, item.weeks);
        if (!x) continue;
        out[item.id] = { ...x, weeks: item.weeks }; d = addDays(x.end, 1);
      }
    }
    return out;
  }, [plans, rowById, layout, breaks]);

  const changed = (cal?.rows ?? []).filter((r) => dates[r.unitBatchId] && (dates[r.unitBatchId].start !== r.start || dates[r.unitBatchId].end !== r.end));
  const changedKey = changed.map((r) => `${r.unitBatchId}:${dates[r.unitBatchId].start}:${dates[r.unitBatchId].end}`).join(",");
  useEffect(() => {
    if (!onDraft || !cal) return;
    onDraft(changed.map((r) => ({ unitId: r.unitId, cycle: r.cycle, start: dates[r.unitBatchId].start, end: dates[r.unitBatchId].end })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the changed dates only
  }, [changedKey]);
  const today = cal?.today ?? iso(Date.now());

  const edit = (key: string, fn: (p: Plan) => Plan) => { setError(""); setNotice(""); setPlans((m) => ({ ...m, [key]: { ...fn(m[key]), touched: true } })); };
  const setWeeks = (key: string, id: string, weeks: number) => {
    if (!(weeks > 0) || weeks > MAX_WEEKS) { setError(`Weeks must be more than 0 and at most ${MAX_WEEKS}.`); return; }
    edit(key, (p) => ({ ...p, order: p.order.map((o) => (o.id === id ? { ...o, weeks } : o)) }));
  };
  const setStart = (key: string, start: string) => {
    if (!start) return;
    if (start < today) { setError("The start date can't be in the past."); return; }
    edit(key, (p) => ({ ...p, start }));
  };
  const needs = (a: Row | undefined, b: Row | undefined) => !!a && !!b && a.prerequisites.some((c) => c.trim().toUpperCase() === b.code.trim().toUpperCase());
  const moveBlocked = (key: string, index: number, by: -1 | 1) => {
    const order = plans[key]?.order ?? [], j = index + by;
    if (j < 0 || j >= order.length) return true;
    const [upper, lower] = by < 0 ? [rowById.get(order[j].id), rowById.get(order[index].id)] : [rowById.get(order[index].id), rowById.get(order[j].id)];
    return !!upper?.started || !!lower?.started || needs(upper, lower);
  };
  const move = (key: string, index: number, by: -1 | 1) => {
    if (moveBlocked(key, index, by)) return;
    edit(key, (p) => { const order = [...p.order]; [order[index], order[index + by]] = [order[index + by], order[index]]; return { ...p, order }; });
  };

  const save = async () => {
    if (busy || !changed.length) return;
    setBusy(true); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("batch_calendar_save", { p_batch: batchId,
      p_rows: changed.map((r) => ({ unitBatchId: r.unitBatchId, start: dates[r.unitBatchId].start, end: dates[r.unitBatchId].end })) });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { changed: number; classes: number };
    setNotice(`Batch calendar saved: ${r.changed} unit${r.changed === 1 ? "" : "s"} changed, ${r.classes} classes laid out from tomorrow.`);
    await load(); onSaved?.();
  };

  if (!cal) return <p className="py-6 text-center text-sm text-foreground-500">{error || "Loading the calendar…"}</p>;
  const maxWeek = LOAD_HOURS.voe;
  const cycles = Object.entries(plans).sort((a, b) => a[1].start.localeCompare(b[1].start));
  const finishedCycle = (p: Plan) => p.order.every((o) => rowById.get(o.id)?.finished);
  const shown = cycles.filter(([, p]) => showDone || !finishedCycle(p));
  const hidden = cycles.length - shown.length;
  const calName = cal.calendar === "voe" ? "VoE" : "CoE";
  const undo = () => { setPlans(initialPlans(cal)); setError(""); };
  /** Term breaks shown before a unit: those ending after the previous unit's start and starting before this one. */
  const breaksBefore = (prev: string | null, start: string, used: Set<string>) => breaks.filter((b) => !used.has(b.id) && b.startDate < start && (!prev || b.endDate >= prev));
  const cycleTitle = (key: string, p: Plan) => {
    const list = p.order.map((o) => dates[o.id]).filter(Boolean);
    return `${key === "-" ? "Cycle 1" : `Cycle ${key}`}${list.length ? ` · ${shortDate(list[0].start)} – ${shortDate(list.reduce((m, x) => (x.end > m ? x.end : m), ""))}` : ""}`;
  };
  const startLocked = (p: Plan) => p.order.some((o) => rowById.get(o.id)?.started);
  const cycleStart = (key: string, p: Plan) => canEdit ? <label className="flex items-center gap-2 text-xs font-semibold normal-case text-foreground-700">Start
    <input type="date" aria-label={`${key === "-" ? "Cycle 1" : `Cycle ${key}`} start date`} className={input + " py-0.5"} value={p.start} min={today} disabled={busy || startLocked(p)}
      title={startLocked(p) ? "The cycle has started: its start stays" : "Every unit of the cycle follows from this date"} onChange={(e) => setStart(key, e.target.value)} /></label> : null;
  const weeksBox = (key: string, r: Row, weeks: number) => canEdit && !r.finished
    ? <input type="number" min={0.5} max={MAX_WEEKS} step={0.5} aria-label={`${r.code} weeks`} className={input + " w-20 text-right"} value={weeks} disabled={busy}
        onChange={(e) => setWeeks(key, r.unitBatchId, Number(e.target.value))} />
    : <span className="tabular-nums">{weeksLabel(weeks)}</span>;
  const arrows = (key: string, r: Row, index: number, vertical: boolean) => canEdit ? <span className={`flex shrink-0 ${vertical ? "flex-col" : ""}`}>
    <button type="button" disabled={busy || moveBlocked(key, index, -1)} onClick={() => move(key, index, -1)} aria-label={`Move ${r.code} up`} className="rounded px-1.5 py-0.5 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
    <button type="button" disabled={busy || moveBlocked(key, index, 1)} onClick={() => move(key, index, 1)} aria-label={`Move ${r.code} down`} className="rounded px-1.5 py-0.5 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
  </span> : null;

  return <div className="space-y-3" data-testid="batch-calendar-editor">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-background-200 bg-background-100/60 px-3 py-2">
      <p className="text-xs text-foreground-600"><b className="text-foreground-900">{!canEdit ? `Master ${calName} calendar` : onDraft ? "The new batch's own calendar" : "This batch’s own calendar"}</b> · {!canEdit
        ? "read only: these are the dates the batch follows, and they move when the master calendar is saved"
        : `laid out like the master calendar: a start date, then each unit's weeks in order (term breaks skipped).${onDraft ? " Saved when you create the batch." : ` The master ${calName} calendar is not changed.`}`}</p>
      <div className="flex items-center gap-2">
        {hidden || showDone ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide finished cycles" : `Show finished cycles (${hidden})`}</button> : null}
        {canEdit && changed.length ? <button type="button" disabled={busy} onClick={undo} className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold">Undo {changed.length} change{changed.length === 1 ? "" : "s"}</button> : null}
        {canEdit && !onDraft ? <button type="button" disabled={busy || !changed.length} onClick={() => void save()}
          className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save"}</button> : null}
      </div>
    </div>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
    {!cal.rows.length ? <p className="py-6 text-center text-sm text-foreground-500">No units in this batch yet.</p> : <>
      {/* Phone: one card per unit (weeks, then its dates as worked out); the table from sm up. */}
      <div className="space-y-3 sm:hidden" data-testid="batch-calendar-cards">{shown.map(([key, p]) => {
        const used = new Set<string>();
        return <section key={key} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background-100 px-2 py-1.5">
            <span className="text-xs font-semibold uppercase text-foreground-600">{cycleTitle(key, p)}</span>{cycleStart(key, p)}</div>
          {p.order.map((o, index) => {
            const r = rowById.get(o.id), d = dates[o.id];
            if (!r || !d) return null;
            const perWeek = r.hours && d.weeks > 0 ? r.hours / d.weeks : null;
            const before = breaksBefore(index ? dates[p.order[index - 1].id]?.start ?? null : addDays(d.start, -60), d.start, used);
            before.forEach((b) => used.add(b.id));
            const edited = d.start !== r.start || d.end !== r.end;
            return <Fragment key={o.id}>
              {before.map((b) => <p key={key + b.id} className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-950">
                <i className="ri-calendar-close-line mr-1" aria-hidden="true" /><b>{b.label}</b> · term break · {shortDate(b.startDate)} – {shortDate(b.endDate)}</p>)}
              <div className={`rounded-lg border p-2.5 ${edited ? "border-primary-300 bg-primary-50" : "border-background-200"} ${r.finished ? "opacity-60" : ""}`}>
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 w-5 shrink-0 text-xs tabular-nums text-foreground-500">{r.finished ? "✓" : index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm"><b>{r.code}</b>{r.started && !r.finished ? <span className="ml-1.5 rounded-full bg-green-100 px-1.5 py-px text-2xs font-semibold text-green-800">Running</span> : null}</p>
                    <p className="truncate text-xs text-foreground-600">{r.name}</p>
                    <p className="text-[11px] text-foreground-500">{r.hours ?? "—"} h{perWeek ? <> · <span className={perWeek > maxWeek ? "font-semibold text-red-700" : ""}>{perWeek.toFixed(1).replace(/\.0$/, "")} h/wk</span></> : null}
                      {r.prerequisites.length ? ` · after ${r.prerequisites.join(", ")}` : ""}</p>
                  </div>
                  {arrows(key, r, index, true)}
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                  <label className="flex items-center gap-1.5 font-medium text-foreground-600">Weeks {weeksBox(key, r, d.weeks)}</label>
                  <span className="font-semibold text-foreground-900">{shortDate(d.start)} – {shortDate(d.end)}</span>
                </div>
              </div>
            </Fragment>;
          })}
        </section>;
      })}</div>
      <div className="hidden overflow-x-auto rounded-lg border border-background-200 sm:block">
        <table className="w-full min-w-[700px] text-sm">
          <thead className="border-b border-background-200 bg-background-100"><tr>
            <th className={th + " w-10"}>#</th><th className={th}>Unit</th>
            <th className={th + " text-right"} title="Classroom hours">Hours</th><th className={th + " text-right"} title="Teaching weeks (term breaks not counted)">Weeks</th>
            <th className={th + " text-right"} title="Hours divided by weeks">Hrs / wk</th><th className={th}>Starts</th><th className={th}>Ends</th>
            {canEdit ? <th className={th + " w-16"}><span className="sr-only">Move</span></th> : null}
          </tr></thead>
          <tbody>{shown.map(([key, p]) => {
            const used = new Set<string>();
            return <Fragment key={key}>
              <tr className="border-b border-background-200 bg-background-100/70"><td colSpan={canEdit ? 8 : 7} className="px-2 py-1.5">
                <span className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-semibold uppercase text-foreground-600">{cycleTitle(key, p)}</span>{cycleStart(key, p)}</span></td></tr>
              {p.order.map((o, index) => {
                const r = rowById.get(o.id), d = dates[o.id];
                if (!r || !d) return null;
                const perWeek = r.hours && d.weeks > 0 ? r.hours / d.weeks : null;
                const before = breaksBefore(index ? dates[p.order[index - 1].id]?.start ?? null : addDays(d.start, -60), d.start, used);
                before.forEach((b) => used.add(b.id));
                const edited = d.start !== r.start || d.end !== r.end;
                return <Fragment key={o.id}>
                  {before.map((b) => <tr key={key + b.id} className="border-b border-amber-200 bg-amber-50 text-amber-950">
                    <td className="px-2 py-1.5 text-center"><i className="ri-calendar-close-line" aria-hidden="true" /></td>
                    <td className="px-2 py-1.5 font-semibold" colSpan={4}>{b.label}<span className="ml-2 text-xs font-normal">Term break{b.courseId ? "" : " · all courses"}</span></td>
                    <td className="whitespace-nowrap px-2 py-1.5">{shortDate(b.startDate)}</td><td className="whitespace-nowrap px-2 py-1.5">{shortDate(b.endDate)}</td>{canEdit ? <td /> : null}
                  </tr>)}
                  <tr className={`border-b border-background-100 align-top ${edited ? "bg-primary-50" : r.finished ? "opacity-60" : ""}`}>
                    <td className="px-2 py-2.5 tabular-nums text-foreground-500">{r.finished ? <i className="ri-check-line text-green-600" aria-label="Finished" /> : index + 1}</td>
                    <td className="px-2 py-2.5">
                      <span className="flex flex-wrap items-center gap-x-2"><span className="font-semibold text-foreground-950">{r.code}</span>
                        <span className={"rounded-full px-1.5 py-px text-2xs font-semibold " + (r.unitType === "core" ? "bg-primary-100 text-primary-800" : "bg-background-200 text-foreground-700")}>{r.unitType === "core" ? "Core" : "Elective"}</span>
                        {r.started && !r.finished ? <span className="rounded-full bg-green-100 px-1.5 py-px text-2xs font-semibold text-green-800">Running</span> : null}</span>
                      <span className="block text-foreground-700">{r.name}</span>
                      {r.prerequisites.length ? <span className="mt-0.5 block text-xs text-foreground-500"><i className="ri-git-merge-line mr-1" aria-hidden="true" />After {r.prerequisites.join(", ")}</span> : null}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{r.hours ?? "—"}</td>
                    <td className="px-2 py-2 text-right">{weeksBox(key, r, d.weeks)}</td>
                    <td className={"px-2 py-2.5 text-right tabular-nums " + ((perWeek ?? 0) > maxWeek ? "font-semibold text-red-700" : "text-foreground-700")}>{perWeek?.toFixed(1).replace(/\.0$/, "") ?? "—"}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 font-medium">{shortDate(d.start)}</td><td className="whitespace-nowrap px-2 py-2.5 font-medium">{shortDate(d.end)}</td>
                    {canEdit ? <td className="whitespace-nowrap px-2 py-2 text-right">{arrows(key, r, index, false)}</td> : null}
                  </tr>
                </Fragment>;
              })}
            </Fragment>;
          })}</tbody>
        </table>
      </div>
    </>}
    {canEdit ? <p className="text-xs text-foreground-500">As on the master calendar: set the cycle&rsquo;s start date and each unit&rsquo;s weeks; the units run one after another and their dates are worked out (term-break days are not counted). Up / down changes the order; a unit stays after the units it needs. A started unit keeps its start.{onDraft ? "" : " Save lays this batch’s classes out again from tomorrow; held classes stay."}</p> : null}
  </div>;
}

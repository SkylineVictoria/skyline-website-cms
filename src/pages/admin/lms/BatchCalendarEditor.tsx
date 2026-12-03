// BATCH-OWN-CALENDAR-EDITOR (owner, 2026-12-03: "its own calendar must allow to create a custom timetable for each unit: give the user the
// same view as the master calendar and let them change it, a custom calendar for this batch"). An own-calendar Regular batch's units in the
// master calendar's layout (order, hours, weeks, hours a week, start and end, term breaks), per cycle. Changing a unit's end moves the units
// after it in that cycle; changing its start moves it and the units after it; up / down swaps two units that have not started. Save sends
// every changed unit at once (public.batch_calendar_save): the server checks the dates and prerequisites and lays the classes out again
// from tomorrow. The master calendar is not changed.
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { LOAD_HOURS, shortDate } from "@/pages/admin/lib/rto";

interface Row {
  unitBatchId: string; unitId: string; code: string; name: string; unitType: string; hours: number | null; prerequisites: string[];
  cycle: number | null; start: string; end: string; heldFrom: string | null; started: boolean; finished: boolean; students: number; sessions: number;
}
interface Break { id: string; label: string; startDate: string; endDate: string; courseId: string | null }
interface Cal { batchId: string; name: string; ownCalendar: boolean; calendar: string | null; today: string; rows: Row[]; breaks: Break[] }

const DAY = 86400000;
const t = (iso: string) => Date.parse(iso + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => iso(t(date) + n * DAY);
const diff = (a: string, b: string) => Math.round((t(a) - t(b)) / DAY);
const weeksLabel = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
const input = "rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-sm";
const th = "px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500";

export default function BatchCalendarEditor({ batchId, canEdit, onSaved }: { batchId: string; canEdit: boolean; onSaved?: () => void }) {
  const [cal, setCal] = useState<Cal | null>(null);
  const [dates, setDates] = useState<Record<string, { start: string; end: string }>>({});
  const [showDone, setShowDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("batch_calendar_get", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    const c = data as Cal;
    setCal(c); setDates(Object.fromEntries(c.rows.map((r) => [r.unitBatchId, { start: r.start, end: r.end }])));
  }, [batchId]);
  useEffect(() => { setCal(null); setError(""); setNotice(""); void load(); }, [load]);

  const breaks = useMemo(() => cal?.breaks ?? [], [cal]);
  /** Teaching days (term-break days not counted), as on the master calendar. */
  const teaching = useCallback((from: string, to: string) => {
    let n = 0;
    for (let d = t(from), e = t(to); d <= e; d += DAY) { const day = iso(d); if (!breaks.some((b) => day >= b.startDate && day <= b.endDate)) n++; }
    return n;
  }, [breaks]);

  // the cycles, each with its units in date order (as edited)
  const cycles = useMemo(() => {
    const out = new Map<string, Row[]>();
    for (const r of cal?.rows ?? []) { const k = r.cycle === null ? "-" : String(r.cycle); out.set(k, [...(out.get(k) ?? []), r]); }
    for (const list of out.values()) list.sort((a, b) => (dates[a.unitBatchId]?.start ?? a.start).localeCompare(dates[b.unitBatchId]?.start ?? b.start) || a.code.localeCompare(b.code));
    return [...out.entries()].sort((a, b) => (a[1][0]?.start ?? "").localeCompare(b[1][0]?.start ?? ""));
  }, [cal, dates]);
  const changed = (cal?.rows ?? []).filter((r) => dates[r.unitBatchId] && (dates[r.unitBatchId].start !== r.start || dates[r.unitBatchId].end !== r.end));
  const today = cal?.today ?? iso(Date.now());

  /** Moves the units after `index` in the cycle that have not started by `by` days. */
  const shiftAfter = (next: typeof dates, list: Row[], index: number, by: number) => {
    if (!by) return;
    for (const r of list.slice(index + 1)) {
      const d = next[r.unitBatchId];
      if (r.started) continue;
      next[r.unitBatchId] = { start: addDays(d.start, by), end: addDays(d.end, by) };
    }
  };
  const changeEnd = (list: Row[], index: number, end: string) => {
    const r = list[index], d = dates[r.unitBatchId];
    if (!end) return;
    if (end < d.start) { setError(`${r.code} cannot end before it starts (${shortDate(d.start)}).`); return; }
    if (end < today) { setError(`${r.code}: the end date can't be in the past.`); return; }
    setError(""); setNotice("");
    const next = { ...dates, [r.unitBatchId]: { ...d, end } };
    shiftAfter(next, list, index, diff(end, d.end));
    setDates(next);
  };
  const changeStart = (list: Row[], index: number, start: string) => {
    const r = list[index], d = dates[r.unitBatchId];
    if (!start || r.started) return;
    if (start < today) { setError(`${r.code}: the start date can't be in the past.`); return; }
    setError(""); setNotice("");
    const by = diff(start, d.start);
    const next = { ...dates, [r.unitBatchId]: { start, end: addDays(d.end, by) } };
    shiftAfter(next, list, index, by);
    setDates(next);
  };
  const needs = (a: Row, b: Row) => a.prerequisites.some((c) => c.trim().toUpperCase() === b.code.trim().toUpperCase());
  /** Up / down: two units that have not started swap places; each keeps its length. */
  const swapBlocked = (list: Row[], index: number, by: -1 | 1) => {
    const j = index + by;
    if (j < 0 || j >= list.length) return true;
    const [first, second] = by < 0 ? [list[j], list[index]] : [list[index], list[j]];
    return first.started || second.started || needs(second, first);
  };
  const swap = (list: Row[], index: number, by: -1 | 1) => {
    if (swapBlocked(list, index, by)) return;
    const j = index + by;
    const [i0, i1] = by < 0 ? [j, index] : [index, j];
    const a = list[i0], b = list[i1], da = dates[a.unitBatchId], db = dates[b.unitBatchId];
    const gap = diff(db.start, da.end); // days between them stay
    const bStart = da.start, bEnd = addDays(bStart, diff(db.end, db.start));
    const aStart = addDays(bEnd, gap), aEnd = addDays(aStart, diff(da.end, da.start));
    setError(""); setNotice("");
    setDates({ ...dates, [b.unitBatchId]: { start: bStart, end: bEnd }, [a.unitBatchId]: { start: aStart, end: aEnd } });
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

  if (!cal) return <p className="py-6 text-center text-sm text-foreground-500">{error || "Loading the batch calendar…"}</p>;
  const maxWeek = LOAD_HOURS.voe;
  const shown = cycles.filter(([, list]) => showDone || list.some((r) => !r.finished));
  const hidden = cycles.length - shown.length;
  return <div className="space-y-3" data-testid="batch-calendar-editor">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-background-200 bg-background-100/60 px-3 py-2">
      <p className="text-xs text-foreground-600"><b className="text-foreground-900">This batch&rsquo;s own calendar</b> · the master {cal.calendar?.toUpperCase() ?? ""} calendar is not changed.</p>
      <div className="flex items-center gap-2">
        {hidden || showDone ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide finished cycles" : `Show finished cycles (${hidden})`}</button> : null}
        {canEdit ? <>
          <span className="text-xs text-foreground-500" role="status">{changed.length ? `${changed.length} unsaved change${changed.length === 1 ? "" : "s"}` : "Saved"}</span>
          {changed.length ? <button type="button" disabled={busy} onClick={() => { setDates(Object.fromEntries(cal.rows.map((r) => [r.unitBatchId, { start: r.start, end: r.end }]))); setError(""); }}
            className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold">Undo</button> : null}
          <button type="button" disabled={busy || !changed.length} onClick={() => void save()}
            className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
        </> : null}
      </div>
    </div>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
    {!cal.rows.length ? <p className="py-6 text-center text-sm text-foreground-500">No units in this batch yet.</p> : <div className="overflow-x-auto rounded-lg border border-background-200">
      <table className="w-full min-w-[700px] text-sm">
        <thead className="border-b border-background-200 bg-background-100"><tr>
          <th className={th + " w-10"}>#</th><th className={th}>Unit</th>
          <th className={th + " text-right"} title="Classroom hours">Hours</th><th className={th + " text-right"} title="Teaching weeks (term breaks not counted)">Weeks</th>
          <th className={th + " text-right"} title="Hours divided by weeks">Hrs / wk</th><th className={th}>Starts</th><th className={th}>Ends</th>
          {canEdit ? <th className={th + " w-16"}><span className="sr-only">Move</span></th> : null}
        </tr></thead>
        <tbody>{shown.map(([key, list]) => {
          const used = new Set<string>();
          return <Fragment key={key}>
            <tr className="border-b border-background-200 bg-background-100/70"><td colSpan={canEdit ? 8 : 7} className="px-2 py-1.5 text-xs font-semibold uppercase text-foreground-600">
              {key === "-" ? "Units" : `Cycle ${key}`} · {shortDate(dates[list[0].unitBatchId]?.start ?? list[0].start)} – {shortDate(list.reduce((m, r) => (dates[r.unitBatchId]?.end ?? r.end) > m ? dates[r.unitBatchId]?.end ?? r.end : m, ""))}</td></tr>
            {list.map((r, index) => {
              const d = dates[r.unitBatchId] ?? { start: r.start, end: r.end };
              const weeks = Math.round((teaching(d.start, d.end) / 7) * 10) / 10;
              const perWeek = r.hours && weeks > 0 ? r.hours / weeks : null;
              const before = breaks.filter((b) => !used.has(b.id) && b.startDate < d.start && b.endDate >= (index ? dates[list[index - 1].unitBatchId]?.start ?? "" : addDays(d.start, -60)));
              before.forEach((b) => used.add(b.id));
              const edited = d.start !== r.start || d.end !== r.end;
              return <Fragment key={r.unitBatchId}>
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
                  <td className="px-2 py-2.5 text-right tabular-nums">{weeksLabel(weeks)}</td>
                  <td className={"px-2 py-2.5 text-right tabular-nums " + ((perWeek ?? 0) > maxWeek ? "font-semibold text-red-700" : "text-foreground-700")}>{perWeek?.toFixed(1).replace(/\.0$/, "") ?? "—"}</td>
                  {canEdit && !r.finished ? <>
                    <td className="whitespace-nowrap px-2 py-1.5"><input type="date" aria-label={`${r.code} start date`} className={input} value={d.start} min={today} disabled={busy || r.started}
                      title={r.started ? "The unit has started: its start stays" : "Moves this unit and the units after it"} onChange={(e) => changeStart(list, index, e.target.value)} /></td>
                    <td className="whitespace-nowrap px-2 py-1.5"><input type="date" aria-label={`${r.code} end date`} className={input} value={d.end} min={d.start > today ? d.start : today} disabled={busy}
                      title="Changes this unit's weeks; the units after it move" onChange={(e) => changeEnd(list, index, e.target.value)} /></td>
                  </> : <>
                    <td className="whitespace-nowrap px-2 py-2.5 font-medium">{shortDate(d.start)}</td><td className="whitespace-nowrap px-2 py-2.5 font-medium">{shortDate(d.end)}</td>
                  </>}
                  {canEdit ? <td className="whitespace-nowrap px-2 py-2 text-right">
                    <button type="button" disabled={busy || swapBlocked(list, index, -1)} onClick={() => swap(list, index, -1)} aria-label={`Move ${r.code} up`} className="rounded p-1 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
                    <button type="button" disabled={busy || swapBlocked(list, index, 1)} onClick={() => swap(list, index, 1)} aria-label={`Move ${r.code} down`} className="rounded p-1 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
                  </td> : null}
                </tr>
              </Fragment>;
            })}
          </Fragment>;
        })}</tbody>
      </table>
    </div>}
    <p className="text-xs text-foreground-500">Change a unit&rsquo;s end date to change its weeks (the units after it in the cycle move); change its start date to move it and the units after it; up / down swaps two units that have not started. A started unit keeps its start. Save lays this batch&rsquo;s classes out again from tomorrow from its weekly classes; held classes stay. Weeks do not count term-break days.</p>
  </div>;
}

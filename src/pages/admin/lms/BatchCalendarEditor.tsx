// BATCH-OWN-CALENDAR-EDITOR (owner, 2026-12-03: "its own calendar must allow a custom timetable for each unit: give the user the same view
// as the master calendar"; "you can't give an open calendar, copy the master calendar view which follows dates"). A batch's units laid out
// the master calendar's way, per cycle: the cycle's start date, then each unit's weeks in order; every unit starts the day after the one
// before ends, and term-break days are not counted (as public.course_master_layout does for the master). Up / down changes the order.
// Started units keep their start; finished units keep their weeks. Save sends the changed units (public.batch_calendar_save): the server
// checks them and lays the batch's classes out again from tomorrow. Read only (canEdit false): the dates as they are.
import LoadingState from "@/components/ui/LoadingState";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { LOAD_HOURS, shortDate } from "@/pages/admin/lib/rto";
import { MAX_WEEKS } from "@/pages/admin/lib/masterDates";
import { InheritSign } from "@/components/ui/InheritSign";
import { sign } from "@/components/ui/inheritSigns";
import DatePicker from "@/components/ui/DatePicker";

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
  // BATCH-UNIT-DATES (owner, 2026-12-03: "allow changing the start and end date like the master calendar"): as on the master, a unit's end
  // date sets its weeks (the units after it move); a unit's start date moves the end of the unit before it (the first unit's start is the
  // cycle's start). Term-break days are not counted.
  const changeEnd = (key: string, index: number, end: string) => {
    const id = plans[key]?.order[index]?.id, d = id ? dates[id] : undefined;
    if (!id || !d || !end) return;
    if (end < d.start) { setError(`${rowById.get(id)?.code} can't end before it starts (${shortDate(d.start)}).`); return; }
    setWeeks(key, id, teachingDays(breaks, d.start, end) / 7);
  };
  const changeUnitStart = (key: string, index: number, start: string) => {
    if (!start) return;
    if (index === 0) { setStart(key, start); return; }
    const prev = plans[key]?.order[index - 1], pd = prev ? dates[prev.id] : undefined;
    if (!prev || !pd) return;
    if (start < today) { setError("The start date can't be in the past."); return; }
    if (start <= pd.start) { setError(`It must start after ${rowById.get(prev.id)?.code} starts (${shortDate(pd.start)}).`); return; }
    setWeeks(key, prev.id, Math.max(1, teachingDays(breaks, pd.start, addDays(start, -1))) / 7);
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
  // BATCH-DRAG-ORDER (owner, 2026-12-03: "drag and drop like the master, and change the unit number to move a unit"): a unit moves to any
  // place in its cycle; refused when a started unit would change place or a unit would come before a unit it needs.
  const [drag, setDrag] = useState<{ key: string; from: number } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const moveTo = (key: string, from: number, to: number) => {
    const order = plans[key]?.order ?? [];
    if (busy || from === to || to < 0 || to >= order.length) return;
    const next = [...order]; const [item] = next.splice(from, 1); next.splice(to, 0, item);
    const moved = next.find((o, i) => o.id !== order[i].id && rowById.get(o.id)?.started);
    if (moved) { setError(`${rowById.get(moved.id)?.code} has started: it keeps its place.`); return; }
    const rows = next.map((o) => rowById.get(o.id));
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      if (needs(rows[i], rows[j])) { setError(`${rows[i]?.code} needs ${rows[j]?.code} first: it can't go there.`); return; }
    }
    edit(key, (p) => ({ ...p, order: next }));
  };
  // BATCH-TOUCH-DRAG (owner, 2026-12-06: "its own calendar ... drag and drop" on a phone): HTML drag does not work on touch screens, so
  // the phone cards move by a handle with pointer events: hold the handle, slide to the unit's new place, let go.
  const touchHandle = (key: string, r: Row, index: number) => canEdit && !r.started && !r.finished && !busy
    // rule-policy: technical batch-touch-drag 2026-12-06 owner (BATCH-TOUCH-DRAG): the unit order changed by touch drag; prerequisite rules checked. No configurable value.
    ? <span role="button" tabIndex={-1} aria-label={`Drag ${r.code} to a new place`} title="Hold and slide to move this unit" data-testid="batch-calendar-touch-handle"
        className="inline-flex h-9 w-7 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded border border-background-300 bg-background-100 text-foreground-600 active:cursor-grabbing active:border-primary-500 active:text-primary-700"
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ key, from: index }); setDropAt(index); }}
        onPointerMove={(e) => {
          if (drag?.key !== key) return;
          const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-unit-index]");
          if (el && el.getAttribute("data-cycle") === key) setDropAt(Number(el.getAttribute("data-unit-index")));
          let box: HTMLElement | null = e.currentTarget.parentElement;
          while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
          box = box ?? (document.scrollingElement as HTMLElement | null);
          const h = window.innerHeight;
          if (box && e.clientY < 80) box.scrollBy(0, -12); else if (box && e.clientY > h - 80) box.scrollBy(0, 12);
        }}
        onPointerUp={() => { if (drag?.key === key && dropAt !== null) moveTo(key, drag.from, dropAt); setDrag(null); setDropAt(null); }}
        onPointerCancel={() => { setDrag(null); setDropAt(null); }}><i className="ri-draggable" aria-hidden="true" /></span>
    : null;
  const placeBox = (key: string, r: Row, index: number, count: number) => canEdit && !r.started
    // rule-policy: technical batch-drag-order 2026-12-03 owner (BATCH-DRAG-ORDER): the unit order changed by a typed place; prerequisite rules checked. No configurable value.
    ? <input type="number" min={1} max={count} key={`${r.unitBatchId}-${index}`} defaultValue={index + 1} disabled={busy}
        aria-label={`${r.code}: place in the order`} title="Type where this unit goes, then Enter"
        onKeyDown={(e) => { if (e.key === "Enter") { const v = Number((e.target as HTMLInputElement).value); if (v >= 1) moveTo(key, index, Math.min(v, count) - 1); } }}
        onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v - 1 !== index) moveTo(key, index, Math.min(v, count) - 1); else e.target.value = String(index + 1); }}
        className="w-11 rounded border border-background-300 bg-white px-1 py-0.5 text-center text-xs" />
    : <>{index + 1}</>;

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

  if (!cal) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="table" rows={5} columns={6} label="Loading the calendar" />;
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
    <DatePicker type="date" aria-label={`${key === "-" ? "Cycle 1" : `Cycle ${key}`} start date`} className={input + " py-0.5"} value={p.start} min={today} disabled={busy || startLocked(p)}
      title={startLocked(p) ? "The cycle has started: its start stays" : "Every unit of the cycle follows from this date"} onChange={(e) => setStart(key, e.target.value)} /></label> : null;
  const weeksBox = (key: string, r: Row, weeks: number) => canEdit && !r.finished
    // rule-policy: technical batch-unit-dates 2026-12-03 owner (BATCH-UNIT-DATES): the unit's weeks shown rounded to one place; no configurable value.
    ? <input type="number" min={0.5} max={MAX_WEEKS} step={0.5} aria-label={`${r.code} weeks`} className={input + " w-20 text-right"} value={Math.round(weeks * 10) / 10} disabled={busy}
        onChange={(e) => setWeeks(key, r.unitBatchId, Number(e.target.value))} />
    : <span className="tabular-nums">{weeksLabel(weeks)}</span>;
  const arrows = (key: string, r: Row, index: number, vertical: boolean) => canEdit ? <span className={`flex shrink-0 ${vertical ? "flex-col" : ""}`}>
    <button type="button" disabled={busy || moveBlocked(key, index, -1)} onClick={() => move(key, index, -1)} aria-label={`Move ${r.code} up`} className="rounded px-1.5 py-0.5 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
    <button type="button" disabled={busy || moveBlocked(key, index, 1)} onClick={() => move(key, index, 1)} aria-label={`Move ${r.code} down`} className="rounded px-1.5 py-0.5 text-foreground-700 hover:bg-background-200 disabled:opacity-30"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
  </span> : null;

  return <div className="space-y-3" data-testid="batch-calendar-editor">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-background-200 bg-background-100/60 px-3 py-2">
      <p className="text-xs text-foreground-600">{/* INHERIT-SIGNS */}<InheritSign className="!ml-0 mr-1" sign={!canEdit ? sign("inherited", `Master ${calName}`, "These dates move when the master calendar is saved.") : sign("changed", "Own calendar", "This batch's own calendar; the master is not changed.")} /><b className="text-foreground-900">{!canEdit ? `Master ${calName} calendar` : onDraft ? "The new batch's own calendar" : "This batch’s own calendar"}</b> · {!canEdit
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
    {canEdit && cal.rows.length > 1 ? <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-xs text-primary-900" data-testid="batch-calendar-reorder-hint">
      <i className="ri-drag-move-2-line text-base" aria-hidden="true" /><b>Change the unit order:</b>
      <span className="sm:hidden">hold the <i className="ri-draggable" aria-hidden="true" /> handle and slide the unit to its place, or</span>
      <span className="hidden sm:inline">drag a row by its <span className="inline-flex h-5 w-4 items-center justify-center rounded border border-background-300 bg-white align-middle"><i className="ri-draggable" aria-hidden="true" /></span> handle and drop it where it should go, or</span>
      <span>type its new number in the # box and press Enter. The dates are worked out again.</span></p> : null}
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
              <div data-unit-index={index} data-cycle={key} className={`rounded-lg border p-2.5 ${edited ? "border-primary-300 bg-primary-50" : "border-background-200"} ${r.finished ? "opacity-60" : ""}`
                + (drag?.key === key && dropAt === index && drag.from !== index ? (drag.from > index ? " border-t-4 border-t-primary-500" : " border-b-4 border-b-primary-500") : "")
                + (drag?.key === key && drag.from === index ? " opacity-50 ring-2 ring-primary-400" : "")}>
                <div className="flex items-start gap-2">
                  {touchHandle(key, r, index)}
                  <span className="mt-0.5 w-5 shrink-0 text-xs tabular-nums text-foreground-500">{r.finished ? "✓" : placeBox(key, r, index, p.order.length)}</span>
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
                  {canEdit && !r.finished ? <span className="flex items-center gap-1">
                    <DatePicker type="date" aria-label={`${r.code} start date`} className={input + " w-32 py-0.5 text-xs"} value={d.start} min={today} disabled={busy || r.started} onChange={(e) => changeUnitStart(key, index, e.target.value)} />–
                    <DatePicker type="date" aria-label={`${r.code} end date`} className={input + " w-32 py-0.5 text-xs"} value={d.end} min={d.start} disabled={busy} onChange={(e) => changeEnd(key, index, e.target.value)} /></span>
                    : <span className="font-semibold text-foreground-900">{shortDate(d.start)} – {shortDate(d.end)}</span>}
                </div>
              </div>
            </Fragment>;
          })}
        </section>;
      })}</div>
      <div className="hidden overflow-x-auto rounded-lg border border-background-200 sm:block">
        <table className="w-full min-w-[700px] text-sm">
          <thead className="border-b border-background-200 bg-background-100"><tr>
            <th className={th + (canEdit ? " w-24" : " w-10")}>{canEdit ? "Order" : "#"}</th><th className={th}>Unit</th>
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
                  <tr className={`group border-b border-background-100 align-top ${canEdit && !r.started && !r.finished ? "cursor-grab hover:bg-primary-50/40 active:cursor-grabbing" : ""} ${edited ? "bg-primary-50" : r.finished ? "opacity-60" : ""}`
                      + (drag?.key === key && dropAt === index && drag.from !== index ? (drag.from > index ? " border-t-2 border-t-primary-500" : " border-b-2 border-b-primary-500") : "")
                      + (drag?.key === key && drag.from === index ? " opacity-50" : "")}
                    /* // rule-policy: technical batch-drag-order 2026-12-03 owner (BATCH-DRAG-ORDER): the unit order changed by drag; prerequisite rules checked. No configurable value. */
                    draggable={canEdit && !busy && !r.started} onDragStart={(e) => { setDrag({ key, from: index }); e.dataTransfer.effectAllowed = "move"; }}
                    onDragOver={(e) => { if (drag?.key !== key) return; e.preventDefault(); setDropAt(index); }}
                    onDrop={(e) => { e.preventDefault(); if (drag?.key === key) moveTo(key, drag.from, index); setDrag(null); setDropAt(null); }}
                    onDragEnd={() => { setDrag(null); setDropAt(null); }}>
                    <td className="px-2 py-2.5 tabular-nums text-foreground-500">{r.finished ? <i className="ri-check-line text-green-600" aria-label="Finished" />
                      : <span className="inline-flex items-center gap-1">{canEdit && !r.started ? <span title="Drag to move this unit" aria-hidden="true"
                          className="inline-flex h-7 w-5 cursor-grab items-center justify-center rounded border border-background-300 bg-background-100 text-foreground-600 group-hover:border-primary-400 group-hover:text-primary-700 active:cursor-grabbing">
                          <i className="ri-draggable" /></span> : null}{placeBox(key, r, index, p.order.length)}</span>}</td>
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
                    {/* // rule-policy: technical batch-unit-dates 2026-12-03 owner (BATCH-UNIT-DATES): a unit's start / end date typed as on the master calendar; no configurable value. */}
                    {canEdit && !r.finished ? <>
                      <td className="whitespace-nowrap px-2 py-1.5"><DatePicker type="date" aria-label={`${r.code} start date`} className={input + " py-1"} value={d.start} min={today} disabled={busy || r.started}
                        /* // rule-policy: technical batch-unit-dates 2026-12-03 owner (BATCH-UNIT-DATES): help text for the start date; no configurable value. */
                        title={r.started ? "The unit has started: its start stays" : index === 0 ? "The cycle's start date" : "Moves the end of the unit before (its weeks change)"}
                        onChange={(e) => changeUnitStart(key, index, e.target.value)} /></td>
                      {/* // rule-policy: technical batch-unit-dates 2026-12-03 owner (BATCH-UNIT-DATES): a unit's end date sets its weeks; no configurable value. */}
                      <td className="whitespace-nowrap px-2 py-1.5"><DatePicker type="date" aria-label={`${r.code} end date`} className={input + " py-1"} value={d.end} min={d.start} disabled={busy}
                        title="Changes this unit's weeks; the units after it move" onChange={(e) => changeEnd(key, index, e.target.value)} /></td>
                    </> : <><td className="whitespace-nowrap px-2 py-2.5 font-medium">{shortDate(d.start)}</td><td className="whitespace-nowrap px-2 py-2.5 font-medium">{shortDate(d.end)}</td></>}
                    {canEdit ? <td className="whitespace-nowrap px-2 py-2 text-right">{arrows(key, r, index, false)}</td> : null}
                  </tr>
                </Fragment>;
              })}
            </Fragment>;
          })}</tbody>
        </table>
      </div>
    </>}
    {/* // rule-policy: technical batch-drag-order 2026-12-03 owner (BATCH-DRAG-ORDER): help text only; no configurable value. */}
    {canEdit ? <p className="text-xs text-foreground-500">As on the master calendar: set the cycle&rsquo;s start date and each unit&rsquo;s weeks, or change a unit&rsquo;s start or end date; the units run one after another and their dates are worked out (term-break days are not counted). Drag a unit, type its new number (then Enter) or use up / down to change the order; a unit stays after the units it needs. A started unit keeps its start.{onDraft ? "" : " Save lays this batch’s classes out again from tomorrow; held classes stay."}</p> : null}
  </div>;
}

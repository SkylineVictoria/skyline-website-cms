// UNIT-SCHEDULE (owner 2026-12-08: "once the master calendar is created show the full calendar for all unit schedule to the user and allow to
// change it in case he wants"): every created calendar (CoE, VoE, and the PreReq ones when the course has them) with each unit's dates in
// order, read from the saved calendars.
// SCHEDULE-ONE-PAGE (owner 2026-12-09: "show CoE and VoE master calendars on one page so no extra clicks, and make the UI neat").
// SCHEDULE-REORDER (owner 2026-12-09: "change should not hop pages, make the user edit here, allow drag and drop and change the unit number"):
// drag a CoE unit or type its number; Save new order rebuilds the Master CoE and Master VoE calendars in that order (onReorder).
// SCHEDULE-DATES (owner 2026-12-09: "allow to change start and end date and based on it change next; show breaks; in master VoE show the
// units running together"): each unit's start and end can be changed here and the units after it move with it (CoE: the unit's gap /
// extension days, laid out again by the database; VoE: the later units shift by the same days). Term breaks sit between the units by date,
// and VoE units whose dates overlap are shown as one "running together" group. Both lists show the current cycle.
// rule-policy: technical unit-schedule 2026-12-09 owner (SCHEDULE-DATES): editing of saved calendar dates; no configurable value.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { InheritSign } from "@/components/ui/InheritSign";
import { sign } from "@/components/ui/inheritSigns";
import { supabase } from "@/pages/admin/lib/supabase";
import LoadingState from "@/components/ui/LoadingState";
import { shortDate } from "@/pages/admin/lib/rto";
import { CyclesUnavailable, cyclesCall, rollCourseIntakes } from "@/pages/admin/lib/masterCycles";
import type { MasterCalendar } from "@/pages/admin/lib/masterWeek";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";
import PrereqSourceDrawer from "./PrereqSourceDrawer";
import { PREREQ_SOURCE_LABEL, prereqSourceGet, type PrereqSourceState } from "@/pages/admin/lib/prereqSource";
import { useDataChanged } from "@/lib/liveData";
import { institutionToday } from "@/lib/timeZone";

interface CoeRow { unitId: string; code: string; name: string; weeks: number; startDate: string | null; endDate: string | null; block?: number | null; hoursWeek?: number | null; gapDays?: number; extDays?: number }
interface VoeRow { unitId: string; cycle: number; rates: number[]; startDate: string; endDate: string }
interface PreLine { cycle: number; code: string; name: string; startDate: string; endDate: string }
interface Brk { id: string; label: string; startDate: string; endDate: string }
interface Data {
  coeStart: string | null; coe: CoeRow[]; coeLast: string | null; coeCycles: number | null;
  voe: VoeRow[]; voeMethod: string; voeStart: string | null; voeCycles: number | null;
  pre: Partial<Record<"coe_prereq" | "voe_prereq", PreLine[]>>; breaks: Brk[];
}
/** A date with its weekday, e.g. "Mon 30 Nov 2026". */
const dayDate = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(",", "");
const NAMES: Record<MasterCalendar, string> = { coe: "Master CoE", voe: "Master VoE", coe_prereq: "CoE PreReq", voe_prereq: "VoE PreReq" };
const ms = (d: string) => Date.parse(d + "T00:00:00Z");
const dayDiff = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86400000);
const addDays = (d: string, n: number) => new Date(ms(d) + n * 86400000).toISOString().slice(0, 10);
const weeks = (a: string, b: string) => Math.round((dayDiff(a, b) + 1) / 7 * 10) / 10;
const today = () => institutionToday();

async function loadAll(courseId: string): Promise<Data> {
  const [m, v, p, b, last, cyc] = await Promise.all([
    supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId } }),
    supabase.rpc("rto_voe_calendar", { p_action: "get", p_data: { courseId } }),
    supabase.rpc("prereq_calendar", { p_action: "get", p_data: { courseId } }),
    supabase.from("academic_breaks").select("id,label,start_date,end_date").or(`course_id.is.null,course_id.eq.${courseId}`).order("start_date"),
    // ROLLING-SPAN (owner 2026-12-09: "this is a rolling calendar, the end date is the last date of the last cycle"): the whole plan's end.
    supabase.rpc("master_last_end", { p_course: courseId, p_calendar: "coe" }),
    cyclesCall("get", { courseId }).then((x) => x.cyclesPlanned || null).catch(() => null),
  ]);
  if (m.error) throw new Error(m.error.message);
  const master = (m.data ?? { rows: [] }) as { startDate?: string | null; rows: CoeRow[] };
  const voe = (v.error ? null : v.data) as { method?: string | null; startDate?: string | null; cyclesPlanned?: number | null; rows?: VoeRow[] } | null;
  const pre = (p.error ? null : p.data) as Record<string, { rows?: PreLine[] } | undefined> | null;
  return {
    coeStart: master.startDate ?? null, coe: master.rows ?? [], coeLast: (last.data as string | null) ?? null, coeCycles: cyc,
    voe: (voe?.rows ?? []).map((r) => ({ ...r, cycle: r.cycle ?? 1, rates: r.rates ?? [] })), voeMethod: voe?.method ?? "automatic", voeStart: voe?.startDate ?? null, voeCycles: voe?.cyclesPlanned ?? null,
    pre: { coe_prereq: pre?.coe?.rows ?? [], voe_prereq: pre?.voe?.rows ?? [] },
    breaks: ((b.data ?? []) as { id: string; label: string; start_date: string; end_date: string }[]).map((x) => ({ id: x.id, label: x.label, startDate: x.start_date, endDate: x.end_date })),
  };
}

const dateCls = "w-[8.5rem] rounded-md border border-background-300 bg-white px-1.5 py-1 text-xs text-foreground-900 disabled:bg-background-50 disabled:text-foreground-500";
const card = "overflow-hidden rounded-xl border border-background-200 bg-white";
const changeBtn = "inline-flex items-center gap-1 rounded-md border border-primary-300 bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-800 hover:bg-primary-100 disabled:opacity-50";
const BreakRow = ({ b }: { b: Brk }) => <li className="flex items-center gap-2 bg-amber-50 px-4 py-1.5 text-xs text-amber-900" data-testid="schedule-break">
  <i className="ri-calendar-close-line" aria-hidden="true" /><b className="font-semibold">{b.label}</b><span className="ml-auto whitespace-nowrap">{shortDate(b.startDate)} → {shortDate(b.endDate)} · {weeks(b.startDate, b.endDate)} wk</span></li>;

export default function UnitSchedulePanel({ courseId, reloadKey, onChange, onReorder, disabled }: { courseId: string; reloadKey: string; onChange: (cal: MasterCalendar) => void;
  onReorder?: (unitIds: string[]) => Promise<boolean>; disabled?: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [moved, setMoved] = useState<string[] | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [saving, setSaving] = useState("");
  const [mine, setMine] = useState(0);
  // SCHEDULE-FOLD (owner 2026-12-09: "make CoE and VoE master expandable"): each list folds to one line; stacked, Master VoE under Master CoE.
  const [open, setOpen] = useState<{ coe: boolean; voe: boolean }>({ coe: false, voe: false });
  useEffect(() => {
    let live = true;
    setData(null); setError(""); setMoved(null);
    void loadAll(courseId).then((d) => { if (live) setData(d); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [courseId, reloadKey, mine]);

  // The VoE cycle running now (or the next one), to sit beside the CoE cycle the master returns.
  const voeCycle = useMemo(() => {
    const rows = data?.voe ?? [];
    const cycles = [...new Set(rows.map((r) => r.cycle))].sort((a, b) => a - b);
    const t = today();
    return cycles.find((c) => rows.some((r) => r.cycle === c && r.endDate >= t)) ?? cycles[cycles.length - 1] ?? 1;
  }, [data]);

  if (error) return <p role="alert" className="text-sm text-red-700">The unit schedule could not be read: {error}</p>;
  if (!data) return <LoadingState variant="spinner" label="Reading the unit schedule" tips={["Laying out the Master CoE…", "Lining up the Master VoE units…", "Working out the PreReq runs…", "Skipping term breaks and public holidays…", "Almost there…"]} />;

  const coe = data.coe.filter((r) => r.startDate && r.endDate);
  const unitOf = new Map(data.coe.map((r) => [r.unitId, r]));
  const voe = data.voe.filter((r) => r.cycle === voeCycle).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
  const busy = !!disabled || !!saving;
  const voeSpan = data.voe.length ? { cycles: new Set(data.voe.map((r) => r.cycle)).size, from: data.voe.reduce((m, x) => (x.startDate < m ? x.startDate : m), data.voe[0].startDate),
    to: data.voe.reduce((m, x) => (x.endDate > m ? x.endDate : m), "") } : null;

  // ---- CoE: order (drag / number) and dates (gap before a unit, extension at its end) ----
  const ids = coe.map((r) => r.unitId);
  const shown = moved ?? ids;
  const dirty = !!moved && moved.join("|") !== ids.join("|");
  const canMove = !!onReorder && !busy;
  const moveTo = (id: string, pos: number) => { const l = shown.filter((c) => c !== id); l.splice(Math.max(0, Math.min(l.length, pos)), 0, id); setMoved(l); };
  const onDrop = (e: DragEvent, target: string) => {
    e.preventDefault();
    if (drag && drag !== target) moveTo(drag, shown.filter((c) => c !== drag).indexOf(target) + (shown.indexOf(drag) < shown.indexOf(target) ? 1 : 0));
    setDrag(null); setOver(null);
  };
  const run = async (label: string, work: () => Promise<void>) => {
    setSaving(label); setNote("");
    try { await work(); setMine((k) => k + 1); } catch (e) { setNote(e instanceof Error ? e.message : "The change was not saved."); } finally { setSaving(""); }
  };
  const saveOrder = () => run("Rebuilding both calendars in the new order…", async () => {
    if (!onReorder || !moved) return;
    if (!(await onReorder(moved))) throw new Error("The new order was not saved (see the message above).");
  });
  const saveCoe = (rows: CoeRow[]) => run("Saving the Master CoE dates…", async () => {
    const payload = rows.map((r) => ({ unitId: r.unitId, weeks: r.weeks, block: r.block ?? null, hoursWeek: r.hoursWeek ?? null, gapDays: Math.max(0, r.gapDays ?? 0), extDays: Math.max(0, r.extDays ?? 0) }));
    const { error: e } = await supabase.rpc("rto_master_timetable", { p_action: "save", p_data: { courseId, startDate: data.coeStart, rows: payload } });
    if (e) throw new Error(e.message);
    try { const n = (await cyclesCall("get", { courseId })).cyclesPlanned; if (n) await cyclesCall("set", { courseId, cycles: n }); } catch (x) { if (!(x instanceof CyclesUnavailable)) throw x; }
    await rollCourseIntakes(courseId);
  });
  const coeDate = (r: CoeRow, edge: "start" | "end", value: string) => {
    if (!value || !r.startDate || !r.endDate) return;
    const delta = dayDiff(edge === "start" ? r.startDate : r.endDate, value);
    if (!delta) return;
    if (edge === "end" && value < r.startDate) { setNote(`${r.code} cannot end before it starts.`); return; }
    const gap = (r.gapDays ?? 0) + (edge === "start" ? delta : 0), ext = (r.extDays ?? 0) + (edge === "end" ? delta : 0);
    if (gap < 0) { setNote(`${r.code} cannot start earlier than ${shortDate(addDays(r.startDate, -(r.gapDays ?? 0)))}: the unit before it ends then. Move that unit's end first.`); return; }
    if (ext < 0) { setNote(`${r.code} needs its ${r.weeks} weeks: it cannot end before ${shortDate(addDays(r.endDate, -(r.extDays ?? 0)))}.`); return; }
    void saveCoe(data.coe.map((x) => (x.unitId === r.unitId ? { ...x, gapDays: gap, extDays: ext } : x)));
  };

  // ---- VoE: a unit's dates change, the units after it move by the same days (this cycle and the later ones) ----
  const saveVoe = (rows: VoeRow[]) => run("Saving the Master VoE dates…", async () => {
    const { error: e } = await supabase.rpc("rto_voe_calendar", { p_action: "save", p_data: { courseId, method: data.voeMethod, startDate: data.voeStart ?? rows[0]?.startDate, cyclesPlanned: data.voeCycles,
      rows: rows.map((r) => ({ unitId: r.unitId, cycle: r.cycle, rates: r.rates, startDate: r.startDate, endDate: r.endDate })) } });
    if (e) throw new Error(e.message);
    await rollCourseIntakes(courseId);
  });
  const voeDate = (r: VoeRow, edge: "start" | "end", value: string) => {
    if (!value) return;
    const delta = dayDiff(edge === "start" ? r.startDate : r.endDate, value);
    if (!delta) return;
    if (edge === "end" && value < r.startDate) { setNote("A unit cannot end before it starts."); return; }
    const after = (x: VoeRow) => x !== r && (x.cycle > r.cycle || (x.cycle === r.cycle && (edge === "start" ? x.startDate > r.startDate : x.startDate > r.endDate)));
    void saveVoe(data.voe.map((x) => x === r ? (edge === "start" ? { ...x, startDate: addDays(x.startDate, delta), endDate: addDays(x.endDate, delta) } : { ...x, endDate: value })
      : after(x) ? { ...x, startDate: addDays(x.startDate, delta), endDate: addDays(x.endDate, delta) } : x));
  };

  // VoE units grouped while their dates overlap (they run together).
  const groups: VoeRow[][] = [];
  for (const r of voe) { const g = groups[groups.length - 1]; if (g && r.startDate <= g.reduce((m, x) => (x.endDate > m ? x.endDate : m), "")) g.push(r); else groups.push([r]); }
  const breaksIn = (from: string, to: string) => data.breaks.filter((b) => b.endDate >= from && b.startDate <= to);
  const coeLines: ({ k: "u"; r: CoeRow; n: number } | { k: "b"; b: Brk })[] = [];
  {
    const byId = new Map(coe.map((r) => [r.unitId, r]));
    const list = shown.map((id) => byId.get(id)).filter(Boolean) as CoeRow[];
    const used = new Set<string>();
    const span = coe.length ? breaksIn(coe[0].startDate as string, coe.reduce((m, x) => ((x.endDate as string) > m ? x.endDate as string : m), "")) : [];
    list.forEach((r, i) => { if (!dirty) for (const b of span) if (!used.has(b.id) && b.startDate < (r.startDate as string)) { used.add(b.id); coeLines.push({ k: "b", b }); } coeLines.push({ k: "u", r, n: i + 1 }); });
  }
  const voeLines: ({ k: "g"; g: VoeRow[] } | { k: "b"; b: Brk })[] = [];
  {
    const used = new Set<string>();
    const span = voe.length ? breaksIn(voe[0].startDate, voe.reduce((m, x) => (x.endDate > m ? x.endDate : m), "")) : [];
    for (const g of groups) { for (const b of span) if (!used.has(b.id) && b.startDate < g[0].startDate) { used.add(b.id); voeLines.push({ k: "b", b }); } voeLines.push({ k: "g", g }); }
  }
  const pres = (["coe_prereq", "voe_prereq"] as const).filter((c) => (data.pre[c] ?? []).length);

  return <section className="space-y-3" data-testid="unit-schedule">
    {/* // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): the course's PreReq for VoE students, chosen in its drawer; display only, no configurable value. */}
    <PrereqSourceLine courseId={courseId} />
    <p className="text-xs text-foreground-500">Change a start or end date and the units after it move with it. Drag a CoE unit by its handle, or type a new number in its box, to set the order. The lists show the current cycle (later cycles repeat it); the dates on each line are the whole rolling plan.</p>
    {saving ? <p role="status" className="text-sm text-foreground-600">{saving}</p> : null}
    {note ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{note}</p> : null}
    <div className="space-y-3">
      <div className={card}>
        <button type="button" aria-expanded={open.coe} onClick={() => setOpen((o) => ({ ...o, coe: !o.coe }))} data-testid="schedule-toggle-coe"
          className={"flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-2.5 text-left hover:bg-background-50 " + (open.coe ? "border-b border-background-200" : "")}>
          <i className={(open.coe ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line") + " text-lg text-foreground-500"} aria-hidden="true" />
          <h3 className="text-sm font-semibold text-foreground-900">Master CoE</h3><span className="text-xs text-foreground-500">20 h a week · one unit at a time</span>
          <span className="ml-auto text-xs text-foreground-600">{coe.length} units{data.coeCycles ? ` · ${data.coeCycles} cycles` : ""}{coe.length ? ` · ${shortDate(data.coeStart ?? coe[0].startDate as string)} – ${shortDate(data.coeLast ?? coe.reduce((m, x) => ((x.endDate as string) > m ? x.endDate as string : m), ""))}` : ""}</span>
        </button>
        {open.coe ? <><ul className="max-h-[52vh] divide-y divide-background-100 overflow-auto">
          {coeLines.map((l) => l.k === "b" ? <BreakRow key={"b" + l.b.id} b={l.b} /> : <li key={l.r.unitId} draggable={canMove} data-testid={`unit-row-${l.r.code}`}
            onDragStart={(e) => { setDrag(l.r.unitId); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDrag(null); setOver(null); }}
            onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(l.r.unitId); } }} onDrop={(e) => onDrop(e, l.r.unitId)}
            className={"flex items-center gap-2 px-3 py-2 " + (drag === l.r.unitId ? "opacity-40 " : "") + (over === l.r.unitId && drag !== l.r.unitId ? "bg-primary-50 outline outline-2 -outline-offset-2 outline-primary-300" : "")}>
            {canMove ? <span className="cursor-grab rounded p-0.5 text-foreground-400 hover:bg-background-100 hover:text-foreground-700" title="Drag to move"><i className="ri-draggable text-base" aria-hidden="true" /></span> : null}
            <input type="number" min={1} max={shown.length} aria-label={`Position of ${l.r.code}`} title="Type a new number to move this unit" key={`${l.r.unitId}-${l.n}`} defaultValue={l.n} disabled={!canMove}
              onBlur={(e) => { const n = Number(e.target.value); if (n && n !== l.n) moveTo(l.r.unitId, n - 1); else e.target.value = String(l.n); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
              className="w-10 shrink-0 rounded-md border-2 border-primary-300 bg-white px-1 py-0.5 text-center text-sm font-semibold text-primary-800 focus:border-primary-600 focus:outline-none disabled:border-transparent disabled:bg-transparent disabled:text-foreground-500" />
            <span className="min-w-0 flex-1"><b className="block text-sm font-semibold text-foreground-900">{l.r.code}</b><span className="block truncate text-xs text-foreground-500" title={l.r.name}>{l.r.name}</span></span>
            <span className={"flex shrink-0 flex-col items-end gap-1 " + (dirty ? "opacity-40" : "")}>
              <span className="flex items-center gap-1">
                <DatePicker type="date" aria-label={`${l.r.code} CoE start`} className={dateCls} value={l.r.startDate ?? ""} disabled={busy || dirty} onChange={(e) => coeDate(l.r, "start", e.target.value)} />
                <span className="text-foreground-400">→</span>
                <DatePicker type="date" aria-label={`${l.r.code} CoE end`} className={dateCls} value={l.r.endDate ?? ""} min={l.r.startDate ?? undefined} disabled={busy || dirty} onChange={(e) => coeDate(l.r, "end", e.target.value)} />
              </span>
              <span className="text-[11px] text-foreground-500">{l.r.startDate && l.r.endDate ? `${weeks(l.r.startDate, l.r.endDate)} wk` : ""}</span>
            </span>
          </li>)}
        </ul>
        {dirty ? <div className="flex flex-wrap items-center gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2.5" role="status" data-testid="unit-order-bar">
          <span className="text-sm text-amber-900">New order: the dates update when you save (both calendars are rebuilt).</span>
          <button type="button" disabled={!!saving} onClick={() => setMoved(null)} className="ml-auto rounded-md border border-background-300 bg-white px-3 py-1.5 text-xs font-semibold text-foreground-800 hover:bg-background-100">Undo</button>
          <button type="button" disabled={!!saving} onClick={() => void saveOrder()} data-testid="unit-order-save" className="rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Save new order</button>
        </div> : null}</> : dirty ? <p className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">New order not saved yet: open to save or undo it.</p> : null}
      </div>

      <div className={card}>
        <button type="button" aria-expanded={open.voe} onClick={() => setOpen((o) => ({ ...o, voe: !o.voe }))} data-testid="schedule-toggle-voe"
          className={"flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-2.5 text-left hover:bg-background-50 " + (open.voe ? "border-b border-background-200" : "")}>
          <i className={(open.voe ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line") + " text-lg text-foreground-500"} aria-hidden="true" />
          <h3 className="text-sm font-semibold text-foreground-900">Master VoE</h3><span className="text-xs text-foreground-500">up to 40 h a week · units can run together</span>
          <span className="ml-auto text-xs text-foreground-600">{voe.length} units{voeSpan ? ` · ${voeSpan.cycles} cycle${voeSpan.cycles === 1 ? "" : "s"} · ${shortDate(voeSpan.from)} – ${shortDate(voeSpan.to)}` : ""}</span>
        </button>
        {!open.voe ? null : !voe.length ? <p className="px-4 py-6 text-center text-sm text-foreground-500">No Master VoE calendar yet.</p> : <ul className="max-h-[52vh] divide-y divide-background-100 overflow-auto">
          {voeLines.map((l, gi) => l.k === "b" ? <BreakRow key={"b" + l.b.id} b={l.b} /> : <li key={"g" + gi} className={l.g.length > 1 ? "border-l-4 border-primary-300 bg-primary-50/30" : ""}>
            {l.g.length > 1 ? <p className="px-3 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-primary-700" data-testid="voe-together"><i className="ri-links-line mr-1" aria-hidden="true" />Running together · {l.g.length} units <span className="normal-case tracking-normal">({l.g.map((x) => unitOf.get(x.unitId)?.code ?? x.unitId).join(", ")})</span></p> : null}
            {l.g.map((r) => { const u = unitOf.get(r.unitId); return <div key={`${r.unitId}-${r.cycle}`} className="flex items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1"><b className="block text-sm font-semibold text-foreground-900">{u?.code ?? r.unitId}</b><span className="block truncate text-xs text-foreground-500" title={u?.name}>{u?.name}{r.rates.length ? ` · ${[...new Set(r.rates)].join(" / ")} h a week` : ""}</span></span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="flex items-center gap-1">
                  <DatePicker type="date" aria-label={`${u?.code ?? ""} VoE start`} className={dateCls} value={r.startDate} disabled={busy} onChange={(e) => voeDate(r, "start", e.target.value)} />
                  <span className="text-foreground-400">→</span>
                  <DatePicker type="date" aria-label={`${u?.code ?? ""} VoE end`} className={dateCls} value={r.endDate} min={r.startDate} disabled={busy} onChange={(e) => voeDate(r, "end", e.target.value)} />
                </span>
                <span className="text-[11px] text-foreground-500">{weeks(r.startDate, r.endDate)} wk</span>
              </span>
            </div>; })}
          </li>)}
        </ul>}
      </div>
    </div>

    {pres.length ? <PrereqRuns pres={pres} courseId={courseId} reloadKey={mine} /> : null}
  </section>;
}

// PREREQ-VIEW (owner 2026-12-13: "allow to choose CoE PreReq or VoE PreReq in view"): one PreReq calendar at a time, picked with a switch.
// PREREQ-OWN-RUN (owner 2026-12-13: "you can't finish 13, 20 days before, finish without breaks, students don't like breaks"): every Regular
// unit start has its own PreReq run, laid by the rule to finish right before it (master_units_prereq, the Units + PreReq tab's rows), not
// an earlier run shared with other starts. One cycle at a time (cycle picker); the gap shows "Right before" when only a weekend is between.
// rule-policy: technical prereq-own-run 2026-12-13 owner (PREREQ-OWN-RUN): the runs read per unit start; no configurable value.
interface PreRow { start: string; end: string; cycle: number; started: boolean; units: { code: string }[];
  run: { start: string; end: string; hours?: number; classDays?: number; units: { code: string; start: string; end: string }[] } | null; freeNote: string | null; problems: { level: string; text: string }[] }
interface OffInfo { breaks: { label: string; start: string; end: string }[]; holidays: { date: string; name: string; status: string }[] }
// PREREQ-WHY (owner 2026-12-13: "show why it's taking this long"): under each run, the term breaks and public holidays that pause it or
// sit between its last class and the unit start, read from the same calendar the rule skips (master_units_prereq breaks / holidays).
// rule-policy: technical prereq-why 2026-12-13 owner (PREREQ-WHY): explanation only; no configurable value.
function prereqWhy(run: { start: string; end: string }, start: string, off: OffInfo): { pause: string[]; gap: string[] } {
  const day = 86400000; const iso = (n: number) => new Date(n).toISOString().slice(0, 10);
  const weekdays = (a: string, b: string) => { const out: string[] = []; for (let n = Date.parse(a) + day; n < Date.parse(b); n += day) { const w = new Date(n).getUTCDay(); if (w !== 0 && w !== 6) out.push(iso(n)); } return out; };
  const explain = (days: string[], others: boolean) => {
    const out: string[] = []; const left = new Set(days);
    for (const b of off.breaks) { const hit = days.filter((d) => d >= b.start && d <= b.end); if (!hit.length) continue; hit.forEach((d) => left.delete(d)); out.push(`${b.label} (${dayDate(b.start)} – ${dayDate(b.end)})`); }
    for (const h of off.holidays) { if (h.status !== "confirmed" || !left.has(h.date)) continue; left.delete(h.date); out.push(`${h.name} (${dayDate(h.date)})`); }
    if (others && left.size) out.push(`${left.size} weekday${left.size === 1 ? "" : "s"} with no class in the PreReq week`);
    return out;
  };
  return { pause: explain(weekdays(run.start, run.end), false), gap: explain(weekdays(run.end, start), true) };
}
function PrereqRuns({ pres, courseId, reloadKey }: { pres: ("coe_prereq" | "voe_prereq")[]; courseId: string; reloadKey: number }) {
  const [pick, setPick] = useState<"coe_prereq" | "voe_prereq" | null>(null);
  const c = pick && pres.includes(pick) ? pick : pres[0];
  const side = c === "coe_prereq" ? "coe" : "voe";
  const [cycles, setCycles] = useState<{ cycle: number; start: string; end: string }[] | null>(null);
  const [cycle, setCycle] = useState<number | null>(null);
  const [rows, setRows] = useState<PreRow[] | null>(null);
  const [off, setOff] = useState<OffInfo>({ breaks: [], holidays: [] });
  // PREREQ-START-EDIT: the run opened in the edit drawer, the starts chosen by hand, and a reload after a save
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const bump = 0;
  const [error, setError] = useState("");
  const prev = useRef<Record<string, string>>({});
  const [moved, setMoved] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    setCycles(null); setRows(null); setError("");
    void supabase.rpc("master_units_prereq", { p_course: courseId, p_side: side, p_cycle: -1 }).then(({ data: d, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      const list = ((d as { cycles?: { cycle: number; start: string; end: string }[] }).cycles ?? []);
      setCycles(list);
      setCycle((cur) => (cur != null && list.some((x) => x.cycle === cur) ? cur : list[0]?.cycle ?? null));
    });
    return () => { live = false; };
  }, [courseId, side, reloadKey]);
  useEffect(() => {
    if (cycle == null) return;
    let live = true;
    setRows(null);
    void supabase.rpc("master_units_prereq", { p_course: courseId, p_side: side, p_cycle: cycle }).then(({ data: d, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      const got = ((d as { rows?: PreRow[] }).rows ?? []);
      const o = d as Partial<OffInfo>;
      setOff({ breaks: o.breaks ?? [], holidays: o.holidays ?? [] });
      // a unit start whose run changed since the last read is marked Moved
      const key = (r: PreRow) => `${side}|${r.start}`;
      const val = (r: PreRow) => (r.run ? `${r.run.start}|${r.run.end}` : "");
      const changed = new Set(got.filter((r) => prev.current[key(r)] !== undefined && prev.current[key(r)] !== val(r)).map((r) => r.start));
      for (const r of got) prev.current[key(r)] = val(r);
      setMoved(changed);
      setRows(got);
    });
    return () => { live = false; };
  }, [courseId, side, cycle, reloadKey, bump]);
  useEffect(() => {
    let live = true;
    void supabase.from("prereq_run_starts").select("unit_start, run_start").eq("course_id", courseId).eq("calendar", side).then(({ data: d }) => {
      if (live) setChosen(Object.fromEntries(((d ?? []) as { unit_start: string; run_start: string }[]).map((x) => [x.unit_start, x.run_start])));
    });
    return () => { live = false; };
  }, [courseId, side, reloadKey, bump]);
  const between = (a: string, b: string) => { const out: number[] = []; for (let n = Date.parse(a) + 86400000; n < Date.parse(b); n += 86400000) out.push(new Date(n).getUTCDay()); return out; };
  const gapLabel = (end: string, start: string) => {
    const days = between(end, start);
    if (!days.length) return "The day before";
    if (days.every((w) => w === 0 || w === 6)) return "Right before (weekend between)";
    return `${days.length} days before`;
  };
  return <div className="rounded-xl border border-background-200 bg-white" data-testid="unit-schedule-prereq">
    <div className="flex flex-wrap items-center gap-2 border-b border-background-200 px-4 py-2.5">
      <h3 className="text-sm font-semibold text-foreground-900">PreReq runs</h3>
      {pres.length > 1 ? <div role="group" aria-label="PreReq calendar" className="flex overflow-hidden rounded-lg border border-background-300">
        {pres.map((k) => <button key={k} type="button" aria-pressed={c === k} onClick={() => { setPick(k); setCycle(null); }} data-testid={`unit-schedule-pick-${k}`}
          className={"min-h-9 px-3 text-xs font-semibold " + (c === k ? "bg-foreground-900 text-background-50" : "bg-white text-foreground-700 hover:bg-background-100")}>{NAMES[k]}</button>)}
      </div> : <span className="text-xs font-semibold text-foreground-700">{NAMES[c]}</span>}
      {cycles && cycles.length > 1 ? <SearchableSelect aria-label="Cycle" value={cycle ?? ""} onChange={(e) => setCycle(Number(e.target.value))} className="min-h-9 rounded-lg border border-background-300 bg-white px-2 text-xs font-semibold text-foreground-800">
        {cycles.map((x) => <option key={x.cycle} value={x.cycle}>Cycle {x.cycle} · {shortDate(x.start)} – {shortDate(x.end)}</option>)}
      </SearchableSelect> : null}
      {/* // rule-policy: technical prereq-follows-regular 2026-12-12 owner (PREREQ-FOLLOWS-REGULAR): "Admin can't change prereq batch time"; no configurable value. */}
      <span className="ml-auto text-xs text-foreground-500" data-testid={`unit-schedule-follows-${c}`}><InheritSign className="!ml-0 mr-1" sign={sign("inherited", side === "coe" ? "Master CoE" : "Master VoE", "PreReq times follow the master calendar's units.")} />Follows the {side === "coe" ? "Master CoE" : "Master VoE"} units</span>
    </div>
    <p className="px-4 pt-2 text-xs text-foreground-500" data-testid="unit-schedule-prereq-note">Every Regular unit start has its own PreReq run, finished right before it (term breaks and public holidays are skipped). Change a unit&rsquo;s dates above and its PreReq run moves with it.</p>
    {error ? <p role="alert" className="mx-4 my-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      : !rows ? <LoadingState variant="spinner" label={`Laying the ${NAMES[c]} runs`} tips={["Counting each PreReq unit's hours…", "Working back from each unit start…", "Skipping term breaks and public holidays…", "Almost there…"]} />
      : !rows.length ? <p className="px-4 py-4 text-sm text-foreground-500">No unit starts in this cycle.</p> : <>
      <div className="hidden grid-cols-[1fr_1.6fr_0.9fr] gap-3 px-4 pt-2 text-[11px] font-semibold uppercase tracking-wide text-foreground-500 sm:grid"><span>Unit start</span><span>PreReq run</span><span>Finished</span></div>
      <ul className="divide-y divide-background-100">{rows.map((r, idx) => { const isMoved = moved.has(r.start);
        return <li key={r.start} data-testid={`unit-schedule-run-${c}`} className={"grid gap-1.5 px-4 py-2.5 sm:grid-cols-[1fr_1.6fr_0.9fr] sm:gap-3 " + (isMoved ? "bg-green-50" : "")}>
          <div className="text-sm font-semibold text-foreground-900"><span className="text-[11px] font-medium uppercase tracking-wide text-foreground-500 sm:hidden">Unit start </span>{dayDate(r.start)}
            {idx === 0 && cycle === cycles?.[0]?.cycle ? <span className="ml-1.5 rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-800 ring-1 ring-primary-200">First start</span> : r.started ? <span className="ml-1.5 text-[11px] font-normal text-foreground-500">(started)</span> : null}
            <span className="block text-[11px] font-normal text-foreground-500">{r.units.map((u) => u.code).join(", ")}</span></div>
          {r.run ? <div>
            <div className="text-xs font-semibold text-foreground-800">{dayDate(r.run.start)} → {dayDate(r.run.end)}{chosen[r.start] ? <span className="ml-1.5 rounded-full bg-primary-50 px-2 py-0.5 text-[11px] text-primary-800 ring-1 ring-primary-200" data-testid="unit-schedule-run-chosen">Start set by hand</span> : null}{isMoved ? <span className="ml-1.5 rounded-full bg-green-100 px-2 py-0.5 text-[11px] text-green-800" data-testid="unit-schedule-run-moved">Moved</span> : null}</div>
            <div className="mt-0.5 space-y-0.5">{r.run.units.map((l, i) => <div key={`${l.code}-${i}`} className="text-xs"><b className="font-semibold text-foreground-900">{l.code}</b> <span className="text-foreground-700">{dayDate(l.start)} → {dayDate(l.end)}</span></div>)}</div>
          </div> : <div className="text-xs font-semibold text-red-700">No room for the PreReq before this start</div>}
          <div className="space-y-1 text-xs">{r.run ? (() => { const why = prereqWhy(r.run, r.start, off); return <>
            {why.gap.length ? <span className="block text-foreground-600" data-testid="unit-schedule-run-why-gap"><b className="font-semibold">Why the gap:</b> no classes on {why.gap.join(", ")}</span> : null}
            {why.pause.length ? <span className="block text-amber-800" data-testid="unit-schedule-run-why-pause"><b className="font-semibold">Paused for:</b> {why.pause.join(", ")}{r.run.hours ? ` (${Math.round(r.run.hours * 10) / 10} h over ${r.run.classDays ?? "?"} class days)` : ""}</span> : null}
          </>; })() : null}
            {r.run ? <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 font-semibold text-green-800 ring-1 ring-green-200" data-testid="unit-schedule-run-before"><i className="ri-check-line" aria-hidden="true" />{gapLabel(r.run.end, r.start)}</span> : null}
            {r.freeNote ? <span className="block text-foreground-500">across the {r.freeNote}</span> : null}
            {r.run && r.run.end >= r.start ? <span className="block font-semibold text-red-700">Ends on or after the unit start</span> : null}
            {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): STUDENT-PLACE screens (owner 2026-12-16: "everything follows the master"): a PreReq run's dates come from the master calendar; change the master instead. */}
            <span className="mt-1 block text-foreground-500" data-testid="unit-schedule-run-master">Dates follow the master calendar: change the unit dates there.</span>
            {r.problems.filter((x) => x.level === "red").map((x, i) => <span key={i} className="block font-semibold text-red-700">{x.text}</span>)}</div>
        </li>; })}</ul>
    </>}
  </div>;
}

/** PREREQ-SOURCE (owner 2026-12-21): which PreReq the course's VoE students take, with Choose / Change opening the gap drawer. */
function PrereqSourceLine({ courseId }: { courseId: string }) {
  const [state, setState] = useState<PrereqSourceState | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => { prereqSourceGet(courseId).then(setState).catch(() => setState(null)); }, [courseId]);
  useEffect(() => { load(); }, [load]);
  useDataChanged(load);
  if (!state?.needed) return null;
  return <div className={`flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 text-sm ${state.confirmed ? "border-background-200 bg-white" : "border-amber-300 bg-amber-50"}`} data-testid="prereq-source-line">
    <b className="text-foreground-900">PreReq for VoE students:</b>
    <span className="text-foreground-800">{PREREQ_SOURCE_LABEL[state.source]}{state.confirmed ? "" : " (preselected, not confirmed: the course is not published until it is)"}</span>
    <button type="button" className={changeBtn + " ml-auto"} onClick={() => setOpen(true)} data-testid="prereq-source-open">
      <i className="ri-git-branch-line" aria-hidden="true" />{state.confirmed ? (state.canEdit ? "Change" : "See the gaps") : (state.canEdit ? "Choose" : "See the gaps")}</button>
    {open ? <PrereqSourceDrawer courseId={courseId} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); }} /> : null}
  </div>;
}

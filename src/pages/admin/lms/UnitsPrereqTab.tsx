import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";
import type { RtoCourse } from "@/pages/admin/lib/rto";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

/**
 * UNITS-PREREQ-TAB (owner 2026-12-12): the "Units + PreReq" tab of the master calendars. Each Regular unit start of the side (CoE / VoE)
 * and cycle, with the PreReq run placed for it by the one PreReq rule (PREREQ-EXACT-HOURS: exact hours, the latest Monday that still ends
 * before the unit starts, term breaks and public holidays skipped). Read-only for everyone who can open the calendars; Change dates
 * (Admin / RTO Manager) moves a Regular unit start only, and the PreReq is laid again by the rule.
 * Drawers: ?run=<unit start> (the PreReq run), ?move=<unit start> (Change dates).
 */
// rule-policy: technical units-prereq-tab 2026-12-12 owner (UNITS-PREREQ-TAB): the Units + PreReq view and Change dates panel; layout only, no configurable value.

type Problem = { kind: string; level: "red" | "amber"; text: string };
type RunUnit = { code: string; unitId: string; hours: number; start: string; end: string; days: number };
type Run = { start: string; end: string; monday: string; hours: number; need: number; classDays: number; units: RunUnit[] };
type Made = { batchId: string; cycle: number; start: string; end: string; hours: number; classDays: number; students: number; used: boolean };
type Row = {
  start: string; end: string; cycle: number; started: boolean; students: number; freeDays: number | null; freeNote: string | null;
  units: { id: string; unitId: string; code: string; name: string; start: string; end: string }[];
  run: Run | null; made: Made[]; problems: Problem[];
};
type Break = { label: string; start: string; end: string; predicted: boolean };
type Holiday = { date: string; name: string; status: "confirmed" | "review" };
type View = {
  side: "coe" | "voe"; today: string; hasPrereq: boolean; holidaysUntil: string | null; canMove: boolean; predictedBreaks: boolean;
  cycles: { cycle: number; start: string; end: string }[]; breaks: Break[]; holidays: Holiday[]; rows: Row[];
};
type Check = {
  ok: boolean; problems: string[]; changes: { what: string; from: string; to: string }[]; students: number;
  units: { id: string; code: string; oldStart: string; oldEnd: string; newStart: string; newEnd: string }[];
  prereqStart: string | null; prereqEnd: string | null;
};
type Detail = {
  start: string | null; end: string | null; week: { weekday: number; start: string; end: string; type?: string }[];
  units: RunUnit[]; classes: { date: string; start: string; end: string; hours: number; code: string }[];
  skipped: { date: string; why: string | null }[]; room: string | null; trainer: string | null;
  made: { batchId: string; start: string; end: string; hours: number; students: number; used: boolean } | null;
  students: { enrolmentId: string; name: string }[];
};

// ------------------------------------------------------------------ dates (UTC day numbers, so no time zone drift)
const DAY = 864e5;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const toN = (s: string) => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d) / DAY; };
const toS = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const dt = (n: number) => new Date(n * DAY);
const isoDow = (n: number) => (dt(n).getUTCDay() + 6) % 7; // Monday 0
const mondayOf = (n: number) => n - isoDow(n);
const fmt = (s: string | null | undefined, year = false) => { if (!s) return "—"; const d = dt(toN(s)); return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ""}`; };
const fmtRange = (a: string | null | undefined, b: string | null | undefined) => (!a || !b ? "—" : `${fmt(a)} – ${fmt(b, true)}`);
const monthYear = (s: string) => { const d = dt(toN(s)); return `${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const hrs = (h: number | null | undefined) => (h == null ? "—" : `${Math.round(h * 10) / 10} h`);
const time = (t: string) => t.slice(0, 5);

const btn = "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-background-300 bg-background-50 px-3 text-xs font-semibold text-foreground-800 hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50";
const btnPrimary = "inline-flex min-h-11 items-center justify-center rounded-lg bg-primary-500 px-4 text-sm font-semibold text-background-50 hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-50";
const chipRed = "rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-red-200";
const chipAmber = "rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200";
const chipGreen = "rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-800 ring-1 ring-green-200";
const hatch = "repeating-linear-gradient(45deg, rgba(92,84,76,.16) 0 6px, transparent 6px 12px)";
const hatchAmber = "repeating-linear-gradient(45deg, rgba(217,119,6,.22) 0 6px, transparent 6px 12px)";

export default function UnitsPrereqTab({ course }: { course: RtoCourse }) {
  const [params, setParams] = useSearchParams();
  const side: "coe" | "voe" = params.get("side") === "voe" ? "voe" : params.get("side") === "coe" ? "coe" : course.cricos ? "coe" : "voe";
  const cycleParam = params.get("cycle");
  const [cycles, setCycles] = useState<View["cycles"] | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [showPlanned, setShowPlanned] = useState(true);
  const version = useDataVersion();
  const setParam = useCallback((k: string, v: string | null) => setParams((p) => { if (v == null) p.delete(k); else p.set(k, v); return p; }, { replace: true }), [setParams]);

  // the cycle list first (cheap: no runs), then the chosen cycle
  useEffect(() => {
    let live = true;
    void supabase.rpc("master_units_prereq", { p_course: course.id, p_side: side, p_cycle: -1 }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      setCycles((data as View).cycles ?? []);
    });
    return () => { live = false; };
  }, [course.id, side, version]);
  const today = view?.today ?? toS(Math.floor(Date.now() / DAY));
  const cycle: number | "all" | null = useMemo(() => {
    if (cycleParam === "all") return "all";
    if (!cycles) return null;
    const n = Number(cycleParam);
    if (cycleParam && cycles.some((c) => c.cycle === n)) return n;
    const t = toN(today);
    return (cycles.find((c) => toN(c.start) <= t && toN(c.end) >= t) ?? cycles.find((c) => toN(c.start) > t) ?? cycles[0])?.cycle ?? "all";
  }, [cycleParam, cycles, today]);
  useEffect(() => {
    if (cycle == null) return;
    let live = true;
    setError("");
    void supabase.rpc("master_units_prereq", { p_course: course.id, p_side: side, p_cycle: cycle === "all" ? null : cycle }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      setView(data as View);
    });
    return () => { live = false; };
  }, [course.id, side, cycle, version]);
  // a new side or cycle starts from the loading state
  useEffect(() => { setView(null); }, [course.id, side, cycle]);

  const runOpen = params.get("run");
  const moveOpen = params.get("move");
  const rows = view?.rows ?? [];
  const runRow = rows.find((r) => r.start === runOpen) ?? null;
  const moveRow = rows.find((r) => r.start === moveOpen) ?? null;
  const cycleInfo = cycles?.find((c) => c.cycle === cycle);
  const late = view?.holidaysUntil ? rows.some((r) => r.end > (view.holidaysUntil as string)) : false;
  const sideName = side === "coe" ? "CoE" : "VoE";

  return <div className="space-y-4" data-testid="units-prereq">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Side" className="flex overflow-hidden rounded-lg border border-background-300 bg-background-50">
          {(["coe", "voe"] as const).map((s) => <button key={s} type="button" aria-pressed={side === s} onClick={() => { setParam("side", s); setParam("cycle", null); }}
            className={`min-h-11 px-4 text-sm ${side === s ? "bg-foreground-900 font-semibold text-background-50" : "font-medium text-foreground-700 hover:bg-background-100"}`}>{s === "coe" ? "CoE" : "VoE"}</button>)}
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold text-foreground-700">Cycle
          <SearchableSelect value={cycle == null ? "" : String(cycle)} onChange={(e) => setParam("cycle", e.target.value)} disabled={!cycles}
            className="min-h-11 min-w-64 rounded-lg border border-background-300 bg-background-50 px-3 text-sm font-medium">
            {!cycles ? <option value="">Loading…</option> : null}
            {(cycles ?? []).map((c) => <option key={c.cycle} value={c.cycle}>Cycle {c.cycle} · {monthYear(c.start)} – {monthYear(c.end)}</option>)}
            <option value="all">All cycles</option>
          </SearchableSelect>
        </label>
        {view?.hasPrereq === false ? null : <label className="flex items-center gap-2 text-sm text-foreground-700"><input type="checkbox" checked={showPlanned} onChange={(e) => setShowPlanned(e.target.checked)} className="h-4 w-4 accent-primary-500" /> Show planned PreReq runs</label>}
      </div>
      <Legend prereq={view?.hasPrereq !== false} />
    </div>
    {/* UNITS-TAB-ALL (owner 2026-12-21): a course without PreReq units shows its unit starts per cycle, with no PreReq runs. */}
    {/* // rule-policy: technical units-tab-all 2026-12-21 owner (UNITS-TAB-ALL): the units timeline for every course; layout only, no configurable value. */}
    {view && !view.hasPrereq ? <p className="rounded-xl border border-background-200 bg-background-50 px-4 py-3 text-sm text-foreground-700">
      The {sideName} unit starts of each cycle, with the term breaks and public holidays. This course has no PreReq units{view.canMove ? "; use Change dates to move a unit" : ""}.
    </p> : <p className="rounded-xl border border-background-200 bg-background-50 px-4 py-3 text-sm text-foreground-700">
      Each Regular unit start gets its own PreReq run. A run starts on a Monday, has only its units&rsquo; hours and finishes before the unit starts; term breaks and public holidays are skipped. Click a row to see its classes{view?.canMove ? ", or use Change dates to move a unit: its PreReq is laid again from the new start" : ""}.
    </p>}
    {late ? <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      Public holidays are loaded only up to {fmt(view?.holidaysUntil, true)}. Runs after that date do not skip public holidays yet.</p> : null}
    {view?.predictedBreaks ? <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      Some term breaks shown here are predicted (amber hatching): the school terms are not published yet, so check them before relying on these dates.</p> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    {!view ? (error ? null : <LoadingState variant="table" rows={6} columns={6} label="Loading the units and their PreReq runs" />) : <>
      <Timeline view={view} showPlanned={showPlanned} title={cycle === "all" ? `${sideName} · all cycles` : cycleInfo ? `${sideName} · Cycle ${cycleInfo.cycle} · ${fmtRange(cycleInfo.start, cycleInfo.end)}` : sideName}
        onOpen={(s) => { if (view.hasPrereq) setParam("run", s); }} />
      <UnitsTable view={view} showPlanned={showPlanned} onOpen={(s) => { if (view.hasPrereq) setParam("run", s); }} onMove={(s) => setParam("move", s)} />
    </>}
    {runRow && view ? <RunDrawer courseId={course.id} side={side} row={runRow} canMove={view.canMove} onClose={() => setParam("run", null)}
      onMove={() => { setParam("run", null); setParam("move", runRow.start); }}
      onSchedule={() => { setParam("run", null); setParams((p) => { p.set("load", `${side}-prereq`); return p; }, { replace: true }); }} /> : null}
    {moveRow && view?.canMove ? <MoveDrawer courseId={course.id} side={side} row={moveRow} view={view} onClose={() => setParam("move", null)} /> : null}
  </div>;
}

function Legend({ prereq = true }: { prereq?: boolean }) {
  return <div className="flex flex-wrap items-center gap-4 text-xs text-foreground-700" aria-label="Legend">
    <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm bg-orange-200" />Regular unit</span>
    {prereq ? <><span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm bg-blue-700" />PreReq run (students placed)</span>
    <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm border-[1.5px] border-dashed border-blue-700 bg-blue-50" />PreReq run (planned)</span></> : null}
    <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm" style={{ background: hatch }} />Term break</span>
    <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm" style={{ background: hatchAmber }} />Predicted break</span>
    <span className="flex items-center gap-1.5"><span className="h-3.5 w-0.5 bg-red-600" />Public holiday</span>
    <span className="flex items-center gap-1.5"><span className="h-3.5 w-0.5 bg-amber-500" />Holiday to confirm</span>
  </div>;
}

// ------------------------------------------------------------------ timeline (weeks across, one row per unit start)
const W = 40; // px per week
function Timeline({ view, showPlanned, title, onOpen }: { view: View; showPlanned: boolean; title: string; onOpen: (start: string) => void }) {
  const rows = view.rows;
  if (!rows.length) return <section className="rounded-2xl border border-background-200 bg-background-50 p-5 text-sm text-foreground-600">No unit starts in this cycle.</section>;
  const first = Math.min(...rows.map((r) => toN(r.run?.monday ?? r.start)));
  const n0 = mondayOf(first);
  const last = Math.max(...rows.map((r) => toN(r.end)));
  const weeks = Math.ceil((last - n0 + 1) / 7) + 1;
  const px = (n: number) => Math.round(((n - n0) * W) / 7);
  const width = weeks * W;
  const months: { left: number; name: string }[] = [];
  let lastM = -1;
  for (let i = 0; i < weeks; i++) { const d = dt(n0 + i * 7); if (d.getUTCMonth() !== lastM) { lastM = d.getUTCMonth(); months.push({ left: i * W, name: `${MON[lastM]} ${d.getUTCFullYear()}` }); } }
  const t = toN(view.today);
  const runCount = rows.filter((r) => r.run).length;
  return <section aria-label="Timeline" className="overflow-hidden rounded-2xl border border-background-200 bg-background-50">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-background-200 px-4 py-3">
      <h3 className="font-heading text-base font-semibold text-foreground-950">{title}</h3>
      <span className="text-xs text-foreground-600">{rows.length} unit start{rows.length === 1 ? "" : "s"}{view.hasPrereq ? ` · ${runCount} PreReq run${runCount === 1 ? "" : "s"}` : ""}</span>
    </div>
    <div className="flex">
      <div className="w-56 flex-none border-r border-background-200">
        <div className="flex h-12 items-end border-b border-background-200 bg-background-100 px-4 pb-2 text-xs font-semibold text-foreground-600">Regular unit</div>
        {rows.map((r) => <button key={r.start} type="button" onClick={() => onOpen(r.start)}
          className="flex h-16 w-full flex-col justify-center gap-0.5 border-b border-background-100 px-4 text-left hover:bg-background-100">
          <span className="truncate text-sm font-semibold text-foreground-900">{r.units.map((u) => u.code).join(", ")}</span>
          <span className="text-xs text-foreground-600">Starts {fmt(r.start, true)}</span>
        </button>)}
      </div>
      <div className="min-w-0 flex-1 overflow-x-auto">
        <div className="relative" style={{ width }}>
          <div className="relative h-12 border-b border-background-200 bg-background-100">
            {months.map((m) => <span key={m.left} className="absolute top-1.5 pl-1.5 text-xs font-semibold text-foreground-700" style={{ left: m.left }}>{m.name}</span>)}
            {Array.from({ length: weeks }, (_, i) => <span key={i} className="absolute bottom-1.5 pl-1.5 text-[11px] text-foreground-500" style={{ left: i * W }}>{dt(n0 + i * 7).getUTCDate()}</span>)}
          </div>
          <div className="relative" style={{ background: `repeating-linear-gradient(to right, rgb(0 0 0 / .05) 0 1px, transparent 1px ${W}px)` }}>
            {view.breaks.map((b) => <div key={b.start} title={b.label} className="absolute inset-y-0" style={{ left: px(toN(b.start)), width: Math.max(2, px(toN(b.end) + 1) - px(toN(b.start))), background: b.predicted ? hatchAmber : hatch }} />)}
            {view.holidays.map((h) => <div key={h.date + h.name} title={`${h.name}, ${fmt(h.date, true)}${h.status === "review" ? " (to confirm)" : ""}`}
              className={`absolute inset-y-0 w-0.5 ${h.status === "confirmed" ? "bg-red-600/60" : "bg-amber-500/70"}`} style={{ left: px(toN(h.date)) + Math.round(W / 14) }} />)}
            {t >= n0 && t <= n0 + weeks * 7 ? <div title={`Today, ${fmt(view.today, true)}`} className="absolute inset-y-0 z-10 w-0.5 bg-foreground-900" style={{ left: px(t) }}>
              <span className="absolute -top-0.5 left-1 rounded bg-foreground-900 px-1 text-[10px] font-semibold text-background-50">Today</span></div> : null}
            {rows.map((r) => {
              const placed = r.students > 0;
              const run = r.run && (showPlanned || placed) ? r.run : null;
              const rs = toN(r.start), re = toN(r.end);
              return <button key={r.start} type="button" onClick={() => onOpen(r.start)} aria-label={`${r.units.map((u) => u.code).join(", ")}: open its PreReq run`}
                className="relative block h-16 w-full border-b border-background-100 text-left hover:bg-background-100/60">
                {run ? <>
                  <span className="absolute top-[21px] h-0 border-t-[1.5px] border-dashed border-foreground-400" style={{ left: px(toN(run.end) + 1), width: Math.max(0, px(rs) - px(toN(run.end) + 1)) }} />
                  <span className={`absolute top-2.5 flex h-6 items-center overflow-hidden whitespace-nowrap rounded-md px-1.5 text-[11px] font-semibold ${placed ? "bg-blue-700 text-white" : "border-[1.5px] border-dashed border-blue-700 bg-blue-50 text-blue-900"}`}
                    style={{ left: px(toN(run.start)), width: Math.max(8, px(toN(run.end) + 1) - px(toN(run.start))) }}>PreReq</span>
                  <span className="absolute top-9 whitespace-nowrap text-[11px] text-foreground-700" style={{ left: px(toN(run.start)) }}>{fmt(run.start)} – {fmt(run.end)} · {hrs(run.hours)}</span>
                </> : null}
                <span className="absolute top-2.5 flex h-6 items-center overflow-hidden whitespace-nowrap rounded-md bg-orange-200 px-2 text-xs font-semibold text-orange-950"
                  style={{ left: px(rs), width: Math.max(8, px(re + 1) - px(rs)) }}>{r.units.map((u) => u.code).join(", ")}</span>
                {r.problems.some((p) => p.level === "red") ? <span className="absolute top-9 text-[11px] font-semibold text-red-700" style={{ left: px(rs) }}>Check</span> : null}
              </button>;
            })}
          </div>
        </div>
      </div>
    </div>
  </section>;
}

function Checks({ row }: { row: Row }) {
  const red = row.problems.filter((p) => p.level === "red");
  return <div className="flex flex-wrap gap-1.5">
    {!red.length && row.run ? <span className={chipGreen}>Ends before start</span> : null}
    {row.problems.map((p) => <span key={p.kind + p.text} className={p.level === "red" ? chipRed : chipAmber}>{p.text}</span>)}
  </div>;
}

function UnitsTable({ view, showPlanned, onOpen, onMove }: { view: View; showPlanned: boolean; onOpen: (s: string) => void; onMove: (s: string) => void }) {
  const th = "border-b border-background-200 bg-background-100 px-3 py-2.5 text-left text-xs font-semibold text-foreground-600";
  const td = "border-b border-background-100 px-3 py-3 align-middle";
  return <section aria-label="Unit starts" className="overflow-hidden rounded-2xl border border-background-200 bg-background-50">
    <h3 className="border-b border-background-200 px-4 py-3 font-heading text-base font-semibold text-foreground-950">{view.hasPrereq ? "Unit starts and their PreReq runs" : "Unit starts"}</h3>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] border-separate border-spacing-0 text-sm">
        <thead><tr>
          <th scope="col" className={th}>Regular unit</th><th scope="col" className={th}>Unit starts</th><th scope="col" className={th}>PreReq run</th>
          <th scope="col" className={th}>Hours</th><th scope="col" className={th}>Class days</th><th scope="col" className={th}>Free days before unit</th>
          <th scope="col" className={th}>Students</th><th scope="col" className={th}>Check</th><th scope="col" className={th}>Dates</th>
        </tr></thead>
        <tbody>{view.rows.map((r) => {
          const run = r.run && (showPlanned || r.students > 0) ? r.run : null;
          const blocked = !view.canMove ? "Only an Admin or RTO Manager can change dates." : r.started ? "This unit has started; a started unit never moves." : "";
          return <tr key={r.start} className="hover:bg-background-100/60">
            <th scope="row" className={`${td} font-semibold`}><button type="button" onClick={() => onOpen(r.start)} className="text-left text-primary-700 hover:underline">
              {r.units.map((u) => u.code).join(", ")}</button>
              <div className="text-xs font-normal text-foreground-500">{r.units.map((u) => u.name).join("; ")}</div></th>
            <td className={td}>{fmt(r.start, true)}</td>
            <td className={td}>{run ? fmtRange(run.start, run.end) : view.hasPrereq ? <span className="text-foreground-500">{r.run ? "Hidden (planned)" : "No run"}</span> : "—"}</td>
            <td className={td}>{run ? hrs(run.hours) : "—"}</td>
            <td className={td}>{run ? run.classDays : "—"}</td>
            <td className={td}>{run && r.freeDays != null ? `${r.freeDays}${r.freeNote ? ` (${r.freeNote})` : ""}` : "—"}</td>
            <td className={td}>{r.students > 0 ? `${r.students} placed` : <span className="text-foreground-500">Planned</span>}</td>
            <td className={td}><Checks row={r} /></td>
            <td className={td}><button type="button" className={btn} disabled={!!blocked} title={blocked || undefined} onClick={() => onMove(r.start)}>
              <i className="ri-edit-line" aria-hidden="true" />Change dates</button>
              {blocked && view.canMove ? <div className="mt-1 text-[11px] text-foreground-500">Started</div> : null}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

// ------------------------------------------------------------------ the PreReq run drawer
function RunDrawer({ courseId, side, row, canMove, onClose, onMove, onSchedule }: { courseId: string; side: "coe" | "voe"; row: Row; canMove: boolean; onClose: () => void; onMove: () => void; onSchedule: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const version = useDataVersion();
  useEffect(() => {
    let live = true;
    void supabase.rpc("prereq_run_detail", { p_course: courseId, p_side: side, p_start: row.start }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) setError(e.message); else setD(data as Detail);
    });
    return () => { live = false; };
  }, [courseId, side, row.start, version]);
  const codes = row.units.map((u) => u.code).join(", ");
  const weeks = useMemo(() => {
    const m = new Map<number, Detail["classes"]>();
    for (const c of d?.classes ?? []) { const k = mondayOf(toN(c.date)); m.set(k, [...(m.get(k) ?? []), c]); }
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [d]);
  const times = useMemo(() => {
    const by = new Map<string, number[]>();
    for (const w of d?.week ?? []) { const k = `${time(w.start)}–${time(w.end)}`; by.set(k, [...(by.get(k) ?? []), w.weekday]); }
    return [...by.entries()].map(([t, days]) => `${days.sort().map((x) => WD[x % 7]).join(", ")} ${t}`).join(" · ");
  }, [d]);
  const blocked = !canMove ? "Only an Admin or RTO Manager can change dates." : row.started ? "This unit has started; a started unit never moves." : "";
  const free = d?.end ? toN(row.start) - toN(d.end) - 1 : null;
  return <Drawer title={`PreReq run before ${codes}`} onClose={onClose} width="narrow" testId="prereq-run-drawer"
    actions={<div className="flex w-full gap-2">
      <button type="button" className={`${btnPrimary} flex-1`} onClick={onSchedule}>Open in Unit schedule</button>
      <button type="button" className={`${btn} min-h-11 flex-1 justify-center text-sm`} disabled={!!blocked} title={blocked || undefined} onClick={onMove}>Change dates</button>
    </div>}>
    <div className="space-y-5 text-sm">
      <p className="text-foreground-600"><span className="font-semibold text-blue-800">PreReq run · {side === "coe" ? "CoE" : "VoE"} · Cycle {row.cycle}</span><br />{codes} starts {fmt(row.start, true)}</p>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p> : null}
      {!d ? (error ? null : <LoadingState variant="table" rows={4} columns={2} label="Loading the run" />) : !d.start ? <p className="rounded-lg bg-red-50 p-3 text-red-700">There is no room for the PreReq before this unit starts.</p> : <>
        <div className="grid grid-cols-2 gap-2.5">
          <Fact label="Run" value={fmtRange(d.start, d.end)} />
          <Fact label="Hours" value={`${hrs(d.classes.reduce((a, c) => a + Number(c.hours), 0))} · ${new Set(d.classes.map((c) => c.date)).size} class days`} />
          <Fact label="Times" value={times || "—"} />
          <Fact label="Room · Trainer" value={`${d.room ?? "Not set"} · ${d.trainer ?? "Not set"}`} />
        </div>
        {free != null && free >= 0 ? <p className="flex items-center gap-2 rounded-lg bg-green-50 px-3 py-2.5 font-semibold text-green-800"><i className="ri-check-line text-lg" aria-hidden="true" />
          Ends {fmt(d.end)}, {free} day{free === 1 ? "" : "s"} before {codes} starts</p>
          : <p className="rounded-lg bg-red-50 px-3 py-2.5 font-semibold text-red-700">Does not end before the unit starts.</p>}
        {d.made && d.made.hours > d.classes.reduce((a, c) => a + Number(c.hours), 0) ? <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-amber-900">
          The run made in the PreReq batch has {hrs(d.made.hours)} ({fmtRange(d.made.start, d.made.end)}){d.made.used ? "; it has students, so it is kept as it is." : "; it is laid again with the next change."}</p> : null}
        <div className="space-y-2">
          <h3 className="font-semibold text-foreground-900">PreReq units in this run</h3>
          {d.units.map((u) => <div key={u.unitId} className="flex justify-between gap-3 rounded-lg border border-background-200 px-3 py-2.5">
            <span className="font-semibold">{u.code}</span><span className="text-foreground-600">{hrs(u.hours)} · {fmt(u.start)} – {fmt(u.end)}</span></div>)}
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold text-foreground-900">Class days</h3>
          {weeks.map(([mon, list]) => <div key={mon} className="space-y-1.5">
            <div className="text-xs font-semibold text-foreground-500">Week of {fmt(toS(mon))}</div>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
              {[...new Set(list.map((c) => c.date))].map((day) => { const cs = list.filter((c) => c.date === day);
                return <div key={day} className="rounded-lg bg-blue-700 p-2 text-center text-xs text-white">{fmt(day)}<br />{hrs(cs.reduce((a, c) => a + Number(c.hours), 0))}
                  <div className="truncate text-[10px] text-blue-100">{[...new Set(cs.map((c) => c.code))].join(", ")}</div></div>; })}
            </div>
          </div>)}
          {d.skipped.filter((s) => s.why).length ? <p className="rounded-lg bg-background-100 px-3 py-2 text-xs leading-relaxed text-foreground-700">
            No classes: {d.skipped.filter((s) => s.why && s.why !== "after the hours are done").map((s) => `${fmt(s.date)} ${s.why}`).join("; ") || "none skipped"}.
            {d.skipped.some((s) => s.why === "after the hours are done") ? " The run stops as soon as its hours are done." : ""} {codes} starts {fmt(row.start)}.</p> : null}
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold text-foreground-900">Students ({d.students.length})</h3>
          {d.students.length ? d.students.map((s) => <div key={s.enrolmentId} className="rounded-lg border border-background-200 px-3 py-2.5 font-semibold">{s.name}</div>)
            : <p className="text-foreground-600">No student is placed in this run yet: it is planned.</p>}
        </div>
      </>}
    </div>
  </Drawer>;
}

function Fact({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-background-100 px-3 py-2.5"><div className="text-[11px] text-foreground-500">{label}</div><div className="font-semibold text-foreground-900">{value}</div></div>;
}

// ------------------------------------------------------------------ Change dates (Admin / RTO Manager)
const SW = 34; // px per week on the mini timeline
function MoveDrawer({ courseId, side, row, view, onClose }: { courseId: string; side: "coe" | "voe"; row: Row; view: View; onClose: () => void }) {
  const orig = toN(row.start);
  const [us, setUs] = useState(orig);
  // MASTER-UNIT-END (owner 2026-12-13: "Allow unit start or end date to be changed"): a chosen end (null = laid by its hours); it moves
  // with the start, and the server refuses an end before the unit's hours are covered.
  // rule-policy: technical master-unit-end 2026-12-13 owner (MASTER-UNIT-END): a unit's end can be moved later, never below its hours; no configurable value.
  const [endAt, setEndAt] = useState<number | null>(null);
  const [mode, setMode] = useState<"this" | "later">("this");
  const [notify, setNotify] = useState(true);
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [monthAt, setMonthAt] = useState(() => { const d = dt(orig); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) / DAY; });
  const drag = useRef<{ x: number; us: number } | null>(null);
  const codes = row.units.map((u) => u.code).join(", ");
  const today = toN(view.today);
  const breakOf = useCallback((n: number) => view.breaks.find((b) => n >= toN(b.start) && n <= toN(b.end)), [view.breaks]);
  const holOf = useCallback((n: number) => view.holidays.find((h) => toN(h.date) === n), [view.holidays]);
  const pickable = useCallback((n: number) => isoDow(n) === 0 && n > today && !breakOf(n) && holOf(n)?.status !== "confirmed", [today, breakOf, holOf]);
  // rule-policy: technical units-prereq-tab 2026-12-12 owner (UNITS-PREREQ-TAB): the panel moves within a year either way; the server checks every move; no configurable value.
  const clamp = (n: number) => Math.min(orig + 52 * 7, Math.max(orig - 52 * 7, n));
  const move = (n: number) => { const next = clamp(mondayOf(n)); setEndAt((e) => (e == null ? e : e + (next - us))); setUs(next); setDone(""); };

  // the server's check (and the PreReq laid by the rule), shown live
  useEffect(() => {
    let live = true;
    setChecking(true);
    const t = window.setTimeout(() => {
      void supabase.rpc("master_unit_move_check", { p_course: courseId, p_side: side, p_start: row.start, p_new: toS(us), p_mode: mode, p_new_end: endAt == null ? null : toS(endAt) }).then(({ data, error: e }) => {
        if (!live) return;
        setChecking(false);
        if (e) { setError(e.message); setCheck(null); } else { setError(""); setCheck(data as Check); }
      });
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [courseId, side, row.start, us, mode, endAt]);
  useEffect(() => { const d = dt(us); const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / DAY; setMonthAt((a) => (m < a || m >= a + 85 ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) / DAY : a)); }, [us]);

  const shiftW = Math.round((us - orig) / 7);
  const mine = check?.units.filter((u) => u.oldStart === row.start) ?? [];
  const newEnd = mine.length ? toS(Math.max(...mine.map((u) => toN(u.newEnd)))) : toS(toN(row.end) + (us - orig));
  const preS = check?.prereqStart ? toN(check.prereqStart) : null;
  const preE = check?.prereqEnd ? toN(check.prereqEnd) : null;
  const unchanged = us === orig && (endAt == null || endAt === toN(row.end));
  const canSave = !!check?.ok && !unchanged && !checking && !saving;

  const save = async () => {
    setSaving(true); setError("");
    const { data, error: e } = await supabase.rpc("master_unit_move", { p_course: courseId, p_side: side, p_start: row.start, p_new: toS(us), p_mode: mode, p_notify: notify && (check?.students ?? 0) > 0, p_new_end: endAt == null ? null : toS(endAt) });
    setSaving(false);
    if (e) { setError(e.message); return; }
    const r = data as { moved: number; emails: number };
    setDone(`Saved: ${r.moved} unit${r.moved === 1 ? "" : "s"} moved${r.emails ? `, ${r.emails} email${r.emails === 1 ? "" : "s"} queued` : ""}.`);
    onClose();
  };

  // mini timeline: 8 weeks before the unit to 12 after
  const T0 = mondayOf(orig) - 8 * 7, NW = 22;
  const sx = (n: number) => Math.round(((n - T0) * SW) / 7);
  const clip = (a: number, b: number) => { const l = Math.max(a, T0), r = Math.min(b, T0 + NW * 7 - 1); return r < l ? null : { left: sx(l), width: sx(r + 1) - sx(l) }; };
  const others = view.rows.filter((r) => r.start !== row.start).map((r) => ({ r, c: clip(toN(r.start), toN(r.end)) })).filter((x) => x.c);
  const onDown = (e: PointerEvent<HTMLButtonElement>) => { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* capture is optional */ } drag.current = { x: e.clientX, us }; };
  const onMoveP = (e: PointerEvent<HTMLButtonElement>) => { const g = drag.current; if (!g) return; const n = clamp(g.us + Math.round((e.clientX - g.x) / SW) * 7); if (n !== us) { setUs(n); setDone(""); } };
  const onUp = () => { drag.current = null; };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => { if (e.key === "ArrowLeft") { e.preventDefault(); move(us - 7); } if (e.key === "ArrowRight") { e.preventDefault(); move(us + 7); } };

  const months = [0, 1, 2].map((i) => { const d = dt(monthAt); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1) / DAY; });

  return <Drawer title={`Change dates: ${codes}`} onClose={onClose} width="wide" testId="master-move-drawer"
    actions={<div className="flex w-full flex-wrap items-center justify-end gap-2">
      <button type="button" className={`${btn} min-h-11 text-sm`} onClick={onClose}>Cancel</button>
      <button type="button" className={btnPrimary} disabled={!canSave} onClick={() => void save()}>{saving ? "Saving…" : unchanged ? "Pick a new start or end" : checking ? "Checking…" : `Save new dates`}</button>
    </div>}>
    <div className="space-y-5 text-sm">
      <p className="text-foreground-600"><span className="font-semibold text-foreground-900">{side === "coe" ? "CoE" : "VoE"} · Cycle {row.cycle}.</span> Pick the Monday {codes} starts. The PreReq is never edited by hand: it is laid again from the new start (only its hours, ending before the unit starts).</p>
      <section aria-label={`Move ${codes}`} className="space-y-3 rounded-xl border border-background-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold text-foreground-900">Drag the unit, or type how many weeks to move it</h3>
          <div className="flex items-center gap-1.5">
            <label htmlFor="move-weeks" className="text-sm font-semibold">Move by</label>
            <button type="button" aria-label="One week earlier" className={`${btn} h-11 w-11 justify-center text-base`} onClick={() => move(us - 7)}>−</button>
            <input id="move-weeks" type="number" value={shiftW} onChange={(e) => { const v = parseInt(e.target.value, 10); if (!Number.isNaN(v)) move(orig + v * 7); }}
              className="h-11 w-16 rounded-lg border border-background-300 bg-background-50 text-center" />
            <button type="button" aria-label="One week later" className={`${btn} h-11 w-11 justify-center text-base`} onClick={() => move(us + 7)}>+</button>
            <span className="text-foreground-600">weeks</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <div className="relative h-36 select-none" style={{ width: NW * SW }}>
            {Array.from({ length: NW }, (_, i) => { const n = T0 + i * 7; const d = dt(n);
              return <span key={i} className="absolute top-0 pl-1 text-[11px] text-foreground-500" style={{ left: i * SW }}>{d.getUTCDate() <= 7 ? <b className="text-foreground-700">{MON[d.getUTCMonth()]}</b> : null}<br />{d.getUTCDate()}</span>; })}
            <div className="absolute inset-x-0 bottom-0 top-9" style={{ background: `repeating-linear-gradient(to right, rgb(0 0 0 / .06) 0 1px, transparent 1px ${SW}px)` }}>
              {view.breaks.map((b) => { const c = clip(toN(b.start), toN(b.end)); return c ? <div key={b.start} title={b.label} className="absolute inset-y-0" style={{ ...c, background: b.predicted ? hatchAmber : hatch }} /> : null; })}
              {view.holidays.map((h) => { const c = clip(toN(h.date), toN(h.date)); return c ? <div key={h.date} title={h.name} className={`absolute inset-y-0 w-0.5 ${h.status === "confirmed" ? "bg-red-600/60" : "bg-amber-500/70"}`} style={{ left: c.left }} /> : null; })}
              {preS != null && preE != null ? (() => { const c = clip(preS, preE); return c ? <div title={`PreReq ${fmtRange(toS(preS), toS(preE))}`} className="absolute top-1 flex h-7 items-center overflow-hidden whitespace-nowrap rounded-md bg-blue-700 px-1.5 text-[11px] font-semibold text-white" style={c}>PreReq · follows</div> : null; })() : null}
              {others.map(({ r, c }) => <div key={r.start} className="absolute top-10 flex h-7 items-center overflow-hidden whitespace-nowrap rounded-md bg-background-200 px-1.5 text-[11px] text-foreground-700" style={c ?? undefined}>{r.units.map((u) => u.code).join(", ")}</div>)}
              <button type="button" aria-label={`${codes} starts ${fmt(toS(us), true)}. Drag, or use the arrow keys to move it a week.`}
                onPointerDown={onDown} onPointerMove={onMoveP} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
                className="absolute top-[4.75rem] flex h-9 cursor-grab touch-none items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-md bg-primary-600 px-2 text-xs font-semibold text-white shadow focus:outline-none focus:ring-2 focus:ring-primary-300 active:cursor-grabbing"
                style={{ left: sx(us), width: Math.max(40, sx(toN(newEnd) + 1) - sx(us)) }}>
                <i className="ri-draggable" aria-hidden="true" />{codes} · {fmt(toS(us))}</button>
            </div>
          </div>
        </div>
        <p className="text-xs text-foreground-600">Drag snaps to Mondays. You can also select the bar and use the arrow keys, or pick a Monday on the calendar below.</p>
      </section>
      <section aria-label="Pick a Monday" className="space-y-2">
        <div className="flex items-center justify-between">
          <button type="button" className={btn} onClick={() => setMonthAt((a) => { const d = dt(a); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) / DAY; })}><i className="ri-arrow-left-s-line" aria-hidden="true" />Earlier</button>
          <div className="flex flex-wrap gap-3 text-xs text-foreground-600">
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm border-[1.5px] border-foreground-700 bg-background-50" />Monday you can pick</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-primary-600" />New start</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-orange-200" />{codes}</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-blue-700" />PreReq</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm" style={{ background: hatch }} />Term break</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-red-100 ring-1 ring-red-300" />Public holiday</span>
          </div>
          <button type="button" className={btn} onClick={() => setMonthAt((a) => { const d = dt(a); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / DAY; })}>Later<i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {months.map((m) => { const d = dt(m); const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
            return <div key={m} className="rounded-xl border border-background-200 p-2.5">
              <div className="mb-1.5 text-center text-sm font-semibold">{MON[d.getUTCMonth()]} {d.getUTCFullYear()}</div>
              <div className="grid grid-cols-7 gap-0.5 text-center text-[11px] text-foreground-500">{["M", "T", "W", "T", "F", "S", "S"].map((x, i) => <span key={i}>{x}</span>)}</div>
              <div className="grid grid-cols-7 gap-0.5">
                {Array.from({ length: isoDow(m) }, (_, i) => <span key={`b${i}`} />)}
                {Array.from({ length: days }, (_, i) => { const n = m + i; const b = breakOf(n); const h = holOf(n);
                  const inUnit = n >= us && n <= toN(newEnd); const inPre = preS != null && preE != null && n >= preS && n <= preE;
                  const label = `${fmt(toS(n), true)}${b ? ` · ${b.label}` : ""}${h ? ` · ${h.name}` : ""}`;
                  const cls = n === us ? "bg-primary-600 font-semibold text-white" : inPre && !b && !h ? "bg-blue-700 text-white" : inUnit && !b && !h ? "bg-orange-200 text-orange-950"
                    : h ? (h.status === "confirmed" ? "bg-red-50 text-red-800 ring-1 ring-red-200" : "bg-amber-50 text-amber-900 ring-1 ring-amber-200") : isoDow(n) >= 5 ? "text-foreground-400" : "bg-background-100 text-foreground-700";
                  if (pickable(n)) return <button key={n} type="button" aria-label={`Start ${codes} on ${label}`} aria-pressed={n === us} onClick={() => move(n)}
                    className={`h-8 rounded text-xs ${n === us ? cls : "border-[1.5px] border-foreground-700 bg-background-50 font-semibold text-foreground-900 hover:border-primary-600"}`}>{dt(n).getUTCDate()}</button>;
                  return <span key={n} title={label} className={`flex h-8 items-center justify-center rounded text-xs ${cls}`} style={b ? { background: b.predicted ? hatchAmber : hatch } : undefined}>{dt(n).getUTCDate()}</span>; })}
              </div>
            </div>; })}
        </div>
      </section>
      <section aria-label={`${codes} end`} className="flex flex-wrap items-end gap-3 rounded-xl border border-background-200 p-4">
        <label className="text-sm font-semibold text-foreground-900">End date
          <DatePicker type="date" value={endAt == null ? newEnd : toS(endAt)} min={toS(us)} data-testid="master-move-end"
            onChange={(e) => { if (e.target.value) { setEndAt(toN(e.target.value)); setDone(""); } }}
            className="mt-1 block h-11 rounded-lg border border-background-300 bg-background-50 px-2 font-normal" /></label>
        {endAt != null ? <button type="button" className={`${btn} min-h-11`} onClick={() => setEndAt(null)}>Back to the end its hours need</button> : null}
        <p className="basis-full text-xs text-foreground-600">Later than its hours need = more time for {codes}. It cannot end earlier than its hours need. With &ldquo;Move this unit and every later unit&rdquo; the later units and their PreReq runs move too.</p>
      </section>
      <div className="grid gap-3 sm:grid-cols-2">
        <Fact label={`${codes}, new dates`} value={fmtRange(toS(us), newEnd)} />
        <Fact label="PreReq, set automatically" value={check?.prereqStart ? fmtRange(check.prereqStart, check.prereqEnd) : checking ? "Checking…" : "No room"} />
      </div>
      <p className="-mt-3 text-xs text-foreground-500">Was {fmtRange(row.start, row.end)}{row.run ? `; PreReq ${fmtRange(row.run.start, row.run.end)}` : ""}.</p>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p> : null}
      {!unchanged && check && !check.ok ? <div role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
        <p className="font-semibold">Save is blocked:</p><ul className="list-disc space-y-0.5 pl-5">{check.problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : null}
      {!unchanged && check?.ok ? <p className="flex items-center gap-2 rounded-lg bg-green-50 px-3 py-2.5 font-semibold text-green-800"><i className="ri-check-line text-lg" aria-hidden="true" />
        The new dates pass every check{check.prereqEnd ? `; the PreReq ends ${fmt(check.prereqEnd)}, before ${codes} starts` : ""}.</p> : null}
      <fieldset className="space-y-2 rounded-xl border border-background-200 p-4">
        <legend className="px-1 font-semibold">Later units</legend>
        <label className="flex items-start gap-2.5"><input type="radio" name="move-mode" checked={mode === "this"} onChange={() => setMode("this")} className="mt-1 h-4 w-4 accent-primary-500" />
          <span><b>Move only this unit</b><br /><span className="text-foreground-600">The later units keep their dates.</span></span></label>
        <label className="flex items-start gap-2.5"><input type="radio" name="move-mode" checked={mode === "later"} onChange={() => setMode("later")} className="mt-1 h-4 w-4 accent-primary-500" />
          <span><b>Move this unit and every later unit (later cycles too)</b><br /><span className="text-foreground-600">Their PreReq runs are laid again too; term-break weeks are skipped as the master calendar does.</span></span></label>
      </fieldset>
      <section className="space-y-2">
        <h3 className="font-semibold text-foreground-900">What changes</h3>
        {unchanged ? <p className="text-foreground-600">Nothing yet: pick a new start.</p> : !check ? <p className="text-foreground-600">{checking ? "Checking…" : "—"}</p>
          : check.changes.length ? <ul className="divide-y divide-background-100 rounded-lg border border-background-200">{check.changes.map((c) => <li key={c.what + c.from} className="flex flex-wrap justify-between gap-2 px-3 py-2">
            <span className="font-semibold">{c.what}</span><span className="text-foreground-700">{c.from} <span aria-hidden="true">→</span><span className="sr-only">to</span> {c.to}</span></li>)}</ul>
          : <p className="text-foreground-600">No date changes.</p>}
        <label className={`flex items-center gap-2 ${(check?.students ?? 0) > 0 ? "" : "opacity-60"}`}>
          <input type="checkbox" checked={notify && (check?.students ?? 0) > 0} disabled={(check?.students ?? 0) === 0} onChange={(e) => setNotify(e.target.checked)} className="h-4 w-4 accent-primary-500" />
          {(check?.students ?? 0) > 0 ? `Email the ${check?.students} affected student${check?.students === 1 ? "" : "s"} their new dates` : "No student is placed in these units yet, so there is nobody to email."}
        </label>
        {done ? <p role="status" className="text-green-800">{done}</p> : null}
      </section>
    </div>
  </Drawer>;
}

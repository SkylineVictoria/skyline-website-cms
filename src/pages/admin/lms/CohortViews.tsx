// COHORTS-VIEWS (owner 2026-12-11: "maintain current view also and add other views too"): Cohorts keeps its Columns view (Courses | CoE / VoE |
// Batches | batch) as the default and gains three more views of the same data: Board (batch cards), Timeline (each batch's units on a time
// line) and Table (every course with its batches). A batch opens in the batch drawer over the screen (/admin/lms/batch/<id>), never a new page.
// rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): extra read-only layouts of cohorts_overview; layout only, no configurable value.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";
import { LAYOUTS, type CohortsLayout } from "@/pages/admin/lib/cohortsLayout";

export function LayoutSwitch({ value, onChange }: { value: CohortsLayout; onChange: (v: CohortsLayout) => void }) {
  return <div role="group" aria-label="View" className="inline-flex rounded-lg border border-background-300 bg-background-100 p-0.5" data-testid="cohorts-layout">
    {LAYOUTS.map((l) => <button key={l.id} type="button" aria-pressed={value === l.id} onClick={() => onChange(l.id)} data-testid={`cohorts-layout-${l.id}`}
      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold ${value === l.id ? "bg-white text-primary-800 shadow-sm" : "text-foreground-600 hover:text-foreground-900"}`}>
      <i className={l.icon} aria-hidden="true" /><span className="hidden sm:inline">{l.label}</span></button>)}
  </div>;
}

export type ViewSide = "coe" | "voe";
export interface ViewBatch {
  id: string; name: string; code: string; type: "regular" | "prerequisite" | "catch_up"; calendar: ViewSide | null; courseId: string | null;
  start: string | null; end: string | null; members: number; unitCode?: string | null; currentUnit: { index: number; code: string } | null;
  slot: { days: number[]; start: string; end: string } | null;
}
export interface ViewCourse { id: string; code: string; name: string }
export interface ViewsProps {
  layout: Exclude<CohortsLayout, "columns">;
  courses: ViewCourse[];
  batches: ViewBatch[];
  /** Batch ids of each course side (its intake), in the Columns view's order. */
  sideOf: (b: ViewBatch) => ViewSide | null;
  pickCourse: string; onPickCourse: (id: string) => void;
  seats: Record<string, { allowed: number | null; filled: number } | undefined>;
  staff: Record<string, { room: string | null; trainer: string | null } | undefined>;
  roomNames: Record<string, string>; trainerNames: Record<string, string>;
  inactive: Record<string, boolean>;
  problems: Record<string, { noTrainer: number; noRoom: number; offTrainer: number; offRoom: number } | undefined>;
  needsStaff: (b: ViewBatch) => boolean; ended: (b: ViewBatch) => boolean; studentsOf: (b: ViewBatch) => number;
  toAssign: (courseId: string) => number; waitingOf: (courseId: string) => { studentId: string; name: string; calendar: ViewSide; missing: string[] }[];
  catchUpNeeded: (courseId: string) => number;
  enrolTag: (courseId: string) => string;
  canManage: boolean;
  onAssign: (courseId: string) => void;
  /** Opens the batch in the Columns view (its detail, Session weekly timetable). */
  onShowInColumns: (b: ViewBatch) => void;
}

// rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const fmt = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" }) : "—");
const fmtY = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const kindOf = (b: ViewBatch) => (b.type === "regular" ? "Regular" : b.type === "prerequisite" ? "PreReq" : "Catch-up");
// rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value.
const slotText = (b: ViewBatch) => (b.slot && b.slot.days.length ? `${b.slot.days.map((d) => DAYS[d - 1]).join(", ")} · ${b.slot.start.slice(0, 5)}–${b.slot.end.slice(0, 5)}` : "");
const sideTag = (s: ViewSide | null) => s ? <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold text-white ${s === "coe" ? "bg-primary-600" : "bg-sky-700"}`}>{s === "coe" ? "CoE" : "VoE"}</span> : null;

/** One word for the batch, as the Columns view's status chip reads it. */
function statusOf(p: ViewsProps, b: ViewBatch) {
  // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): the same status words as the Columns view; display only, no configurable value.
  if (p.ended(b)) return { label: "Finished", tone: "bg-sky-100 text-sky-800" };
  if (p.needsStaff(b)) return { label: "Not active", tone: "bg-red-50 text-red-800 ring-1 ring-red-200" };
  if (p.inactive[b.id]) return { label: "Deactivated", tone: "bg-background-200 text-foreground-700" };
  if (p.problems[b.id]) return { label: "Needs fixing", tone: "bg-red-600 text-white" };
  const s = p.seats[b.id];
  // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): Full when filled reaches allowed, as the Columns view shows it; no configurable value.
  if (b.type !== "catch_up" && s?.allowed && s.filled >= s.allowed) return { label: "Full", tone: "bg-red-100 text-red-800" };
  return p.studentsOf(b) > 0 ? { label: "Active", tone: "bg-green-100 text-green-800" } : { label: "No students yet", tone: "bg-background-100 text-foreground-600 ring-1 ring-background-300" };
}
function problemText(x: { noTrainer: number; noRoom: number; offTrainer: number; offRoom: number }) {
  const out: string[] = [];
  if (x.noTrainer) out.push(`${x.noTrainer} class${x.noTrainer === 1 ? "" : "es"} without a trainer`);
  if (x.noRoom) out.push(`${x.noRoom} class${x.noRoom === 1 ? "" : "es"} without a room`);
  if (x.offTrainer) out.push("trainer no longer on the course");
  if (x.offRoom) out.push("room no longer on the course");
  return out.join(" · ");
}
function staffText(p: ViewsProps, b: ViewBatch) {
  const s = p.staff[b.id];
  return { trainer: s?.trainer ? p.trainerNames[s.trainer] ?? "A trainer" : null, room: s?.room ? p.roomNames[s.room] ?? "A room" : null };
}
const openBtn = "inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-foreground-800 hover:bg-background-100";

/** Course picker, CoE / VoE and Active / All, shared by Board and Timeline. */
function Filters({ p, side, setSide, all, setAll, query, setQuery }: { p: ViewsProps; side: ViewSide | "both"; setSide: (s: ViewSide | "both") => void; all: boolean; setAll: (v: boolean) => void; query: string; setQuery: (v: string) => void }) {
  const seg = (on: boolean) => `rounded-md px-3 py-1.5 text-sm font-semibold ${on ? "bg-white text-foreground-950 shadow-sm" : "text-foreground-600 hover:text-foreground-900"}`;
  return <div className="flex flex-wrap items-center gap-2 rounded-xl border border-background-200 bg-background-50 p-2.5 shadow-sm">
    <label className="sr-only" htmlFor="cohorts-view-course">Course</label>
    <select id="cohorts-view-course" value={p.pickCourse} onChange={(e) => p.onPickCourse(e.target.value)} className="min-w-[16rem] rounded-lg border border-background-300 bg-white px-3 py-2 text-sm font-semibold" data-testid="cohorts-view-course">
      {p.courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
    </select>
    <div role="group" aria-label="Calendar" className="inline-flex rounded-lg bg-background-200 p-0.5">
      {(["both", "coe", "voe"] as const).map((s) => <button key={s} type="button" aria-pressed={side === s} onClick={() => setSide(s)} className={seg(side === s)}>{s === "both" ? "CoE + VoE" : s.toUpperCase().replace("O", "o")}</button>)}
    </div>
    <div role="group" aria-label="Show" className="inline-flex rounded-lg bg-background-200 p-0.5">
      <button type="button" aria-pressed={!all} onClick={() => setAll(false)} className={seg(!all)}>Active</button>
      <button type="button" aria-pressed={all} onClick={() => setAll(true)} className={seg(all)} title="Deactivated and finished batches too">All</button>
    </div>
    <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search batches…" aria-label="Search batches" className="min-w-0 flex-1 rounded-lg border border-background-300 bg-white px-3 py-2 text-sm sm:max-w-xs" />
    {/* // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value. */}
    <span className="ml-auto text-xs font-semibold text-foreground-600">{p.enrolTag(p.pickCourse)}</span>
  </div>;
}

/** Things to do for the course: students to assign, batches to fix, catch-ups to place. */
function ActionChips({ p, list }: { p: ViewsProps; list: ViewBatch[] }) {
  const n = p.toAssign(p.pickCourse), fix = list.filter((b) => p.problems[b.id]).length, cu = p.catchUpNeeded(p.pickCourse);
  if (!n && !fix && !cu) return null;
  const chip = "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold";
  return <div className="flex flex-wrap gap-2" data-testid="cohorts-view-actions">
    {n ? <button type="button" disabled={!p.canManage} onClick={() => p.onAssign(p.pickCourse)} className={`${chip} border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 disabled:opacity-50`}>
      <span className="rounded-full bg-amber-500 px-2 text-white">{n}</span>student{n === 1 ? "" : "s"} to assign</button> : null}
    {fix ? <span className={`${chip} border-red-200 bg-red-50 text-red-800`}><span className="rounded-full bg-red-600 px-2 text-white">{fix}</span>batch{fix === 1 ? " needs" : "es need"} fixing</span> : null}
    {cu ? <span className={`${chip} border-background-300 bg-white text-foreground-800`}><span className="rounded-full bg-foreground-800 px-2 text-white">{cu}</span>need{cu === 1 ? "s" : ""} catch-up</span> : null}
  </div>;
}

function useFiltered(p: ViewsProps) {
  const [side, setSide] = useState<ViewSide | "both">("both");
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const order = { regular: 0, prerequisite: 1, catch_up: 2 } as const;
    return p.batches.filter((b) => b.courseId === p.pickCourse && (side === "both" || p.sideOf(b) === side)
      && (all || !(p.inactive[b.id] || p.ended(b)))
      && (!q || `${kindOf(b)} ${b.name} ${b.unitCode ?? ""}`.toLowerCase().includes(q)))
      .sort((a, b) => (p.sideOf(a) ?? "").localeCompare(p.sideOf(b) ?? "") || order[a.type] - order[b.type] || (a.start ?? "").localeCompare(b.start ?? ""));
  }, [p, side, all, query]);
  return { side, setSide, all, setAll, query, setQuery, list };
}

function BoardView({ p }: { p: ViewsProps }) {
  const f = useFiltered(p);
  return <div className="space-y-3" data-testid="cohorts-board">
    <Filters p={p} {...f} />
    <ActionChips p={p} list={f.list} />
    {!f.list.length ? <p className="rounded-xl border border-dashed border-background-300 p-6 text-sm text-foreground-500">No batches match. Try All, or another calendar.</p> : null}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {f.list.map((b) => {
        const st = statusOf(p, b), s = p.seats[b.id], who = staffText(p, b), pr = p.problems[b.id];
        const filled = s?.filled ?? b.members, allowed = s?.allowed ?? null;
        // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value.
        const pct = allowed ? Math.min(100, Math.round((filled / allowed) * 100)) : 0;
        return <article key={b.id} className={`flex flex-col gap-3 rounded-xl border bg-background-50 p-4 shadow-sm ${pr ? "border-red-300" : p.needsStaff(b) ? "border-dashed border-background-400" : "border-background-200"} ${p.inactive[b.id] ? "opacity-70" : ""}`} data-testid="cohorts-board-card">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">{sideTag(p.sideOf(b))}<span className="text-[11px] font-bold uppercase tracking-wide text-foreground-600">{kindOf(b)}{b.type !== "regular" && b.unitCode ? ` · ${b.unitCode}` : ""}</span></span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.tone}`}>{st.label}</span>
          </div>
          <div><p className="text-base font-bold text-foreground-950">{b.name || kindOf(b)}</p>
            <p className="text-xs text-foreground-600">{slotText(b) || `${fmt(b.start)} – ${fmt(b.end)}`}</p></div>
          {b.type !== "catch_up" ? <div>
            {/* // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value. */}
            <div className="flex justify-between text-xs text-foreground-700"><span>Seats</span><b>{filled}{allowed ? ` / ${allowed}` : ""}</b></div>
            <div className="mt-1 h-2 rounded-full bg-background-200"><div className={`h-2 rounded-full ${pct >= 100 ? "bg-red-600" : "bg-primary-500"}`} style={{ width: `${pct}%` }} /></div>
          </div> : <p className="text-xs text-foreground-700">{p.studentsOf(b)} student{p.studentsOf(b) === 1 ? "" : "s"}</p>}
          <p className="text-sm text-foreground-800">{b.currentUnit ? <>Now: <b>{b.currentUnit.code}</b></> : b.start && b.start.slice(0, 10) > new Date().toISOString().slice(0, 10) ? <>Starts {fmtY(b.start)}</> : <span className="text-foreground-500">No unit running now</span>}</p>
          {pr ? <p className="text-xs font-semibold text-red-700">{problemText(pr)}</p> : null}
          <p className="border-t border-background-200 pt-2 text-xs text-foreground-600">
            <i className="ri-user-star-line mr-0.5" aria-hidden="true" />{who.trainer ?? <span className="text-amber-800">No trainer</span>}
            <span className="mx-1 text-foreground-300">·</span><i className="ri-door-open-line mr-0.5" aria-hidden="true" />{who.room ?? <span className="text-amber-800">No room</span>}</p>
          <div className="flex flex-wrap gap-1.5">
            <Link to={`/admin/lms/batch/${b.id}`} className={openBtn} data-testid="cohorts-board-open"><i className="ri-layout-right-line" aria-hidden="true" />Open batch</Link>
            {/* // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value. */}
            <button type="button" className={openBtn} onClick={() => p.onShowInColumns(b)}><i className="ri-calendar-schedule-line" aria-hidden="true" />Timetable</button>
          </div>
        </article>;
      })}
    </div>
  </div>;
}

interface Run { unitBatchId: string; code: string; name: string; start: string; end: string; students: number; finished: boolean; started: boolean }
// rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): how many months the timeline shows; layout only, no configurable value.
const SPANS = [{ months: 3, label: "3 months" }, { months: 6, label: "6 months" }, { months: 12, label: "12 months" }];

function TimelineView({ p }: { p: ViewsProps }) {
  const f = useFiltered(p);
  const [months, setMonths] = useState(6);
  const [runs, setRuns] = useState<Record<string, Run[] | null>>({});
  const version = useDataVersion();
  const ids = f.list.map((b) => b.id).join(",");
  useEffect(() => {
    let live = true;
    const want = ids ? ids.split(",") : [];
    void Promise.all(want.map(async (id) => {
      const { data, error } = await supabase.rpc("batch_calendar_get", { p_batch: id });
      return [id, error ? null : ((data as { rows?: Run[] } | null)?.rows ?? []) as Run[]] as const;
    })).then((list) => { if (live) setRuns(Object.fromEntries(list)); });
    return () => { live = false; };
  }, [ids, version]);
  // the window: from the start of last month, so the running unit shows with what came just before it
  const from = useMemo(() => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)); }, []);
  const to = useMemo(() => new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1)), [from, months]);
  const span = to.getTime() - from.getTime();
  const pos = (s: string) => ((new Date(s.slice(0, 10) + "T00:00:00Z").getTime() - from.getTime()) / span) * 100;
  const monthCols = Array.from({ length: months }, (_, i) => new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1)));
  const today = pos(new Date().toISOString().slice(0, 10));
  const waiting = p.waitingOf(p.pickCourse);
  const sides = f.side === "both" ? (["coe", "voe"] as const) : [f.side];
  return <div className="space-y-3" data-testid="cohorts-timeline">
    <Filters p={p} {...f} />
    <div className="flex flex-wrap items-center gap-2">
      <ActionChips p={p} list={f.list} />
      <div role="group" aria-label="Time span" className="ml-auto inline-flex rounded-lg bg-background-200 p-0.5">
        {SPANS.map((s) => <button key={s.months} type="button" aria-pressed={months === s.months} onClick={() => setMonths(s.months)}
          className={`rounded-md px-3 py-1.5 text-sm font-semibold ${months === s.months ? "bg-white text-foreground-950 shadow-sm" : "text-foreground-600"}`}>{s.label}</button>)}
      </div>
    </div>
    <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
      {waiting.length ? <aside className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 lg:w-64 lg:shrink-0" aria-label="Waiting to assign" data-testid="cohorts-timeline-waiting">
        <p className="text-sm font-bold text-amber-950">Waiting to assign ({waiting.length})</p>
        <ul className="mt-2 space-y-1.5">{waiting.map((s) => <li key={s.studentId} className="rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-sm">
          <span className="flex items-center gap-1.5">{sideTag(s.calendar)}<b className="truncate">{s.name}</b></span>
          {s.missing.length ? <span className="mt-0.5 block text-xs text-red-700">Missing: {s.missing.join(", ")}</span> : null}</li>)}</ul>
        <button type="button" disabled={!p.canManage} onClick={() => p.onAssign(p.pickCourse)} className="mt-2 w-full rounded-lg bg-amber-500 px-3 py-2 text-sm font-bold text-white hover:bg-amber-600 disabled:opacity-50">Assign batch</button>
      </aside> : null}
      <div className="min-w-0 flex-1 overflow-x-auto rounded-xl border border-background-200 bg-background-50 shadow-sm">
        <div className="min-w-[760px]">
          {/* // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value. */}
          <div className="grid grid-cols-[200px_minmax(0,1fr)] border-b border-background-200 text-xs font-semibold text-foreground-600">
            <div className="px-3 py-2">Batch</div>
            <div className="relative flex">{monthCols.map((m) => <div key={m.toISOString()} className="flex-1 border-l border-background-200 px-1.5 py-2">{m.toLocaleDateString(undefined, { month: "short", year: "2-digit", timeZone: "UTC" })}</div>)}</div>
          </div>
          {sides.map((side) => {
            const mine = f.list.filter((b) => p.sideOf(b) === side);
            if (!mine.length) return null;
            return <div key={side}>
              <div className={`px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide ${side === "coe" ? "bg-primary-50 text-primary-800" : "bg-sky-50 text-sky-900"}`}>{side === "coe" ? "CoE" : "VoE"}</div>
              {mine.map((b) => {
                const st = statusOf(p, b), list = runs[b.id];
                const bars = (list ?? []).filter((r) => r.end >= from.toISOString().slice(0, 10) && r.start < to.toISOString().slice(0, 10));
                const waitingBatch = p.studentsOf(b) === 0;
                // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value.
                return <div key={b.id} className="grid grid-cols-[200px_minmax(0,1fr)] border-b border-background-100">
                  <div className="px-3 py-2">
                    <Link to={`/admin/lms/batch/${b.id}`} className="block truncate text-sm font-semibold text-foreground-950 hover:text-primary-700 hover:underline">{b.name || kindOf(b)}</Link>
                    <span className="flex items-center gap-1.5 text-[11px] text-foreground-600">{kindOf(b)}<span className={`rounded-full px-1.5 font-semibold ${st.tone}`}>{st.label}</span></span>
                  </div>
                  <div className="relative min-h-[3rem]">
                    {monthCols.map((m, i) => <div key={m.toISOString()} className="absolute inset-y-0 border-l border-background-100" style={{ left: `${(i / months) * 100}%` }} />)}
                    {today >= 0 && today <= 100 ? <div className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-primary-500" style={{ left: `${today}%` }} title="Today" /> : null}
                    {list === undefined ? <span className="absolute left-2 top-3 text-xs text-foreground-500">Reading units…</span>
                      : list === null ? <span className="absolute left-2 top-3 text-xs text-red-700">The units could not be read.</span>
                      : !bars.length ? <span className="absolute left-2 top-3 text-xs text-foreground-500">No unit in this period</span> : null}
                    {bars.map((r) => {
                      const l = Math.max(0, pos(r.start)), w = Math.max(1.2, Math.min(100, pos(r.end) + 100 / (span / 86400000)) - l);
                      const tone = r.finished ? "bg-background-200 text-foreground-600" : waitingBatch ? "border border-dashed border-background-500 bg-white text-foreground-700"
                        : side === "coe" ? "bg-primary-100 text-primary-950" : "bg-sky-100 text-sky-950";
                      return <button key={r.unitBatchId} type="button" onClick={() => p.onShowInColumns(b)} title={`${r.code} · ${r.name}\n${fmtY(r.start)} – ${fmtY(r.end)}${r.students ? `\n${r.students} student${r.students === 1 ? "" : "s"}` : ""}`}
                        className={`absolute top-2 h-8 overflow-hidden truncate rounded-md px-1.5 text-left text-[11px] font-semibold ${tone} ${r.started && !r.finished ? "ring-2 ring-primary-400" : ""}`}
                        style={{ left: `${l}%`, width: `${w}%` }}>{r.code}</button>;
                    })}
                  </div>
                </div>;
              })}
            </div>;
          })}
          {!f.list.length ? <p className="p-6 text-sm text-foreground-500">No batches match. Try All, or another calendar.</p> : null}
        </div>
        <p className="border-t border-background-200 px-3 py-2 text-[11px] text-foreground-600">Orange line: today. Outlined bar: running now. Dashed bar: the batch has no students yet, so nothing is booked. Grey: finished. Click a bar for the batch&rsquo;s timetable.</p>
      </div>
    </div>
  </div>;
}

function TableView({ p }: { p: ViewsProps }) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => ({ [p.pickCourse]: true }));
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const q = query.trim().toLowerCase();
  const shown = (b: ViewBatch) => all || !(p.inactive[b.id] || p.ended(b));
  const courseRows = p.courses.map((c) => ({ c, list: p.batches.filter((b) => b.courseId === c.id && shown(b)) }))
    .filter(({ c, list }) => !q || `${c.code} ${c.name}`.toLowerCase().includes(q) || list.some((b) => `${b.name} ${b.unitCode ?? ""}`.toLowerCase().includes(q)));
  const visibleBatches = p.batches.filter(shown);
  const totals = {
    assign: p.courses.reduce((n, c) => n + p.toAssign(c.id), 0),
    fix: visibleBatches.filter((b) => p.problems[b.id]).length,
    catchUp: p.courses.reduce((n, c) => n + p.catchUpNeeded(c.id), 0),
    // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): Full when filled reaches allowed, as the Columns view shows it; no configurable value.
    full: visibleBatches.filter((b) => b.type !== "catch_up" && p.seats[b.id]?.allowed && (p.seats[b.id]?.filled ?? 0) >= (p.seats[b.id]?.allowed ?? 0)).length,
  };
  const card = "rounded-xl border bg-background-50 p-3 shadow-sm";
  const th = "border-b border-background-200 bg-background-100 px-3 py-2 text-left text-xs font-semibold text-foreground-600";
  const td = "border-b border-background-100 px-3 py-2 align-top text-sm";
  return <div className="space-y-3" data-testid="cohorts-table">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className={`${card} border-amber-200`}><p className="text-xs font-semibold text-amber-900">To assign</p><p className="text-2xl font-bold text-foreground-950">{totals.assign} student{totals.assign === 1 ? "" : "s"}</p></div>
      <div className={`${card} border-red-200`}><p className="text-xs font-semibold text-red-800">Batches needing fixing</p><p className="text-2xl font-bold text-foreground-950">{totals.fix}</p></div>
      <div className={`${card} border-background-200`}><p className="text-xs font-semibold text-foreground-700">Need catch-up</p><p className="text-2xl font-bold text-foreground-950">{totals.catchUp}</p></div>
      <div className={`${card} border-background-200`}><p className="text-xs font-semibold text-foreground-700">Full batches</p><p className="text-2xl font-bold text-foreground-950">{totals.full} of {visibleBatches.filter((b) => b.type !== "catch_up").length}</p></div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search course or batch…" aria-label="Search course or batch" className="min-w-0 flex-1 rounded-lg border border-background-300 bg-white px-3 py-2 text-sm sm:max-w-sm" />
      <div role="group" aria-label="Show" className="inline-flex rounded-lg bg-background-200 p-0.5">
        {([[false, "Active"], [true, "All"]] as const).map(([v, label]) => <button key={label} type="button" aria-pressed={all === v} onClick={() => setAll(v)}
          className={`rounded-md px-3 py-1.5 text-sm font-semibold ${all === v ? "bg-white text-foreground-950 shadow-sm" : "text-foreground-600"}`}>{label}</button>)}
      </div>
      <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => setOpen(Object.fromEntries(p.courses.map((c) => [c.id, true])))}>Expand all</button>
      <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => setOpen({})}>Collapse all</button>
    </div>
    <div className="overflow-x-auto rounded-xl border border-background-200 bg-background-50 shadow-sm">
      <table className="w-full min-w-[900px] border-separate border-spacing-0">
        <thead><tr>
          <th scope="col" className={`${th} w-[30%]`}>Course / batch</th><th scope="col" className={`${th} w-[9%]`}>Calendar</th><th scope="col" className={`${th} w-[17%]`}>Now running</th>
          <th scope="col" className={`${th} w-[10%]`}>Seats</th><th scope="col" className={`${th} w-[18%]`}>Trainer · room</th><th scope="col" className={`${th} w-[16%]`}>Action</th>
        </tr></thead>
        {courseRows.map(({ c, list }) => {
          const isOpen = !!open[c.id], n = p.toAssign(c.id), fix = list.filter((b) => p.problems[b.id]).length;
          const filled = list.reduce((s, b) => s + (p.seats[b.id]?.filled ?? b.members), 0);
          const sides = [...new Set(list.map((b) => p.sideOf(b)).filter(Boolean))] as ViewSide[];
          return <tbody key={c.id} data-testid="cohorts-table-course">
            <tr className="bg-primary-50/40">
              <th scope="row" className={`${td} text-left`}>
                <button type="button" aria-expanded={isOpen} onClick={() => { setOpen((m) => ({ ...m, [c.id]: !m[c.id] })); p.onPickCourse(c.id); }} className="flex items-start gap-2 text-left">
                  <i className={`${isOpen ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} text-base`} aria-hidden="true" />
                  <span><b className="text-foreground-950">{c.code}</b> <span className="font-normal text-foreground-600">{c.name}</span>
                    {/* // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value. */}
                    <span className="block text-[11px] font-semibold text-foreground-600">{p.enrolTag(c.id)}</span></span></button></th>
              <td className={td}><span className="flex gap-1">{sides.map((s) => <span key={s}>{sideTag(s)}</span>)}</span></td>
              <td className={`${td} text-foreground-600`}>{list.length} batch{list.length === 1 ? "" : "es"}</td>
              <td className={`${td} font-semibold`}>{filled} student{filled === 1 ? "" : "s"}</td>
              {/* // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value. */}
              <td className={td}><br /></td>
              <td className={td}><span className="flex flex-wrap gap-1.5">
                {n ? <button type="button" disabled={!p.canManage} onClick={() => p.onAssign(c.id)} className="rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-bold text-white hover:bg-amber-600 disabled:opacity-50">{n} to assign</button> : null}
                {fix ? <span className="rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white">{fix} to fix</span> : null}
                {!n && !fix ? <span className="text-xs text-foreground-500">All good</span> : null}</span></td>
            </tr>
            {isOpen ? list.map((b) => {
              const st = statusOf(p, b), s = p.seats[b.id], who = staffText(p, b), pr = p.problems[b.id];
              return <tr key={b.id} className={p.inactive[b.id] ? "opacity-70" : ""} data-testid="cohorts-table-batch">
                <td className={`${td} pl-10`}><span className="block font-semibold text-foreground-900">{b.name || kindOf(b)}</span>
                  <span className="flex items-center gap-1.5 text-[11px] text-foreground-600">{kindOf(b)}{b.type !== "regular" && b.unitCode ? ` · ${b.unitCode}` : ""}<span className={`rounded-full px-1.5 font-semibold ${st.tone}`}>{st.label}</span></span></td>
                <td className={td}>{sideTag(p.sideOf(b))}</td>
                <td className={td}>{b.currentUnit ? <b>{b.currentUnit.code}</b> : <span className="text-foreground-500">{fmtY(b.start)} – {fmtY(b.end)}</span>}{slotText(b) ? <span className="block text-[11px] text-foreground-500">{slotText(b)}</span> : null}</td>
                {/* // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value. */}
                <td className={td}>{b.type === "catch_up" ? `${p.studentsOf(b)}` : `${s?.filled ?? b.members}${s?.allowed ? ` / ${s.allowed}` : ""}`}</td>
                <td className={td}>{pr ? <span className="text-xs font-semibold text-red-700">{problemText(pr)}</span>
                  : <span className="text-xs">{who.trainer ?? <span className="text-amber-800">No trainer</span>} · {who.room ?? <span className="text-amber-800">No room</span>}</span>}</td>
                <td className={td}><span className="flex flex-wrap gap-1.5">
                  <Link to={`/admin/lms/batch/${b.id}`} className={openBtn}>Open</Link>
                  <button type="button" className={openBtn} onClick={() => p.onShowInColumns(b)}>Timetable</button></span></td>
              </tr>;
            }) : null}
            {isOpen && !list.length ? <tr><td className={`${td} pl-10 text-foreground-500`} colSpan={6}>No batches{all ? "" : " active"}.</td></tr> : null}
          </tbody>;
        })}
      </table>
      {!courseRows.length ? <p className="p-6 text-sm text-foreground-500">No course matches.</p> : null}
    </div>
  </div>;
}

export default function CohortViews(p: ViewsProps) {
  if (!p.courses.length) return <p className="rounded-xl border border-dashed border-background-300 p-6 text-sm text-foreground-500">No batches yet. A course&rsquo;s CoE and VoE batches are created when its setup is finished (Courses).</p>;
  return p.layout === "board" ? <BoardView p={p} /> : p.layout === "timeline" ? <TimelineView p={p} /> : <TableView p={p} />;
}

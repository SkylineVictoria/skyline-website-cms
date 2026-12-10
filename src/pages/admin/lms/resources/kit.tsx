/* eslint-disable react-refresh/only-export-components -- shared kit: components plus their small helpers in one file (RESOURCES-GROUP) */
// RESOURCES-GROUP (owner, 2026-12-04: "one group called Resources under Learning Management: Resource calendar, Rooms, Trainers, Batches,
// Holidays, a separate screen for each, no clutter, the admin does everything on one screen with popups"). The shared look of the four list
// screens: a short header, one toolbar (search, chips, week), cards, and side popups for everything else.
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): layout of existing data; no configurable value.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, mondayOf, shortDate, todayIso } from "@/pages/admin/lib/rto";
import { TENTATIVE_BOX, TENTATIVE_TIP, TentativeTag } from "@/pages/admin/lib/tentative";

/** One class of the Resource calendar (resource_calendar), the fields the Resources screens read. */
export interface WeekClass {
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  id: string; date: string; start: string; end: string; type: string; status: string; kind: "coe" | "voe" | "prereq" | "catch_up";
  batch: string; cohortId: string | null; cohortName: string | null; courseCode: string; unitCode: string | null; unitName: string | null;
  roomId: string | null; room: string | null; trainers: { id: string; name: string }[]; students: number; capacity: number | null;
  /** SOFT-HOLD-UI: a class of an empty CoE / VoE batch (holds no room or trainer). */
  tentative?: boolean;
}

export const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
export const classHours = (c: { start: string; end: string }) => (toMin(c.end) - toMin(c.start)) / 60;
export const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
export const dayName = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const fmtH = (h: number) => `${Math.round(h * 10) / 10} h`;
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
export const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
export const KIND_STYLE: Record<WeekClass["kind"], { label: string; dot: string; soft: string }> = {
  coe: { label: "Regular · CoE", dot: "bg-sky-500", soft: "bg-sky-50 text-sky-900 ring-sky-200" },
  voe: { label: "Regular · VoE", dot: "bg-emerald-500", soft: "bg-emerald-50 text-emerald-900 ring-emerald-200" },
  prereq: { label: "PreReq", dot: "bg-violet-500", soft: "bg-violet-50 text-violet-900 ring-violet-200" },
  catch_up: { label: "Catch-up", dot: "bg-amber-500", soft: "bg-amber-50 text-amber-900 ring-amber-200" },
};

/** The week shown (Monday to Sunday) and its classes; `shift` moves a week. */
export function useWeekClasses() {
  const [monday, setMonday] = useState(() => mondayOf(todayIso()));
  const [classes, setClasses] = useState<WeekClass[] | null>(null);
  const [error, setError] = useState("");
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const sunday = addDays(monday, 6);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("resource_calendar", { p_from: monday, p_to: sunday });
    if (e) { setError(e.message); setClasses([]); return; }
    setError("");
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    setClasses(((data ?? []) as WeekClass[]).filter((c) => c.status !== "cancelled"));
  }, [monday, sunday]);
  useEffect(() => { setClasses(null); void load(); }, [load]);
  useDataChanged(load);
  const thisWeek = monday === mondayOf(todayIso());
  const label = thisWeek ? "This week" : `${shortDate(monday).replace(/ \d{4}$/, "")} – ${shortDate(sunday)}`;
  return { monday, sunday, classes, error, reload: load, label, thisWeek,
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    shift: (n: number) => setMonday((m) => addDays(m, 7 * n)), today: () => setMonday(mondayOf(todayIso())) };
}

export function ResourceHeader({ icon, title, subtitle, actions }: { icon: string; title: string; subtitle: ReactNode; actions?: ReactNode }) {
  return <header className="flex flex-wrap items-center gap-4">
    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary-500 to-primary-700 text-2xl text-white shadow-sm">
      <i className={icon} aria-hidden="true" /></span>
    <div className="min-w-0 flex-1">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground-500">Resources</p>
      <h1 className="font-heading text-2xl font-bold leading-tight text-foreground-950">{title}</h1>
      <p className="mt-0.5 text-sm text-foreground-600">{subtitle}</p>
    </div>
    {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
  </header>;
}

export const primaryBtn = "inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-primary-700 disabled:opacity-50";
export const ghostBtn = "inline-flex items-center gap-1.5 rounded-xl border border-background-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";
export const dangerBtn = "inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50";
export const field = "mt-1 w-full rounded-xl border border-background-300 bg-white px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100";
export const label = "block text-xs font-semibold text-foreground-700";
export const surface = "rounded-2xl border border-background-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]";

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className={`${surface} flex flex-wrap items-center gap-2 p-2`}>{children}</div>;
}

// RESOURCES-TABLE-VIEW (owner 2026-12-09: "trainers should be a list view, not cards; the same for rooms"): one table per page.
// rule-policy: technical resources-table-view 2026-12-09 owner (RESOURCES-TABLE-VIEW): display only; no configurable value.
/** A plain table for the resources pages: header row, clickable rows. */
export function ResourceTable({ head, right = [], children }: { head: string[]; right?: number[]; children: ReactNode }) {
  return <div className={`${surface} overflow-x-auto`}><table className="w-full min-w-[48rem] text-left text-sm">
    <thead className="border-b border-background-200 bg-background-50 text-[11px] uppercase tracking-wide text-foreground-500">
      <tr>{head.map((h, i) => <th key={h} scope="col" className={`px-3 py-2 font-semibold ${right.includes(i) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-background-100">{children}</tbody></table></div>;
}
export const rowCls = "cursor-pointer hover:bg-primary-50/40 focus-within:bg-primary-50/40";

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <label className="relative min-w-[12rem] flex-1">
    <span className="sr-only">{placeholder}</span>
    <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
    <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
      className="w-full rounded-xl border-0 bg-background-100 py-2 pl-9 pr-3 text-sm placeholder:text-foreground-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-200" />
  </label>;
}

export function Chips<T extends string>({ value, onChange, options, label: name }: { value: T; onChange: (v: NoInfer<T>) => void; label: string; options: { id: NoInfer<T>; label: string; count?: number }[] }) {
  return <div role="radiogroup" aria-label={name} className="flex flex-wrap gap-1">
    {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
      /* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${value === o.id ? "bg-foreground-900 text-white" : "text-foreground-600 hover:bg-background-100"}`}>
      {o.label}{o.count !== undefined ? <span className={`rounded-md px-1.5 text-xs ${value === o.id ? "bg-white/20" : "bg-background-200 text-foreground-600"}`}>{o.count}</span> : null}
    </button>)}
  </div>;
}

export function WeekStepper({ week }: { week: ReturnType<typeof useWeekClasses> }) {
  return <div className="flex items-center rounded-xl bg-background-100 p-0.5 text-sm">
    <button type="button" aria-label="Previous week" onClick={() => week.shift(-1)} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-white"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
    <button type="button" onClick={week.today} title="Back to this week" className="min-w-[8.5rem] rounded-lg px-2 py-1 font-semibold text-foreground-900 hover:bg-white">{week.label}</button>
    <button type="button" aria-label="Next week" onClick={() => week.shift(1)} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-white"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
  </div>;
}

export function Banner({ tone, children, onClose }: { tone: "ok" | "error"; children: ReactNode; onClose?: () => void }) {
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  return <div role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm ${tone === "error" ? "bg-red-50 text-red-800 ring-1 ring-red-200" : "bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200"}`}>
    <i className={tone === "error" ? "ri-error-warning-line mt-0.5" : "ri-checkbox-circle-line mt-0.5"} aria-hidden="true" />
    <span className="flex-1">{children}</span>
    {onClose ? <button type="button" onClick={onClose} aria-label="Dismiss" className="text-current opacity-60 hover:opacity-100"><i className="ri-close-line" aria-hidden="true" /></button> : null}
  </div>;
}

export function Meter({ value, max, tone }: { value: number; max: number; tone?: "auto" }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const color = !max ? "bg-background-300" : tone === "auto" && value > max ? "bg-red-500" : pct >= 85 ? "bg-amber-500" : "bg-primary-500";
  return <span className="block h-1.5 overflow-hidden rounded-full bg-background-100"><span className={`block h-full rounded-full ${color}`} style={{ width: `${max ? pct : 0}%` }} /></span>;
}

export function Empty({ icon, title, text, action }: { icon: string; title: string; text: string; action?: ReactNode }) {
  return <div className={`${surface} flex flex-col items-center gap-2 px-6 py-14 text-center`}>
    <span className="grid h-12 w-12 place-items-center rounded-2xl bg-background-100 text-2xl text-foreground-400"><i className={icon} aria-hidden="true" /></span>
    <p className="font-semibold text-foreground-900">{title}</p><p className="max-w-md text-sm text-foreground-600">{text}</p>{action}
  </div>;
}

/** Tabs inside a popup. */
export function PopupTabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: string; icon: string }[] }) {
  return <div role="tablist" className="mb-4 flex gap-1 rounded-xl bg-background-100 p-1">
    {tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${value === t.id ? "bg-white text-foreground-950 shadow-sm" : "text-foreground-600 hover:text-foreground-900"}`}>
      <i className={t.icon} aria-hidden="true" />{t.label}</button>)}
  </div>;
}

type Span = [number, number];
// rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): interval arithmetic for display; no configurable value.
const merge = (spans: Span[]) => [...spans].filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  .reduce<Span[]>((out, s) => { const last = out[out.length - 1]; if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else out.push([s[0], s[1]]); return out; }, []);
const total = (spans: Span[]) => spans.reduce((s, [a, b]) => s + b - a, 0);
// rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): interval arithmetic for display; no configurable value.
const minus = (from: Span[], cut: Span[]) => from.flatMap(([a, b]) => {
  let parts: Span[] = [[a, b]];
  for (const [c, d] of cut) parts = parts.flatMap(([x, y]): Span[] => d <= x || c >= y ? [[x, y]] : [...(c > x ? [[x, c] as Span] : []), ...(d < y ? [[d, y] as Span] : [])]);
  return parts;
});
const hm = (m: number) => clock(`${Math.floor(m / 60)}:${m % 60}`);

/** The week as a planner (popup "This week" tab): per day the set hours, the hours allocated to classes and the free hours left. */
// rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value.
export function WeekPlanner({ monday, classes, hours, timeOff, show }: { monday: string; classes: WeekClass[]; hours: { weekday: number; start: string; end: string }[]; timeOff: { start: string; end: string; note: string }[]; show: "room" | "trainer" }) {
  // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value.
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i), weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const off = timeOff.find((o) => o.start.slice(0, 10) <= date && date <= o.end.slice(0, 10));
    const open = off ? [] : merge(hours.filter((h) => h.weekday === weekday).map((h): Span => [toMin(h.start), toMin(h.end)]));
    const list = classes.filter((c) => c.date === date).sort((a, b) => a.start.localeCompare(b.start));
    // SOFT-HOLD-UI: tentative classes hold no time (shown pencilled in, dashed); only booked classes are allocated.
    // rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): tentative classes are not allocated time; no configurable value.
    const busy = merge(list.filter((c) => !c.tentative).map((c): Span => [toMin(c.start), toMin(c.end)]));
    const free = minus(open, busy), outside = minus(busy, open);
    return { date, off, open, list, busy, free, allocated: total(busy), freeMin: total(free), openMin: total(open), outsideMin: total(outside) };
  });
  // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): the hour range shown follows the data, 7am to 6pm at least.
  const all = days.flatMap((d) => [...d.open, ...d.busy]);
  const lo = Math.floor(Math.min(7 * 60, ...all.map((s) => s[0])) / 60) * 60, hi = Math.ceil(Math.max(18 * 60, ...all.map((s) => s[1])) / 60) * 60, span = hi - lo;
  const pos = ([a, b]: Span) => ({ left: `${((a - lo) / span) * 100}%`, width: `${((b - a) / span) * 100}%` });
  // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value.
  const sum = (k: "openMin" | "allocated" | "freeMin" | "outsideMin") => days.reduce((s, d) => s + d[k], 0) / 60;
  // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value.
  const ticks = Array.from({ length: span / 60 + 1 }, (_, i) => lo + i * 60).filter((_, i, a) => a.length <= 9 || i % 2 === 0);
  const today = todayIso(), noun = show === "trainer" ? "available" : "open";
  const usedPct = sum("openMin") ? Math.round(((sum("allocated") - sum("outsideMin")) / sum("openMin")) * 100) : 0;
  const tile = (name: string, value: number, tone: string, hint: string) => <div className={`rounded-xl px-3 py-2.5 ring-1 ${tone}`}>
    <p className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{name}</p><p className="text-xl font-bold tabular-nums">{fmtH(value)}</p><p className="text-[11px] opacity-75">{hint}</p></div>;

  return <div className="space-y-4" data-testid="week-planner">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {/* // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value. */}
      {tile(show === "trainer" ? "Available" : "Open", sum("openMin"), "bg-background-50 text-foreground-900 ring-background-200", show === "trainer" ? "Hours set, less time off" : "Open hours, less closures")}
      {tile("Allocated", sum("allocated"), "bg-primary-50 text-primary-900 ring-primary-200", `${usedPct}% of the ${noun} hours`)}
      {tile("Free", sum("freeMin"), "bg-emerald-50 text-emerald-900 ring-emerald-200", "Still open for classes")}
      {/* // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value. */}
      {tile("Outside hours", sum("outsideMin"), sum("outsideMin") ? "bg-red-50 text-red-900 ring-red-200" : "bg-background-50 text-foreground-500 ring-background-200", sum("outsideMin") ? `Classes outside the ${noun} hours` : "Every class fits")}
    </div>
    <div className="flex flex-wrap gap-3 text-[11px] text-foreground-600">
      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-emerald-100 ring-1 ring-emerald-300" />Free</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-primary-500" />Allocated</span>
      <span className="inline-flex items-center gap-1.5" title={TENTATIVE_TIP}><span className={`h-2.5 w-4 rounded-sm border border-primary-500 bg-primary-100 ${TENTATIVE_BOX}`} />No students (nothing booked)</span>
      {/* // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value. */}
      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-red-500" />Outside {noun} hours</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-background-200" />{show === "trainer" ? "Not available" : "Closed"}</span>
    </div>
    <div className="space-y-2">
      <div className="relative ml-[95px] mr-[119px] h-4 text-[10px] text-foreground-400">{ticks.map((t) => <span key={t} className="absolute -translate-x-1/2 tabular-nums" style={{ left: `${((t - lo) / span) * 100}%` }}>{hm(t)}</span>)}</div>
      {/* // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value. */}
      {days.map((d) => <section key={d.date} className={`rounded-xl border p-2.5 ${d.date === today ? "border-primary-300 bg-primary-50/40" : "border-background-200"}`}>
        <div className="flex items-center gap-3">
          <p className="w-[72px] shrink-0 text-xs font-bold text-foreground-800">{dayName(d.date)}{d.date === today ? <span className="block text-[10px] font-semibold text-primary-700">Today</span> : null}</p>
          <div className="relative h-7 flex-1 overflow-hidden rounded-lg bg-background-200/70">
            {ticks.map((t) => <span key={t} className="absolute inset-y-0 w-px bg-white/80" style={{ left: `${((t - lo) / span) * 100}%` }} />)}
            {d.free.map((s) => <span key={`f${s[0]}`} title={`Free ${hm(s[0])}–${hm(s[1])}`} className="absolute inset-y-0 bg-emerald-100 ring-1 ring-inset ring-emerald-300" style={pos(s)} />)}
            {/* // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value. */}
            {d.list.map((c) => { const s: Span = [toMin(c.start), toMin(c.end)]; const out = !c.tentative && minus([s], d.open).length > 0;
              return <span key={c.id} title={`${clock(c.start)}–${clock(c.end)} · ${c.unitCode ?? c.courseCode} · ${c.cohortName ?? c.batch}${out ? ` · outside the ${noun} hours` : ""}${c.tentative ? ` · Tentative: ${TENTATIVE_TIP}` : ""}`}
                className={`absolute inset-y-1 overflow-hidden whitespace-nowrap rounded-md px-1 text-[10px] font-semibold leading-5 ${c.tentative ? `border border-primary-500 bg-primary-100 text-primary-900 ${TENTATIVE_BOX}` : out ? "bg-red-500 text-white" : "bg-primary-500 text-white"}`} style={pos(s)}>{c.unitCode ?? c.courseCode}</span>; })}
            {d.off ? <span className="absolute inset-0 grid place-items-center text-[11px] font-semibold text-rose-700">Time off{d.off.note ? ` · ${d.off.note}` : ""}</span> : null}
          </div>
          <p className="w-24 shrink-0 text-right text-[11px] leading-tight tabular-nums">
            <b className="block text-foreground-900">{fmtH(d.allocated / 60)} allocated</b>
            {/* // rule-policy: technical resources-group 2026-12-04 owner (WEEK-PLANNER): display of existing data; no configurable value. */}
            <span className={d.freeMin ? "text-emerald-700" : "text-foreground-400"}>{d.openMin ? `${fmtH(d.freeMin / 60)} free` : d.off ? "Time off" : show === "trainer" ? "Not available" : "Closed"}</span></p>
        </div>
        {d.list.length || d.free.length ? <div className="ml-[84px] mt-1.5 space-y-0.5 text-[11px] text-foreground-600">
          {d.list.map((c) => <p key={c.id} className="flex items-center gap-2"><span className={`h-2 w-2 shrink-0 rounded-full ${KIND_STYLE[c.kind].dot}`} />
            <span className="w-24 shrink-0 font-semibold tabular-nums text-foreground-800">{clock(c.start)}–{clock(c.end)}</span>
            <span className={`min-w-0 truncate ${c.tentative ? "opacity-70" : ""}`}><b className="text-foreground-900">{c.unitCode ?? c.courseCode}</b> · {c.cohortName ?? c.batch} · {show === "room" ? c.trainers.map((t) => t.name).join(", ") || "No trainer" : c.room ?? "No room"}</span>{c.tentative ? <TentativeTag className="text-foreground-500" /> : null}</p>)}
          {d.free.length ? <p className="text-emerald-700"><i className="ri-checkbox-circle-line mr-1" aria-hidden="true" />Free {d.free.map((s) => `${hm(s[0])}–${hm(s[1])}`).join(", ")}</p> : null}
        </div> : null}
      </section>)}
    </div>
  </div>;
}

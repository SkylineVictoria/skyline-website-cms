/* eslint-disable react-refresh/only-export-components -- shared kit: components plus their small helpers in one file (RESOURCES-GROUP) */
// RESOURCES-GROUP (owner, 2026-12-04: "one group called Resources under Learning Management: Resource calendar, Rooms, Trainers, Batches,
// Holidays, a separate screen for each, no clutter, the admin does everything on one screen with popups"). The shared look of the four list
// screens: a short header, one toolbar (search, chips, week), cards, and side popups for everything else.
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): layout of existing data; no configurable value.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, mondayOf, shortDate, todayIso } from "@/pages/admin/lib/rto";

/** One class of the Resource calendar (resource_calendar), the fields the Resources screens read. */
export interface WeekClass {
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  id: string; date: string; start: string; end: string; type: string; status: string; kind: "coe" | "voe" | "prereq" | "catch_up";
  batch: string; cohortId: string | null; cohortName: string | null; courseCode: string; unitCode: string | null; unitName: string | null;
  roomId: string | null; room: string | null; trainers: { id: string; name: string }[]; students: number; capacity: number | null;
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
  coe: { label: "CoE", dot: "bg-sky-500", soft: "bg-sky-50 text-sky-900 ring-sky-200" },
  voe: { label: "VoE", dot: "bg-emerald-500", soft: "bg-emerald-50 text-emerald-900 ring-emerald-200" },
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

/** A week's classes, day by day (popup "This week" tab). */
export function WeekList({ classes, show }: { classes: WeekClass[]; show: "room" | "trainer" }) {
  if (!classes.length) return <p className="rounded-xl bg-background-100 px-4 py-8 text-center text-sm text-foreground-600">No classes this week.</p>;
  const days = [...new Set(classes.map((c) => c.date))].sort();
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  return <div className="space-y-3">{days.map((d) => {
    const list = classes.filter((c) => c.date === d).sort((a, b) => a.start.localeCompare(b.start));
    return <section key={d}>
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <p className="mb-1.5 flex items-baseline justify-between text-xs font-bold uppercase tracking-wide text-foreground-500">{dayName(d)}<span className="font-semibold normal-case tracking-normal">{fmtH(list.reduce((s, c) => s + classHours(c), 0))}</span></p>
      <ul className="space-y-1.5">{list.map((c) => <li key={c.id} className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm ring-1 ${KIND_STYLE[c.kind].soft}`}>
        <span className="w-28 shrink-0 font-semibold tabular-nums">{clock(c.start)}–{clock(c.end)}</span>
        <span className="min-w-0 flex-1 truncate"><b>{c.unitCode ?? c.courseCode}</b> · {c.cohortName ?? c.batch}</span>
        <span className="hidden shrink-0 text-xs opacity-80 sm:inline">{show === "room" ? c.trainers.map((t) => t.name).join(", ") || "No trainer" : c.room ?? "No room"}</span>
      </li>)}</ul>
    </section>;
  })}</div>;
}

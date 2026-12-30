// COURSE-TRAINERS / AUTO-TRAINER (owner, 2026-12-08): the course trainer badges, the trainer picker options and the course checklist
// (logic and RPC calls in courseTrainers.ts).
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display only; no configurable value.
import { brandText } from "@/lib/brandText";
import { useMemo, useState } from "react";
import { hoursText, splitTrainers, trainerTag, type CourseTrainer, type CtSource, type WeekHours } from "@/pages/admin/lib/courseTrainers";

const SOURCE: Record<CtSource, { label: string; tone: string }> = {
  axcelerate: { label: "aXcelerate", tone: "bg-sky-50 text-sky-800 ring-sky-200" },
  skyline: { label: brandText("Skyline"), tone: "bg-primary-50 text-primary-800 ring-primary-200" },
  manual: { label: "Manual", tone: "bg-background-100 text-foreground-700 ring-background-300" },
  onboarding: { label: "Onboarding", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
};
export function SourceBadge({ source }: { source: CtSource }) {
  const s = SOURCE[source] ?? SOURCE.manual;
  return <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${s.tone}`}>{s.label}</span>;
}
export function SuggestedTag() {
  return <span className="inline-flex shrink-0 rounded-full border border-dashed border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">Suggested</span>;
}

/** Picker options (owner, 2026-12-08, COURSE-TRAINERS-ONLY: only the course's trainers when it has any): "Free – this course" (main, confirmed, suggested, with this
 *  week's hours), "Busy or over hours" (this course's trainers who are busy then or would pass their weekly limit; still selectable, with
 *  a warning), then "Other trainers". `list` = the trainers free then; `all` = everyone (to name busy course trainers);
 *  `freeIds` = when given, only these course trainers count as free (course_trainer_candidates). */
// rule-policy: technical only-available 2026-12-08 owner (ONLY-AVAILABLE): busy trainers cannot be picked where asked; no configurable value.
export function TrainerOptions<T extends { id: string; name: string }>({ list, course, extra, all, hours, classHours = 0, freeIds, onlyFree = false }: {
  list: T[]; course: CourseTrainer[]; extra?: (t: T) => { suffix?: string; title?: string };
  all?: T[]; hours?: Record<string, WeekHours>; classHours?: number; freeIds?: Set<string>;
  /** ONLY-AVAILABLE (owner 2026-12-08): busy or over-hours trainers are shown with the reason but cannot be picked. */ onlyFree?: boolean;
}) {
  const split = splitTrainers(list, course, { all, hours, classHours, freeIds });
  // COURSE-TRAINERS-ONLY (owner 2026-12-08: "I have selected only 2 so it should be only 2 in drop down"): when the course has trainers
  // (Course setup step 3), only they are listed: the confirmed ones, else the suggested ones; no other trainer.
  // rule-policy: technical course-trainers-only 2026-12-08 owner (COURSE-TRAINERS-ONLY): which trainers a picker lists; no configurable value.
  const sure = course.some((t) => t.status === "confirmed");
  const keep = <X extends { ct: CourseTrainer }>(x: X[]) => (sure ? x.filter((t) => t.ct.status === "confirmed") : x);
  const free = keep(split.free), busy = keep(split.busy);
  // rule-policy: technical course-trainers-only 2026-12-08 owner (COURSE-TRAINERS-ONLY): a course with trainers lists only them; no configurable value.
  const restricted = course.some((t) => t.status !== "removed");
  const others = restricted ? [] : split.others;
  const opt = (t: T, tag = "", cls?: string, off = false) => { const x = extra?.(t) ?? {}; return <option key={t.id} value={t.id} title={x.title} className={cls} disabled={off}>{t.name}{tag}{x.suffix ?? ""}</option>; };
  if (!free.length && !busy.length) return restricted ? <option value="" disabled>None of this course's trainers is free then</option> : <>{list.map((t) => opt(t))}</>;
  const h = (id: string) => (hours?.[id] ? ` · ${hoursText(hours[id])}` : "");
  return <>
    {free.length ? <optgroup label="Free – this course">{free.map((t) => opt(t, trainerTag(t.ct) + h(t.id)))}</optgroup> : null}
    {/* // rule-policy: technical only-available 2026-12-08 owner (ONLY-AVAILABLE): busy trainers cannot be picked where asked; no configurable value. */}
    {busy.length ? <optgroup label="Busy or over hours">{busy.map((t) => opt(t, `${trainerTag(t.ct)} · ⚠ ${t.why}${h(t.id)}`, "text-foreground-400", onlyFree))}</optgroup> : null}
    {others.length ? <optgroup label="Other trainers">{others.map((t) => opt(t))}</optgroup> : null}
  </>;
}
/** Searchable checklist of courses; `suggested` ids show a Suggested tag. */
export function CoursesMultiSelect({ courses, value, onChange, suggested = [], disabled, emptyNote = "None selected (optional)" }: {
  courses: { id: string; code: string; name: string }[]; value: string[]; onChange: (ids: string[]) => void; suggested?: string[]; disabled?: boolean;
  /** EASY-PICK: the footer when nothing is ticked. */ emptyNote?: string;
}) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? courses.filter((c) => `${c.code} ${c.name}`.toLowerCase().includes(s)) : courses;
    return [...list].sort((a, b) => Number(!value.includes(a.id)) - Number(!value.includes(b.id)) || a.code.localeCompare(b.code));
  }, [courses, q, value]);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return <div className="rounded-xl border border-background-300 bg-white" data-testid="courses-multiselect">
    <label className="relative block border-b border-background-200"><span className="sr-only">Search courses</span>
      <i className="ri-search-line absolute left-3 top-2.5 text-foreground-400" aria-hidden="true" />
      <input value={q} onChange={(e) => setQ(e.target.value)} disabled={disabled} placeholder="Search code or name" className="w-full rounded-t-xl bg-transparent py-2 pl-9 pr-2 text-sm focus:outline-none" /></label>
    <ul className="max-h-60 overflow-auto p-1">
      {shown.length ? shown.map((c) => <li key={c.id}><label className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-background-100">
        <input type="checkbox" className="mt-0.5" checked={value.includes(c.id)} disabled={disabled} onChange={() => toggle(c.id)} />
        <span className="min-w-0 flex-1"><b className="text-foreground-950">{c.code}</b> <span className="text-foreground-600">{c.name}</span></span>
        {suggested.includes(c.id) ? <SuggestedTag /> : null}</label></li>)
        : <li className="px-2 py-3 text-center text-xs text-foreground-500">No matching courses</li>}
    </ul>
    <p className="border-t border-background-200 px-3 py-1.5 text-xs text-foreground-500">{value.length ? `${value.length} selected` : emptyNote}</p>
  </div>;
}

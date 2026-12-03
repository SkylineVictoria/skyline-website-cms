import type { ReactNode } from "react";
import UnfinishedSetup from "@/pages/admin/lms/UnfinishedSetup";
import type { RtoCourse } from "@/pages/admin/lib/rto";
import { inputClass } from "./fourColumnKit";
import { useSidePopups } from "@/pages/admin/components/sidePopups";

/** The compact four-column workspace used by Master Timetable, Batches and Enrolments (continuous enrolment, phase 4). Stacks on small screens. */
export function FourColumn({ title, intro, children, actions, banner, eyebrow = "Learning Management" }: { title: string; intro: string; children: ReactNode; actions?: ReactNode; banner?: ReactNode; eyebrow?: string }) {
  const inPopup = useSidePopups(); // a side popup already shows the title
  return (
    <div className="mx-auto max-w-[1500px] space-y-4 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {inPopup ? null : <><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{eyebrow}</p>
          <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">{title}</h1></>}
          <p className="mt-1 max-w-3xl text-sm text-foreground-600">{intro}</p>
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </header>
      {banner}
      <div className="grid gap-3 lg:grid-cols-[220px_200px_minmax(260px,1fr)_minmax(300px,1.2fr)] lg:items-start">{children}</div>
    </div>
  );
}

export function Column({ n, title, children, actions }: { n: number; title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section aria-label={`Column ${n}: ${title}`} className="rounded-xl border border-background-200 bg-background-50">
      <div className="flex items-center justify-between gap-2 border-b border-background-200 px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{title}</h2>{actions}
      </div>
      <div className="max-h-[calc(100vh-260px)] min-h-[120px] space-y-1 overflow-y-auto p-2">{children}</div>
    </section>
  );
}

export function Pick({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return <button onClick={onClick} aria-pressed={active} className={`block w-full rounded-lg px-3 py-2 text-left text-sm ${active ? "bg-primary-100 font-semibold text-primary-900" : "text-foreground-800 hover:bg-background-100"}`}>{children}</button>;
}

export function CourseColumn({ courses, courseId, setCourseId, search, setSearch, unfinished = [] }: { courses: RtoCourse[]; courseId: string; setCourseId: (id: string) => void; search: string; setSearch: (s: string) => void; unfinished?: RtoCourse[] }) {
  return (
    <Column n={1} title="Courses">
      <input aria-label="Search courses" placeholder="Search courses" className={`${inputClass} mb-1`} value={search} onChange={(e) => setSearch(e.target.value)} />
      {courses.map((c) => <Pick key={c.id} active={c.id === courseId} onClick={() => setCourseId(c.id)}><div className="font-semibold">{c.code}</div><div className="text-xs text-foreground-500">{c.name}</div></Pick>)}
      {!courses.length ? <p className="p-2 text-sm text-foreground-500">No courses.</p> : null}
      {unfinished.length ? <div className="mt-2"><UnfinishedSetup courses={unfinished} /></div> : null}
    </Column>
  );
}

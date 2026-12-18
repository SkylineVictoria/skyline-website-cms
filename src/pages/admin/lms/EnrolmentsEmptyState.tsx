// Qualification / Enrolment with no enrolments yet (owner, 2026-12-01: "screen looks very empty"): how students get here, the steps from
// application to results, and which courses are ready to take students (an intake with its CoE / VoE batches) or still being set up.
import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";

type Ready = { id: string; code: string; name: string; calendars: string[] };

const STEPS = [
  { icon: "ri-file-list-3-line", title: "Application", text: "The student applies on the website or through a consultant." },
  { icon: "ri-mail-send-line", title: "Offer and acceptance", text: "Staff check it, send the offer, and the student signs and pays." },
  { icon: "ri-user-follow-line", title: "Enrolment", text: "The Qualification / Enrolment is created here, with its units." },
  { icon: "ri-group-line", title: "Intake", text: "The student joins the course's intake: CoE or VoE batch, and prerequisite or catch-up batches when needed." },
  { icon: "ri-medal-line", title: "Classes and results", text: "Attendance, assessments and unit results build up to completion." },
];

export default function EnrolmentsEmptyState({ importButton }: { importButton: React.ReactNode }) {
  const [ready, setReady] = useState<Ready[] | null>(null);
  const [setup, setSetup] = useState<{ id: string; code: string; name: string }[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all([
      supabase.rpc("cohort_groups_overview"),
      supabase.from("cms_courses").select("id, code, name, is_active").order("code"),
    ]).then(([g, c]) => {
      if (!live) return;
      const groups = ((g.data ?? []) as { courseId: string; calendar: string }[]);
      const courses = ((c.data ?? []) as { id: string; code: string; name: string; is_active: boolean }[]);
      const byCourse = new Map<string, string[]>();
      for (const x of groups) byCourse.set(x.courseId, [...(byCourse.get(x.courseId) ?? []), x.calendar.toUpperCase()]);
      setReady(courses.filter((x) => byCourse.has(x.id)).map((x) => ({ id: x.id, code: x.code, name: x.name, calendars: (byCourse.get(x.id) ?? []).sort() })));
      setSetup(courses.filter((x) => !byCourse.has(x.id) && !x.is_active).slice(0, 6));
    });
    return () => { live = false; };
  }, []);

  return <div className="space-y-4" data-testid="enrolments-empty">
    <section className="rounded-xl border border-background-200 bg-background-50 p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-primary-100 text-primary-700"><i className="ri-user-follow-line text-2xl" aria-hidden="true" /></span>
          <h2 className="mt-3 font-heading text-xl font-bold text-foreground-950">No enrolments yet</h2>
          <p className="mt-1 text-sm text-foreground-600">Every student's Qualification / Enrolment shows here once they are enrolled: course, intake and batch, units, documents, fees and next step, in one place.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/applications" className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-primary-700"><i className="ri-file-list-3-line" aria-hidden="true" />Go to Applications</Link>
          {importButton}
        </div>
      </div>
      <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {STEPS.map((s, i) => <li key={s.title} className="relative rounded-lg border border-background-200 bg-white p-3">
          <span className="flex items-center gap-2 text-sm font-semibold text-foreground-900">
            <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-primary-600 text-xs font-bold text-white">{i + 1}</span>{s.title}</span>
          <p className="mt-1.5 text-xs text-foreground-600"><i className={`${s.icon} mr-1 text-primary-600`} aria-hidden="true" />{s.text}</p>
        </li>)}
      </ol>
    </section>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-xl border border-background-200 bg-background-50 p-4 shadow-sm">
        <h3 className="text-sm font-bold text-foreground-950">Ready to take students</h3>
        <p className="text-xs text-foreground-500">Courses with an intake: new students join it straight away.</p>
        <ul className="mt-3 space-y-2">
          {ready === null ? <li className="list-none"><LoadingState variant="list" rows={3} label="Loading" /></li> : null}
          {ready?.map((c) => <li key={c.id}><Link to="/admin/lms/cohorts" className="flex items-center justify-between gap-2 rounded-lg border border-background-200 bg-white px-3 py-2 hover:border-primary-400">
            <span className="min-w-0"><b className="text-sm text-foreground-950">{c.code}</b> <span className="text-xs text-foreground-600">{c.name}</span></span>
            <span className="flex flex-none gap-1">{c.calendars.map((k) => <span key={k} className={`rounded px-1.5 py-0.5 text-[11px] font-bold text-white ${k === "COE" ? "bg-primary-600" : "bg-sky-700"}`}>{k === "COE" ? "CoE" : "VoE"}</span>)}</span>
          </Link></li>)}
          {ready && !ready.length ? <li className="rounded-lg border border-dashed border-background-300 p-3 text-sm text-foreground-500">No course has an intake yet. Finish a course's setup to create its intake.</li> : null}
        </ul>
      </section>
      <section className="rounded-xl border border-background-200 bg-background-50 p-4 shadow-sm">
        <h3 className="text-sm font-bold text-foreground-950">Still being set up</h3>
        <p className="text-xs text-foreground-500">Courses that can't take students until their master calendars, batches and intake are done.</p>
        <ul className="mt-3 space-y-2">
          {setup.map((c) => <li key={c.id}><Link to={`/admin/lms/courses?course=${encodeURIComponent(c.id)}&setup=1`} className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 hover:border-amber-400">
            <span className="min-w-0"><b className="text-sm text-foreground-950">{c.code}</b> <span className="text-xs text-foreground-600">{c.name}</span></span>
            <span className="flex-none text-xs font-semibold text-amber-900">Finish setup <i className="ri-arrow-right-s-line" aria-hidden="true" /></span>
          </Link></li>)}
          {ready && !setup.length ? <li className="rounded-lg border border-dashed border-background-300 p-3 text-sm text-foreground-500">Nothing waiting.</li> : null}
        </ul>
      </section>
    </div>
  </div>;
}

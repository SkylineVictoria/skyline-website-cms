import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import MasterTimetableTab from "./MasterTimetableTab";
import WeeklyHoursPanel from "./WeeklyHoursPanel";
import { VoeTab } from "./VoeCalendarEditor";
import UnitsPrereqTab from "./UnitsPrereqTab";
import { useImportAllowed } from "@/lib/axcelerateImport";

/**
 * LMS › Master calendars (owner 2026-11-28: "separate screens under Courses in the main menu, not inside the course view"). Pick a course
 * and a calendar: it shows the course's cycles and unit dates (its intakes and batches follow it; editable here).
 * WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule"): a master calendar keeps only its hours a week; the weekly calendars are
 * gone and class days and times are set on each batch. ?course=<id> (and ?load=coe|voe) opens a course directly.
 */
// rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the hours a week shown per calendar (CoE fixed 20 h; VoE at most 40 h); no configurable value.
// No PreReq master calendars (owner 2026-12-12: "it starts just before unit start and it has its own batch"): PreReq runs show on Units + PreReq.
const CALENDARS = [{ load: "coe", label: "CoE", hours: "20 h" }, { load: "voe", label: "VoE", hours: "≤ 40 h" }];
// UNITS-PREREQ-TAB (owner 2026-12-12): the fifth entry, shown only for a course with prerequisite units.
const UNITS_PREREQ = { load: "units-prereq", label: "Units + PreReq", hours: null as string | null };

// WEEKLY-HOURS-ONLY (owner 2026-12-12): the master calendars only; the old weekly class times view ("classes") is gone (each batch keeps its own week).
export default function LmsCourseCalendarsPage({ kind }: { kind: "master" }) {
  const [params, setParams] = useSearchParams();
  const [courses, setCourses] = useState<RtoCourse[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState("");
  const courseId = params.get("course") ?? "";
  const loadParam = params.get("load");
  const [unfinished, setUnfinished] = useState<RtoCourse[]>([]);
  // MASTER-CALENDAR-IMPORT-LINK (owner, 2026-12-05: "put the link on the master pages: import"): the aXcelerate calendar import, on this page.
  const axAllowed = useImportAllowed();
  const dataVersion = useDataVersion();
  const [hasPrereq, setHasPrereq] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([rto<RtoCourse[]>("course_list"), rto<{ rtoManager: boolean }>("me").catch(() => ({ rtoManager: false }))])
      .then(async ([list, me]) => {
        // SETUP-FINISHED-ONLY (owner, 2026-12-01): only courses whose setup is finished open here; the others are offered Finish setup.
        const { data } = await supabase.rpc("course_setup_list");
        const finished = new Set(((data ?? []) as { course_id: string; finished: boolean }[]).filter((x) => x.finished).map((x) => x.course_id));
        if (!live) return;
        setCourses(list.filter((c) => finished.has(c.id))); setUnfinished(list.filter((c) => !finished.has(c.id))); setCanEdit(!!me.rtoManager);
      })
      .catch((e) => { if (live) { setCourses([]); setError(e instanceof Error ? e.message : "The courses could not be loaded."); } });
    return () => { live = false; };
  }, [dataVersion]);
  // The first course when none is chosen.
  useEffect(() => {
    if (courses?.length && !courses.some((c) => c.id === courseId)) setParams((p) => { p.set("course", courses[0].id); return p; }, { replace: true });
  }, [courses, courseId, setParams]);
  useEffect(() => {
    if (!courseId || kind !== "master") { setHasPrereq(false); return; }
    let live = true;
    void supabase.rpc("course_prereq_units", { p_course: courseId }).then(({ data }) => { if (live) setHasPrereq(((data as unknown[] | null) ?? []).length > 0); });
    return () => { live = false; };
  }, [courseId, kind, dataVersion]);

  const course = courses?.find((c) => c.id === courseId) ?? null;
  // A course on the CRICOS register runs CoE intakes first; otherwise VoE.
  const load: "coe" | "voe" = loadParam === "coe" || loadParam === "voe" ? loadParam : course?.cricos ? "coe" : "voe";
  // CALENDAR-SWITCH-GONE (owner, 2026-12-01): the menu chooses the calendar (Master CoE / VoE / CoE PreReq / VoE PreReq, CoE / VoE batches);
  // the page has no CoE / VoE switch of its own.
  // UNITS-TAB-ALL (owner 2026-12-21: "show this view with cycles with cources without prereq also"): every course has the units view with
  // its cycles; "Units + PreReq" when it has prerequisite units, "Units" otherwise.
  // rule-policy: technical units-tab-all 2026-12-21 owner (UNITS-TAB-ALL): the units timeline for every course; layout only, no configurable value.
  const unitsLabel = hasPrereq ? "Units + PreReq" : "Units";
  const unitsTab = kind === "master" && loadParam === "units-prereq";
  const calName = unitsTab ? unitsLabel : (load === "voe" ? "VoE" : "CoE");
  const title = kind === "master" ? "Master calendars" : `${calName} batches`;

  return <div className="mx-auto max-w-[1500px] space-y-5 pb-12">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-heading text-2xl font-bold text-foreground-950">{title}</h1>
        <p className="text-sm text-foreground-500">{kind === "master"
          ? "Pick a course, then a calendar: its hours a week, then its units and dates. The course's intakes and batches follow them; class days and times are set on each batch."
          : ""}</p>
      </div>
      {/* // rule-policy: technical master-calendar-import-link 2026-12-05 owner (MASTER-CALENDAR-IMPORT-LINK): the aXcelerate calendar import on the master page; layout only, no configurable value. */}
      {kind === "master" && axAllowed ? <div className="flex flex-wrap items-center gap-2 text-sm text-foreground-600" data-testid="master-axcelerate-note">
        <span>From aXcelerate, a side&rsquo;s calendars come with its first imported student.</span>
        <Link to="/admin/integrations/axcelerate" className="font-medium text-primary-700 hover:underline">Import centre</Link>
      </div> : null}
    </header>
    <section className="flex flex-wrap items-end gap-3 rounded-2xl border border-background-200 bg-background-50 p-4 shadow-sm">
      <label className="min-w-72 flex-1 text-sm font-medium text-foreground-800">Course
        <SearchableSelect aria-label="Course" value={courseId} disabled={!courses?.length}
          onChange={(e) => setParams((p) => { p.set("course", e.target.value); /* keeps the CoE / VoE choice (owner, 2026-11-30) */ return p; }, { replace: true })}
          className="mt-1 w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm">
          {!courses ? <option value="">Loading courses…</option> : !courses.length ? <option value="">No course has finished its setup</option>
            : courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
        </SearchableSelect>
      </label>
    </section>
    {unfinished.length ? <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
      <p className="font-semibold">{courses && !courses.length ? "No course has finished its setup yet, so there is nothing to show here." : "Courses still being set up are not shown here."}</p>
      <p className="mt-0.5 text-xs">A course opens here once its setup wizard is finished: master calendars, CoE and VoE batches, intakes{" "}and, when it has prerequisite units, its PreReq batches.</p>
      <ul className="mt-2 flex flex-wrap gap-2">{unfinished.map((c) => <li key={c.id}>
        <Link to={`/admin/lms/courses?course=${encodeURIComponent(c.id)}&setup=1`} className="inline-flex items-center gap-1.5 rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100">
          <b>{c.code}</b> Finish setup <i className="ri-arrow-right-s-line" aria-hidden="true" /></Link></li>)}</ul>
    </section> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    {!course ? (courses || error ? null : <section className="rounded-2xl border border-background-200 bg-background-50 p-5 shadow-sm"><LoadingState variant="table" rows={6} columns={6} label="Loading the calendars" /></section>) : <div className={kind === "master" ? "grid items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]" : ""}>
    {/* MASTER-CALENDARS-ONE-PAGE (owner, 2026-12-04: "in place of these 8 menu items one Master calendars; first column the calendar name,
        which combines master and weekly"): the four calendars of the course in one column; the chosen one shows its week, then its units. */}
    {/* // rule-policy: technical master-calendars-one-page 2026-12-04 owner (MASTER-CALENDARS-ONE-PAGE): one page for the four master calendars; no configurable value. */}
    {kind === "master" ? <nav aria-label="Calendars" className="rounded-2xl border border-background-200 bg-background-50 p-1.5 shadow-sm" data-testid="master-calendar-names">
      {[...CALENDARS, { ...UNITS_PREREQ, label: unitsLabel }].map((c) => { const on = unitsTab ? c.load === "units-prereq" : c.load === load;
        return <button key={c.load} type="button" aria-current={on ? "page" : undefined} onClick={() => setParams((p) => { p.set("load", c.load); return p; }, { replace: true })}
          className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm ${on ? "bg-primary-50 font-semibold text-primary-700 shadow-[inset_3px_0_0_var(--tw-shadow-color)] shadow-primary-600" : "font-medium text-foreground-800 hover:bg-background-100"}`}>
          {/* // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): shows the hours text once; no configurable value. */}
          {c.label}{c.hours ? <span className="text-xs font-medium text-foreground-500">{c.hours}</span> : null}</button>; })}
    </nav> : null}
    <section className="min-w-0 rounded-2xl border border-background-200 bg-background-50 p-5 shadow-sm">
      {kind === "master" ? <h2 className="mb-4 font-heading text-lg font-bold text-foreground-950">{calName}</h2> : null}
      {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): the weekly timetable on the VoE and PreReq master calendars; no configurable value. */}
      {/* // rule-policy: technical weekly-calendars 2026-12-03 owner (WEEKLY-CALENDARS): the weekly timetable of each master calendar on its own page; no configurable value. */}
      {unitsTab ? <UnitsPrereqTab key={course.id + ":units-prereq"} course={course} />
        : kind === "master"
        ? <div className="space-y-4"><WeeklyHoursPanel key={course.id + ":hours:" + load} courseId={course.id} side={load} />
          {load === "coe" ? <MasterTimetableTab key={course.id + ":coe"} courseId={course.id} courseCode={course.code} /> : <VoeTab key={course.id + ":voe"} course={course} canEdit={canEdit} />}</div>
        : null}
    </section></div>}
  </div>;
}

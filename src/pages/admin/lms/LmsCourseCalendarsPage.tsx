import LoadingState from "@/components/ui/LoadingState";
import InheritsFrom from "@/pages/admin/lms/InheritsFrom";
import PrereqCalendarEditor from "@/pages/admin/lms/PrereqCalendarEditor";
import { useEffect, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { loadIntakeLoads, rto, type CourseDetail, type RtoCourse, type StudyLoad } from "@/pages/admin/lib/rto";
import WeeklyClassesPanel from "./WeeklyClassesPanel";
import MasterTimetableTab from "./MasterTimetableTab";
import MasterClassesSection from "./MasterClassesSection";
import { VoeTab } from "./VoeCalendarEditor";
import { DailyTimetableTab } from "./CourseWeeklyTimetable";
import UnitsPrereqTab from "./UnitsPrereqTab";
import { useImportAllowed } from "@/lib/axcelerateImport";

/**
 * LMS › Master calendar and LMS › Weekly calendar (owner 2026-11-28: "separate screens under Courses in the main menu, not inside the
 * course view"). Pick a course and CoE or VoE: the Master calendar shows the course's cycles and unit dates (its intakes and batches
 * follow it; editable here); the Weekly calendar shows the week of the course's open intakes (days, times, rooms, trainers).
 * ?course=<id> (and ?load=coe|voe) opens a course directly.
 */
const CALENDARS = [{ load: "coe", label: "CoE", hours: 20 }, { load: "voe", label: "VoE", hours: 40 }, { load: "coe-prereq", label: "CoE PreReq", hours: 20 }, { load: "voe-prereq", label: "VoE PreReq", hours: 40 }];
// UNITS-PREREQ-TAB (owner 2026-12-12): the fifth entry, shown only for a course with prerequisite units.
const UNITS_PREREQ = { load: "units-prereq", label: "Units + PreReq", hours: null as number | null };

export default function LmsCourseCalendarsPage({ kind }: { kind: "master" | "weekly" | "classes" }) {
  const [params, setParams] = useSearchParams();
  const [courses, setCourses] = useState<RtoCourse[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState("");
  const courseId = params.get("course") ?? "";
  const loadParam = params.get("load");
  const [detail, setDetail] = useState<CourseDetail | null>(null);
  const [loads, setLoads] = useState<Record<string, StudyLoad> | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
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
    if (!courseId || kind === "master" || kind === "weekly") { setDetail(null); return; }
    let live = true;
    Promise.all([rto<CourseDetail>("course_get", { courseId }), loadIntakeLoads(courseId).catch(() => ({} as Record<string, StudyLoad>))])
      .then(([d, l]) => { if (live) { setDetail(d); setLoads(l); } }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "The course could not be loaded."); });
    return () => { live = false; };
  }, [courseId, kind, reloadKey, dataVersion]);
  useEffect(() => {
    if (!courseId || kind !== "master") { setHasPrereq(false); return; }
    let live = true;
    void supabase.rpc("course_prereq_units", { p_course: courseId }).then(({ data }) => { if (live) setHasPrereq(((data as unknown[] | null) ?? []).length > 0); });
    return () => { live = false; };
  }, [courseId, kind, dataVersion]);
  // a new course or screen starts from the loading state; a reload after a change keeps the panel on screen
  useEffect(() => { setDetail(null); setLoads(null); }, [courseId, kind]);

  const course = courses?.find((c) => c.id === courseId) ?? null;
  // A course on the CRICOS register runs CoE intakes first; otherwise VoE.
  const load: "coe" | "voe" = loadParam === "coe" || loadParam === "voe" ? loadParam : course?.cricos ? "coe" : "voe";
  // MENU-REARRANGE / PREREQ-MASTER-CALENDARS (owner, 2026-12-01): Calendars › Master CoE, VoE, CoE PreReq and VoE PreReq calendars.
  // PREREQ-BATCH-PAGES (owner, 2026-12-01): Cohort / Intake › CoE / VoE PreReq batches are the batch pages with load=coe-prereq / voe-prereq.
  const prereq: "coe" | "voe" | null = loadParam === "coe-prereq" || loadParam === "voe-prereq" ? (loadParam.slice(0, 3) as "coe" | "voe") : null;
  // CALENDAR-SWITCH-GONE (owner, 2026-12-01): the menu chooses the calendar (Master CoE / VoE / CoE PreReq / VoE PreReq, CoE / VoE batches);
  // the page has no CoE / VoE switch of its own.
  const unitsTab = kind === "master" && loadParam === "units-prereq" && hasPrereq;
  const calName = unitsTab ? "Units + PreReq" : `${(prereq ?? load) === "voe" ? "VoE" : "CoE"}${prereq ? " PreReq" : ""}`;
  const title = kind === "master" ? "Master calendars" : kind === "classes" ? `${calName} batches` : `Weekly ${calName} calendar`;

  return <div className="mx-auto max-w-[1500px] space-y-5 pb-12">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-heading text-2xl font-bold text-foreground-950">{title}</h1>
        <p className="text-sm text-foreground-500">{kind === "master"
          ? "Pick a course, then a calendar: its week of classes first, then its units and dates. The course's intakes and batches follow them."
          : kind === "classes" ? "Each course's CoE and VoE Regular batch week: kind, room, trainer and times for every day, booked together."
          : "The course's week of sessions: any sessions on any day, each with its own times, kind, room and trainer. Only the week's hours count (CoE 20 h a week, VoE 40 h at most); there is no limit on hours a day. Every unit of the master calendar is laid out from it."}</p>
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
      {[...CALENDARS, ...(hasPrereq ? [UNITS_PREREQ] : [])].map((c) => { const on = unitsTab ? c.load === "units-prereq" : c.load === (prereq ? `${prereq}-prereq` : load);
        return <button key={c.load} type="button" aria-current={on ? "page" : undefined} onClick={() => setParams((p) => { p.set("load", c.load); return p; }, { replace: true })}
          className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm ${on ? "bg-primary-50 font-semibold text-primary-700 shadow-[inset_3px_0_0_var(--tw-shadow-color)] shadow-primary-600" : "font-medium text-foreground-800 hover:bg-background-100"}`}>
          {c.label}{c.hours ? <span className="text-xs font-medium text-foreground-500">{c.hours} h</span> : null}</button>; })}
    </nav> : null}
    <section className="min-w-0 rounded-2xl border border-background-200 bg-background-50 p-5 shadow-sm">
      {kind === "master" ? <h2 className="mb-4 font-heading text-lg font-bold text-foreground-950">{calName}</h2> : null}
      {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): the weekly timetable on the VoE and PreReq master calendars; no configurable value. */}
      {/* // rule-policy: technical weekly-calendars 2026-12-03 owner (WEEKLY-CALENDARS): the weekly timetable of each master calendar on its own page; no configurable value. */}
      {kind === "weekly" ? <MasterClassesSection key={course.id + ":wk:" + (prereq ?? load)} courseId={course.id} calendar={prereq ? (prereq === "coe" ? "coe_prereq" : "voe_prereq") : load} weekOnly />
        : unitsTab ? <UnitsPrereqTab key={course.id + ":units-prereq"} course={course} />
        : kind === "master" && prereq ? <div className="space-y-4"><MasterClassesSection key={course.id + ":mc:" + prereq} courseId={course.id} calendar={prereq === "coe" ? "coe_prereq" : "voe_prereq"} />
        <PrereqCalendarEditor key={course.id + ":" + prereq} course={course} calendar={prereq} inline mode="calendar" /></div>
        : kind === "classes" && prereq ? <PrereqCalendarEditor key={course.id + ":b:" + prereq} course={course} calendar={prereq} inline mode="batch" />
        : kind === "master"
        ? (load === "coe" ? <MasterTimetableTab key={course.id + ":coe"} courseId={course.id} courseCode={course.code} />
          : <div className="space-y-4"><MasterClassesSection key={course.id + ":wk:voe"} courseId={course.id} calendar="voe" weekOnly /><VoeTab key={course.id + ":voe"} course={course} canEdit={canEdit} /></div>)
        : kind === "classes" ? (!detail || !loads ? (error ? null : <LoadingState variant="table" rows={5} columns={6} label="Loading the classes" />)
          : <div className="space-y-3"><InheritsFrom courseId={course.id} calendar={load} /><WeeklyClassesPanel key={course.id + ":" + load} course={course} detail={detail} loads={loads} load={load} canEdit={canEdit} onChanged={() => setReloadKey((k) => k + 1)} /></div>)
        : detail ? <DailyTimetableTab key={course.id + ":" + load} courseId={course.id} intakes={detail.intakes} canEdit={canEdit} load={load} />
          : error ? null : <LoadingState variant="table" rows={5} columns={6} label="Loading the timetable" />}
    </section></div>}
  </div>;
}

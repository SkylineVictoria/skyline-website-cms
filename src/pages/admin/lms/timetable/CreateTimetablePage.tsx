// Create timetable (LMS › Timetable › Create timetable): choose the course and its study load (VoE / CoE), then the one timetable form
// (ClassWeekSetup: the week, room, trainer, seats, Create classes) on the course's ongoing intake of that load (CONTINUOUS-ENROLMENT 6 F2:
// no intake to pick). Unit dates come from the master calendar; a course is offered for each study load that has one (6.4).
import { useEffect, useMemo, useState } from "react";
import { splitBySetup } from "@/pages/admin/lms/setupGate";
import UnfinishedSetup from "@/pages/admin/lms/UnfinishedSetup";
import { Link, useSearchParams } from "react-router-dom";
import { Card, PageHeader, Select } from "@/pages/admin/components/ui";
import ClassWeekSetup from "@/pages/admin/components/rto/ClassWeekSetup";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, shortDate, sortIntakes, todayIso, type RtoCourse, type RtoIntake } from "@/pages/admin/lib/rto";

export default function CreateTimetablePage() {
  const [params, setParams] = useSearchParams();
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [unfinished, setUnfinished] = useState<RtoCourse[]>([]);
  const [intakes, setIntakes] = useState<RtoIntake[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [courseId, setCourseId] = useState(params.get("course") ?? "");
  const [intakeId, setIntakeId] = useState(params.get("intake") ?? "");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    // CONTINUOUS-ENROLMENT 6.4: every course with a VoE or CoE master calendar gets its ongoing intake of that load first (RTO Managers
    // and Admins; nothing for other staff), so both study loads can be timetabled before a student of that load enrols.
    void Promise.resolve(supabase.rpc("course_timetable_intakes")).then(() => Promise.all([rto<RtoCourse[]>("course_list"), rto<RtoIntake[]>("intake_list"), rto<{ rtoManager: boolean }>("me")]))
      .then(async ([all, i, me]) => { const { finished: c, unfinished: u } = await splitBySetup(all); setCourses(c); setUnfinished(u); setIntakes(i); setCanEdit(Boolean(me.rtoManager)); })
      .catch((e) => setError(e instanceof Error ? e.message : "The page did not load."));
  }, []);

  // rule-policy: technical continuous-enrolment-6-4 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.4): only courses with an open ongoing intake are offered; fixed, no configurable value.
  const withIntakes = useMemo(() => courses.filter((c) => intakes.some((i) => i.courseId === c.id && i.ongoing && i.status !== "closed")), [courses, intakes]);
  const course = withIntakes.find((c) => c.id === courseId) ?? (intakeId ? withIntakes.find((c) => c.id === intakes.find((i) => i.id === intakeId)?.courseId) : null) ?? withIntakes[0] ?? null;
  // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): the timetable is set on the course's ongoing intake of each study load; fixed, no configurable value.
  const courseIntakes = useMemo(() => sortIntakes(intakes.filter((i) => i.courseId === course?.id && i.ongoing && i.status !== "closed")), [intakes, course?.id]);
  const intake = courseIntakes.find((i) => i.id === intakeId) ?? courseIntakes[0] ?? null;
  const pick = (next: { course?: string; intake?: string }) => {
    const c = next.course ?? course?.id ?? ""; const i = next.course ? "" : next.intake ?? "";
    setCourseId(c); setIntakeId(i); setSaved(false); setParams(i ? { course: c, intake: i } : c ? { course: c } : {}, { replace: true });
  };
  const step = "flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-500 text-sm font-bold text-background-50";

  return (
    <div className="mx-auto max-w-6xl pb-10">
      <PageHeader title="Create timetable" description="Choose the course and VoE or CoE, choose the week, press Create classes. Unit dates come from the master calendar." />
      <UnfinishedSetup courses={unfinished} />
      {error ? <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      <Card className="mb-4">
        <div className="flex items-start gap-3"><span className={step}>1</span>
          <div className="min-w-0 flex-1"><h2 className="font-heading text-lg font-semibold text-foreground-950">Course and study load</h2>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Course
                <Select className="mt-1" value={course?.id ?? ""} onChange={(e) => pick({ course: e.target.value })}>
                  {withIntakes.length ? withIntakes.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>) : <option value="">No course has a master calendar yet</option>}
                </Select></label>
              <label className="text-sm font-medium">Study load
                <Select className="mt-1" value={intake?.id ?? ""} onChange={(e) => pick({ intake: e.target.value })}>
                  {courseIntakes.length ? courseIntakes.map((i) => <option key={i.id} value={i.id}>{i.studyLoad === "coe" ? "CoE (international)" : "VoE"}</option>) : <option value="">No VoE or CoE master calendar</option>}
                </Select></label>
            </div>
            {!withIntakes.length ? <p className="mt-2 text-sm text-foreground-600">No course runs yet: a course gets its VoE / CoE timetable once it has a master calendar (<Link className="font-semibold text-primary-700 hover:underline" to="/admin/lms/master-calendar">Course calendar</Link>).</p> : null}
          </div></div>
      </Card>
      {intake ? <Card>
        <div className="flex items-start gap-3"><span className={step}>2</span>
          <div className="min-w-0 flex-1"><h2 className="mb-1 font-heading text-lg font-semibold text-foreground-950">The week and the classes</h2>
            <ClassWeekSetup key={intake.id} intakeId={intake.id} courseId={intake.courseId} canEdit={canEdit}
              onSaved={() => { setSaved(true); void rto<RtoIntake[]>("intake_list").then(setIntakes).catch(() => undefined); }} />
            {saved ? <p className="mt-2 flex flex-wrap gap-3 text-sm">
              <Link className="font-semibold text-primary-700 hover:underline" to="/admin/lms/timetable">Open the calendar</Link>
              <Link className="font-semibold text-primary-700 hover:underline" to="/admin/lms/unit-batches">Open the unit batches</Link></p> : null}
          </div></div>
      </Card> : null}
    </div>
  );
}

import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { generateClassSessions, intakeDefaultName, LOAD_HOURS, rto, rtoFlow, setIntakeLoad, type CourseDetail, type IntakeDetail, type StudyLoad } from "@/pages/admin/lib/rto";
import { WeeklyClassBooking, type DraftWeek } from "@/pages/admin/components/rto/WeeklyClassBooking";

const shortDate = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

/** How CoE and VoE are told apart on this screen (owner, 2026-11-30: "make sure CoE and VoE are properly differentiated"). */
const LOOK: Record<StudyLoad, { name: string; who: string; box: string; chip: string }> = {
  coe: { name: "CoE regular batch", who: "Student visa (CRICOS) cohort", box: "border-primary-200 bg-primary-50", chip: "bg-primary-600 text-white" },
  voe: { name: "VoE regular batch", who: "Domestic / non-visa cohort", box: "border-sky-200 bg-sky-50", chip: "bg-sky-700 text-white" },
};

/**
 * Setup › Weekly class times (owner, 2026-11-30): the course setup's daily timetable screen for one course and CoE or VoE.
 * The course's open cohort of that kind is booked in place; when there is none yet, the week is set up here from the master
 * calendar's start date and booking it creates the cohort with its week and dated classes.
 */
export default function WeeklyClassesPanel({ course, detail, loads, load, canEdit, onChanged }: {
  course: { id: string; code: string }; detail: CourseDetail; loads: Record<string, StudyLoad>; load: StudyLoad; canEdit: boolean; onChanged: () => void;
}) {
  const cohort = detail.intakes.find(i => i.status !== "closed" && (loads[i.id] ?? "coe") === load) ?? null;
  const [start, setStart] = useState<string | null | undefined>(undefined);
  const look = LOOK[load];

  // The master calendar's start date (CoE or VoE) is where a new cohort starts.
  useEffect(() => {
    if (cohort) return;
    let live = true;
    setStart(undefined);
    void supabase.rpc(load === "coe" ? "rto_master_timetable" : "rto_voe_calendar", { p_action: "get", p_data: { courseId: course.id } })
      .then(({ data }) => { if (live) setStart((data as { saved?: boolean; startDate?: string | null } | null)?.startDate ?? null); });
    return () => { live = false; };
  }, [course.id, load, cohort]);

  /** Booking the week with no cohort yet: the cohort is created, then its week booked and its dated classes made. */
  const create = async (week: DraftWeek) => {
    if (!start) return;
    // Only the course wizard creates a cohort (20261121160000): the same steps as its Finish, under its lock; nothing is left behind on failure.
    const lock = await supabase.rpc("rto_wizard_session", { p_action: "acquire", p_data: { courseId: course.id } });
    const held = lock.data as { ok?: boolean; lockedBy?: string } | null;
    if (!lock.error && held && !held.ok) throw new Error(`${held.lockedBy ?? "Another manager"} has this course's setup open. Try again when they finish.`);
    const discard = () => supabase.rpc("rto_intake_wizard", { p_action: "discard", p_data: { courseId: course.id } });
    try {
      await discard();
      const names = detail.intakes.map(i => i.customName || i.name);
      const out = await rto<IntakeDetail>("intake_save", { courseId: course.id, startDate: start, status: "open", generate: true, wizard: true, campus: detail.course.campus ?? "", name: intakeDefaultName(course.code, load, start, names) });
      if (load === "voe") await setIntakeLoad(out.intake.id, "voe");
      const setup = await rtoFlow<IntakeDetail & { batchId: string }>("batch_setup", { batchId: null, intakeId: out.intake.id, sessions: week.sessions, capacity: week.capacity, trainerIds: week.trainerIds });
      await generateClassSessions(setup.batchId);
      const fin = await supabase.rpc("rto_intake_wizard", { p_action: "finish", p_data: { courseId: course.id } });
      if (fin.error) throw new Error(fin.error.message);
    } catch (e) {
      await discard();
      throw new Error(`The ${load === "coe" ? "CoE" : "VoE"} cohort was not created: ${e instanceof Error ? e.message : "error"} Nothing was saved; change the week and book again.`);
    } finally {
      await supabase.rpc("rto_wizard_session", { p_action: "release", p_data: { courseId: course.id } }).then(() => undefined, () => undefined);
    }
    // INTAKE-ON-ONBOARD (owner, 2026-12-01): the week is booked: the course's intake for it (Regular, Prerequisite, Catch-up batches).
    // The booked week is kept if this fails; the intake can be created on Cohort / Intake.
    const ob = await supabase.rpc("intake_onboard", { p_course: course.id });
    onChanged();
    // INTAKES-ONLY-AFTER-SETUP (owner 2026-12-01): until the whole setup is finished no intake is made (55000); the week stays booked.
    if (ob.error && ob.error.code !== "55000") throw new Error(`The week is booked, but the batches were not created: ${ob.error.message} Create them on Cohorts.`);
  };

  const header = <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3 ${look.box}`}>
    <span className={`rounded-md px-2.5 py-1 text-sm font-bold ${look.chip}`}>{load === "coe" ? "CoE" : "VoE"}</span>
    <span className="font-heading text-lg font-bold text-foreground-950">{look.name} · {course.code}</span>
    <span className="text-sm text-foreground-700">{look.who} · {LOAD_HOURS[load]} h a week</span>
    <span className="ml-auto text-sm text-foreground-700">{cohort ? <>Cohort <b>{cohort.customName || cohort.name}</b> · starts {shortDate(cohort.startDate)}</>
      : start ? <>New cohort · starts {shortDate(start)}</> : null}</span>
  </div>;

  if (cohort) return <div className="space-y-4">{header}
    <WeeklyClassBooking key={cohort.id} intakeId={cohort.id} courseId={course.id} load={load} canEdit={canEdit} onSaved={onChanged} />
  </div>;
  if (start === undefined) return <div className="space-y-4">{header}<LoadingState variant="table" rows={5} columns={6} label="Loading the weekly classes" /></div>;
  if (!start) return <div className="space-y-4">{header}
    <div className="rounded-xl border border-background-200 bg-background-100/60 px-5 py-6 text-center">
      <p className="font-semibold text-foreground-900">Set the {load === "coe" ? "CoE" : "VoE"} master calendar first</p>
      <p className="mt-1 text-sm text-foreground-600">The weekly classes start on the {load === "coe" ? "CoE" : "VoE"} calendar's start date. Pick that date, then come back to book the week.</p>
      <Link to={`/admin/lms/master-calendar?course=${encodeURIComponent(course.id)}&load=${load}`} className="mt-4 inline-flex rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">
        Open the {load === "coe" ? "CoE" : "VoE"} master calendar</Link>
    </div>
  </div>;
  return <div className="space-y-4">{header}
    <WeeklyClassBooking key={`${course.id}-${load}-${start}`} intakeId={null} courseId={course.id} load={load} canEdit={canEdit}
      saveLabel={`Book the week and create the ${load === "coe" ? "CoE" : "VoE"} cohort`} draft={{ startDate: start, onDraft: create }} />
  </div>;
}

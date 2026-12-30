// COURSE-TRAINERS (owner, 2026-12-08): the courses a staff member teaches, on their HR profile, as the same course checklist as
// onboarding (EASY-PICK 2026-12-09: always open, each tick saves).
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and staff_courses_set; no configurable value.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import FoldCard from "@/components/hr/FoldCard";
import { Button, Card } from "@/pages/admin/components/ui";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { staffCoursesGet, useHeldQualifications, heldStatusText, staffCoursesSet, forgetCourseTrainers, hoursText, trainersWeekHours, trainerWorkloadSet, type CtSource, type StaffCourse, type WeekHours } from "@/pages/admin/lib/courseTrainers";
import { CoursesMultiSelect } from "@/pages/admin/lib/courseTrainersUi";

// rule-policy: technical course-source 2026-12-21 owner (COURSE-SOURCE): labels for course_trainers.source; display only, no configurable value.
const SOURCE_LABEL: Record<CtSource, string> = { onboarding: "From their documents", skyline: "By the system (classes taught)", axcelerate: "From aXcelerate", manual: "Added by HR" };
const SOURCE_TONE: Record<CtSource, string> = { onboarding: "bg-background-200 text-foreground-800", skyline: "bg-background-200 text-foreground-800", axcelerate: "bg-background-200 text-foreground-800", manual: "bg-background-100 text-foreground-700" };

export default function StaffCoursesCard({ profileId, onSaved, folded = false }: { profileId: string; onSaved?: (message: string) => void; /** Closed, with one line that says what they teach (HR-PEOPLE-CLEAR). */ folded?: boolean }) {
  const [rows, setRows] = useState<StaffCourse[] | null>(null);
  const [error, setError] = useState("");
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    staffCoursesGet(profileId).then((r) => { setRows(r); setError(""); })
      .catch((e) => { setRows([]); setError(e instanceof Error ? e.message : "The courses could not be read."); });
  }, [profileId]);
  useEffect(() => { load(); }, [load]);
  const held = useHeldQualifications(profileId, rows);
  // AUTO-TRAINER (owner, 2026-12-08): the most teaching hours a week (trainer_workload_set) and this week's hours; automatic trainer
  // swaps never go over it. No row = 38 h.
  // rule-policy: technical auto-trainer 2026-12-08 owner (AUTO-TRAINER): the limit is stored per trainer (0-60, checked by the database).
  const [week, setWeek] = useState<WeekHours | null>(null);
  const [maxDraft, setMaxDraft] = useState("");
  const [savingMax, setSavingMax] = useState(false);
  useEffect(() => {
    trainersWeekHours([profileId]).then((r) => { setWeek(r[0] ?? null); setMaxDraft(r[0] ? String(r[0].maxHours) : ""); }).catch(() => setWeek(null));
  }, [profileId]);
  const saveMax = async () => {
    const n = Number(maxDraft);
    if (!maxDraft.trim() || !Number.isFinite(n) || n < 0 || n > 60) { setError("Teaching hours per week must be between 0 and 60."); return; }
    setSavingMax(true); setError("");
    try { const r = await trainerWorkloadSet(profileId, n); setWeek(r); setMaxDraft(String(r.maxHours)); forgetCourseTrainers(); onSaved?.("Teaching hours per week saved."); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setSavingMax(false); }
  };

  // EASY-PICK (owner 2026-12-09: "Allow me to course to trainor and trainor to course selection easy"): the course list is always open;
  // each tick saves at once (staff_courses_set, source manual): ticked = confirmed, unticked = removed. Suggested courses (from class
  // history) are not ticked yet and carry a Suggested tag: tick to confirm.
  useEffect(() => { rto<RtoCourse[]>("course_list").then(setCourses).catch(() => setCourses([])); }, []);
  const save = async (ids: string[]) => {
    setBusy(true); setError("");
    try { setRows(await staffCoursesSet(profileId, ids, "manual")); forgetCourseTrainers(); onSaved?.("The courses they teach were saved."); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };

  const live = (rows ?? []).filter((r) => r.status !== "removed");
  const confirmed = live.filter((r) => r.status === "confirmed").map((r) => r.courseId);
  const codes = live.filter((r) => r.status === "confirmed").map((r) => r.code), more = codes.length > 4 ? ` and ${codes.length - 4} more` : "";
  const summary = rows === null ? "Loading…" : `${codes.length ? `Teaches ${codes.slice(0, 4).join(", ")}${more}` : "No courses yet"}${week ? `. Up to ${week.maxHours} hours a week` : ""}`;
  const body = <div data-testid="employee-courses">
    {folded ? null : <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold text-foreground-950">Courses</h2>
    </div>}
    {error ? <p role="alert" className="mb-2 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-700">{error}</p> : null}
    <div className="mb-3 flex flex-wrap items-end gap-2 rounded-md border border-background-200 bg-background-50 px-3 py-2" data-testid="employee-workload">
      <label className="text-sm font-semibold text-foreground-800">Teaching hours per week
        <input type="number" inputMode="decimal" min={0} max={60} step={0.5} value={maxDraft} onChange={(e) => setMaxDraft(e.target.value)} disabled={savingMax || week === null}
          className="mt-1 block w-28 rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm font-normal" data-testid="employee-workload-hours" /></label>
      <Button size="sm" variant="outline" disabled={savingMax || week === null || maxDraft === String(week?.maxHours ?? "")} onClick={() => void saveMax()} data-testid="employee-workload-save">{savingMax ? "Saving…" : "Save"}</Button>
      <span className={`text-xs ${week && week.weekHours > week.maxHours ? "font-semibold text-primary-800" : "text-foreground-600"}`} data-testid="employee-workload-week">
        {week ? `This week: ${hoursText(week).replace(" / ", " of ")}${week.isDefault ? " (default limit)" : ""}` : "Loading…"}</span>
    </div>
    {rows === null ? <p className="text-sm text-foreground-500">Loading…</p> : <>
      {!confirmed.length ? <p className="mb-2 text-sm font-semibold text-primary-800" data-testid="employee-courses-none">{brandText("No Skyline courses linked yet. They can still be made active; tick a course here when they will teach it.")}</p>
        : <p className="mb-2 text-sm text-foreground-600">Tick the courses they teach; each tick saves at once.{busy ? " Saving…" : ""}</p>}
      <CoursesMultiSelect courses={courses} value={confirmed} onChange={(ids) => void save(ids)} disabled={busy}
        suggested={live.filter((r) => r.status === "suggested").map((r) => r.courseId)} emptyNote="None ticked" />
      {/* // rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA, "check against tsa and add all which he has"): every code on their documents with training.gov.au's title and status; display only, no configurable value. */}
      {held && (held.held?.length || held.tae) ? <div className="mt-3 rounded-lg border border-background-200 bg-background-50 p-3" data-testid="employee-held-qualifications">
        <p className="text-sm font-semibold text-foreground-900">What they hold (from their certificates, checked on training.gov.au)</p>
        <p className="mt-0.5 text-xs text-foreground-600">{held.tae ? <>TAE: <b>{held.tae}</b>. </> : "No TAE found yet. "}{brandText("They do not need a Skyline course to be active; a Skyline course with one of these codes is linked to them automatically.")}</p>
        {/* // rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA, "Show properly which cources and which unitw"): qualifications and units as two open tables; display only, no configurable value. */}
        {([["Courses / qualifications", true], ["Units", false]] as const).map(([label, isQual]) => {
          const list = (held.held ?? []).filter((h) => h.qualification === isQual);
          return list.length ? <div key={label} className="mt-3" data-testid={`employee-held-${isQual ? "quals" : "units"}`}>
            <p className="mb-1 text-xs font-medium text-foreground-600">{label} ({list.length})</p>
            <div className="overflow-x-auto rounded-md border border-background-200 bg-background-50">
              <table className="w-full text-left text-xs">
                <thead className="bg-background-100 text-foreground-600"><tr><th className="px-2 py-1.5">Code</th><th className="px-2 py-1.5">Name</th><th className="px-2 py-1.5">training.gov.au</th></tr></thead>
                <tbody>{list.map((h) => {
                  const q = held.qualifications.find((x) => x.code === h.code);
                  return <tr key={h.code} className="border-t border-background-100" data-testid={`employee-held-${h.code}`}>
                    <td className="whitespace-nowrap px-2 py-1.5 font-semibold text-foreground-900">{h.code}</td>
                    <td className="px-2 py-1.5 text-foreground-800">{h.title ?? q?.courseTitle ?? ""}{q?.linked === "confirmed" ? <span className="ml-2 rounded-full bg-background-200 px-2 py-0.5 text-2xs font-semibold text-foreground-800">{brandText("Skyline course linked")}</span> : null}</td>
                    {/* // rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): status labels from training.gov.au; display only, no configurable value. */}
                    <td className="px-2 py-1.5"><span className={`rounded-full px-2 py-0.5 text-2xs font-semibold ${h.found === false ? "bg-primary-50 text-primary-700" : /current/i.test(h.status ?? "") ? "bg-background-200 text-foreground-800" : h.found ? "bg-primary-100 text-primary-900" : "bg-background-100 text-foreground-600"}`}>{heldStatusText(h)}</span></td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
          </div> : null;
        })}
      </div> : null}
      {/* // rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): the trainer matrix checked against each course's core units from training.gov.au; display only, no configurable value. */}
      {held?.matrixUnits ? <div className="mt-3 rounded-lg border border-background-200 bg-background-50 p-3" data-testid="employee-matrix">
        <p className="text-xs font-medium text-foreground-600">Trainer matrix check</p>
        <p className="mt-0.5 text-xs text-foreground-600">{held.matrixUnits} unit code{held.matrixUnits === 1 ? "" : "s"} in their trainer matrix, checked against each course&apos;s core units from training.gov.au (with the units on their certificates). A course is added when every core unit is covered.</p>
        {held.matrix?.length ? <ul className="mt-2 space-y-1.5">
          {held.matrix.map((m) => {
            const missing = m.missing ?? [];
            const covered = m.core - missing.length;
            // rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): link state labels; display only, no configurable value.
            const tag = m.linked === "confirmed" ? ["Linked", "bg-background-200 text-foreground-800"] : m.linked === "removed" ? ["Taken off by HR", "bg-primary-50 text-primary-700"]
              : missing.length ? [`${missing.length} core unit${missing.length === 1 ? "" : "s"} missing`, "bg-primary-100 text-primary-900"] : ["Covered", "bg-background-200 text-foreground-800"];
            return <li key={m.courseId} className="text-sm" data-testid={`employee-matrix-${m.code}`}>
              <span className="flex flex-wrap items-center gap-2"><b className="text-foreground-900">{m.code}</b><span className="text-foreground-700">{m.title}</span>
                <span className="text-xs text-foreground-600">{covered} / {m.core} core units</span>
                <span className={`rounded-full px-2 py-0.5 text-2xs font-semibold ${tag[1]}`}>{tag[0]}</span></span>
              {missing.length ? <span className="block text-xs text-foreground-600">Missing: {missing.join(", ")}</span> : null}
            </li>;
          })}
        </ul> : <p className="mt-1 text-xs text-foreground-600">{brandText("None of the units in the matrix is a core unit of a Skyline course.")}</p>}
      </div> : null}
      {/* // rule-policy: technical course-source 2026-12-21 owner (COURSE-SOURCE, "show which cources are taken by documents also by system"): where each course came from; display only, no configurable value. */}
      {rows.some((r) => r.status === "confirmed") ? <ul className="mt-3 space-y-1.5" data-testid="employee-course-sources">
        <li className="text-xs font-medium text-foreground-600">Where each course came from</li>
        {/* // rule-policy: technical course-source 2026-12-21 owner (COURSE-SOURCE): lists the confirmed courses with their source; display only, no configurable value. */}
        {rows.filter((r) => r.status === "confirmed").map((r) => <li key={r.courseId} className="flex flex-wrap items-center gap-2 text-sm">
          <b className="text-foreground-900">{r.code}</b><span className="text-foreground-700">{r.title}</span>
          <span className={`rounded-full px-2 py-0.5 text-2xs font-semibold ${SOURCE_TONE[r.source]}`} data-testid={`course-source-${r.source}`}>{SOURCE_LABEL[r.source]}</span>
        </li>)}
      </ul> : null}
    </>}
  </div>;
  return folded ? <FoldCard title="Courses" summary={summary} testId="employee-courses-card">{body}</FoldCard> : <Card className="p-4">{body}</Card>;
}

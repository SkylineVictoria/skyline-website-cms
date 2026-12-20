// COURSE-TRAINERS (owner, 2026-12-08): the courses a staff member teaches, on their HR profile, as the same course checklist as
// onboarding (EASY-PICK 2026-12-09: always open, each tick saves).
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and staff_courses_set; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/pages/admin/components/ui";
import { NO_CERT_COURSES, staffCoursesGet, staffCoursesSet, forgetCourseTrainers, hoursText, trainersWeekHours, trainerWorkloadSet, type StaffCourse, type WeekHours } from "@/pages/admin/lib/courseTrainers";

export default function StaffCoursesCard({ profileId, onSaved }: { profileId: string; onSaved?: (message: string) => void }) {
  const [rows, setRows] = useState<StaffCourse[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    staffCoursesGet(profileId).then((r) => { setRows(r); setError(""); })
      .catch((e) => { setRows([]); setError(e instanceof Error ? e.message : "The courses could not be read."); });
  }, [profileId]);
  useEffect(() => { load(); }, [load]);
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

  // TRAINER-TAE-REQUIRED (owner 2026-12-20: "trainor must be assigned course via tae"): the courses come only from the certificates the
  // trainer uploads (read automatically); HR sees them here and can take a wrong one off (staff_courses_set keeps or removes, never adds).
  // rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): courses come only from the trainer's certificates; no configurable value.
  const takeOff = async (courseId: string) => {
    setBusy(true); setError("");
    try {
      // rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): courses come only from certificates; no configurable value.
      const keep = (rows ?? []).filter((r) => r.status === "confirmed" && r.courseId !== courseId).map((r) => r.courseId);
      setRows(await staffCoursesSet(profileId, keep, "manual")); forgetCourseTrainers(); onSaved?.("The course was taken off.");
    }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };

  // rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): courses come only from certificates; no configurable value.
  const confirmed = (rows ?? []).filter((r) => r.status === "confirmed");
  return <Card className="p-5"><div data-testid="employee-courses">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold text-foreground-950">Courses</h2>
    </div>
    {error ? <p role="alert" className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <div className="mb-3 flex flex-wrap items-end gap-2 rounded-md border border-background-200 bg-background-50 px-3 py-2" data-testid="employee-workload">
      <label className="text-sm font-semibold text-foreground-800">Teaching hours per week
        <input type="number" inputMode="decimal" min={0} max={60} step={0.5} value={maxDraft} onChange={(e) => setMaxDraft(e.target.value)} disabled={savingMax || week === null}
          className="mt-1 block w-28 rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm font-normal" data-testid="employee-workload-hours" /></label>
      <Button size="sm" variant="outline" disabled={savingMax || week === null || maxDraft === String(week?.maxHours ?? "")} onClick={() => void saveMax()} data-testid="employee-workload-save">{savingMax ? "Saving…" : "Save"}</Button>
      <span className={`text-xs ${week && week.weekHours > week.maxHours ? "font-semibold text-amber-800" : "text-foreground-600"}`} data-testid="employee-workload-week">
        {week ? `This week: ${hoursText(week).replace(" / ", " of ")}${week.isDefault ? " (default limit)" : ""}` : "Loading…"}</span>
    </div>
    {rows === null ? <p className="text-sm text-foreground-500">Loading…</p> : <>
      {!confirmed.length ? <p className="mb-2 text-sm font-semibold text-amber-800" data-testid="employee-courses-none">{NO_CERT_COURSES}</p>
        : <p className="mb-2 text-sm text-foreground-600">Read from the TAE and trade certificates they uploaded. Take a course off if it is wrong.{busy ? " Saving…" : ""}</p>}
      <ul className="space-y-1.5" data-testid="employee-courses-list">
        {confirmed.map((c) => <li key={c.courseId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-background-200 px-3 py-2 text-sm">
          <span className="min-w-0 text-foreground-900"><span className="font-semibold">{c.code}</span> {c.title}</span>
          <Button size="sm" variant="outline" icon="ri-close-line" disabled={busy} onClick={() => void takeOff(c.courseId)}>Take off</Button>
        </li>)}
      </ul>
    </>}
  </div></Card>;
}

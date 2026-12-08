// COURSE-TRAINERS (owner, 2026-12-08): the course's Trainers tab. Suggested (from class history) rows are confirmed or removed; one
// confirmed trainer is the main trainer (star); removed ones fold under "Removed" with Restore; Add trainer adds an active staff member as
// confirmed. The database checks every change (course_trainers_set) and the nightly refresh never undoes it.
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and course_trainers_set calls; no configurable value.
import { useCallback, useEffect, useState } from "react";
import MasterResourcesPanel from "@/pages/admin/lms/MasterResourcesPanel";
import LoadingState from "@/components/ui/LoadingState";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { rto, shortDate, type StaffOption } from "@/pages/admin/lib/rto";
import { courseTrainersList, courseTrainersSet, forgetCourseTrainers, hoursText, useTrainerHours, type CourseTrainer } from "@/pages/admin/lib/courseTrainers";
import { SourceBadge, SuggestedTag } from "@/pages/admin/lib/courseTrainersUi";

const btn = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";

// rule-policy: technical extras-tidy 2026-12-08 owner (EXTRAS-TIDY): the setup step hides the intro line; no configurable value.
export default function CourseTrainersTab({ courseId, canEdit, onChanged, compact = false }: { courseId: string; canEdit: boolean; onChanged?: () => void; /** EXTRAS-TIDY: no intro line (the setup step has its own hint). */ compact?: boolean }) {
  const [rows, setRows] = useState<CourseTrainer[] | null>(null);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [showRemoved, setShowRemoved] = useState(false);
  // AUTO-TRAINER (owner, 2026-12-08): this week's teaching hours of each trainer against their weekly limit.
  const hours = useTrainerHours((rows ?? []).filter((r) => r.status !== "removed").map((r) => r.staffId));

  const load = useCallback(() => {
    setError("");
    courseTrainersList(courseId).then(setRows).catch((e) => { setRows([]); setError(e instanceof Error ? e.message : "Trainers could not be read."); });
  }, [courseId]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useEffect(() => { if (canEdit) rto<StaffOption[]>("staff_list").then(setStaff).catch(() => setStaff([])); }, [canEdit]);

  const set = async (staffId: string, status: "confirmed" | "removed" | null, main: boolean | null = null) => {
    setBusy(staffId); setError("");
    try { setRows(await courseTrainersSet(courseId, staffId, status, main)); forgetCourseTrainers(courseId); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(""); }
  };

  if (rows === null) return <LoadingState variant="list" rows={4} label="Loading trainers" />;
  const live = rows.filter((r) => r.status !== "removed"), removed = rows.filter((r) => r.status === "removed");
  const listed = new Set(rows.map((r) => r.staffId));
  const toReview = live.filter((r) => r.status === "suggested").length;

  const row = (r: CourseTrainer) => <li key={r.staffId} data-testid="course-trainer-row" data-status={r.status}
    className={`rounded-xl border p-3 ${r.status === "suggested" ? "border-dashed border-amber-300 bg-amber-50/50" : r.status === "removed" ? "border-background-200 bg-background-50 opacity-80" : "border-background-200 bg-white"}`}>
    <div className="flex flex-wrap items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground-950">
          {r.isMain ? <i className="ri-star-fill text-amber-500" title="Main trainer" aria-label="Main trainer" /> : null}{r.name || "Trainer"}
          {r.staffStatus && r.staffStatus !== "active" ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold capitalize text-foreground-600">{r.staffStatus}</span> : null}
        </p>
        <p className="mt-0.5 text-xs text-foreground-600">{r.classesTaught} class{r.classesTaught === 1 ? "" : "es"} taught · last {r.lastTaught ? shortDate(r.lastTaught) : "never"}</p>
        {hours[r.staffId] ? <p className={`mt-0.5 text-xs ${hours[r.staffId].weekHours >= hours[r.staffId].maxHours ? "font-semibold text-amber-800" : "text-foreground-600"}`} data-testid="course-trainer-week">This week: {hoursText(hours[r.staffId])}</p> : null}
        <div className="mt-1 flex flex-wrap items-center gap-1.5"><SourceBadge source={r.source} />
          {r.status === "suggested" ? <><SuggestedTag /><span className="text-xs text-amber-900">Suggested from history</span></>
            : r.status === "confirmed" ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">Confirmed</span>
            : <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold text-foreground-600">Removed</span>}</div>
      </div>
      {canEdit ? <div className="flex flex-wrap gap-1.5">
        {r.status === "suggested" ? <>
          <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={!!busy} onClick={() => void set(r.staffId, "confirmed")}><i className="ri-check-line" aria-hidden="true" />Confirm</button>
          <button type="button" className={`${btn} border border-background-300 hover:bg-background-100`} disabled={!!busy} onClick={() => void set(r.staffId, "removed")}>Remove</button></>
          : r.status === "confirmed" ? <>
          <button type="button" aria-pressed={r.isMain} title={r.isMain ? "Main trainer (tap to unset)" : "Make main trainer"} className={`${btn} border ${r.isMain ? "border-amber-400 bg-amber-50 text-amber-900" : "border-background-300 hover:bg-background-100"}`}
            disabled={!!busy} onClick={() => void set(r.staffId, null, !r.isMain)}><i className={r.isMain ? "ri-star-fill text-amber-500" : "ri-star-line"} aria-hidden="true" />Main trainer</button>
          <button type="button" className={`${btn} border border-background-300 hover:bg-background-100`} disabled={!!busy} onClick={() => void set(r.staffId, "removed")}>Remove</button></>
          : <button type="button" className={`${btn} border border-background-300 hover:bg-background-100`} disabled={!!busy} onClick={() => void set(r.staffId, "confirmed")}><i className="ri-arrow-go-back-line" aria-hidden="true" />Restore</button>}
      </div> : null}
    </div>
  </li>;

  return <div className="space-y-3" data-testid="course-trainers">
    {compact ? (toReview ? <p className="text-xs font-semibold text-amber-900">{toReview} to review.</p> : null) : <p className="text-sm text-foreground-600">Trainers who teach this course (the whole course). Suggested ones come from aXcelerate and Skyline class history; confirm the right ones.{toReview ? <b className="text-amber-900"> {toReview} to review.</b> : null}</p>}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <MasterResourcesPanel courseId={courseId} kind="trainer" canEdit={canEdit} onChanged={() => { load(); onChanged?.(); }} />
    {canEdit ? <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <SearchableSelect aria-label="Add trainer" className="w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm sm:flex-1" value={adding} onChange={(e) => setAdding(e.target.value)} data-testid="course-trainer-add">
        <option value="">Add trainer…</option>
        {staff.filter((s) => !listed.has(s.id) || removed.some((r) => r.staffId === s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </SearchableSelect>
      <button type="button" className={`${btn} justify-center bg-primary-600 py-2 text-sm text-white hover:bg-primary-700`} disabled={!adding || !!busy}
        onClick={() => { const id = adding; setAdding(""); void set(id, "confirmed"); }}><i className="ri-add-line" aria-hidden="true" />Add trainer</button>
    </div> : null}
    {live.length ? <ul className="space-y-2">{live.map(row)}</ul>
      : <p className="rounded-xl border border-dashed border-background-300 px-3 py-6 text-center text-sm text-foreground-500">No trainers yet. Add one, or they appear here once classes have a trainer.</p>}
    {removed.length ? <div>
      <button type="button" aria-expanded={showRemoved} onClick={() => setShowRemoved((v) => !v)} className="flex items-center gap-1 text-sm font-semibold text-foreground-700">
        <i className={showRemoved ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />Removed ({removed.length})</button>
      {showRemoved ? <ul className="mt-2 space-y-2">{removed.map(row)}</ul> : null}
    </div> : null}
  </div>;
}

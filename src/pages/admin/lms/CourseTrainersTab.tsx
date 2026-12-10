// COURSE-TRAINERS (owner, 2026-12-08): the course's Trainers tab, one tick list of active staff (EASY-PICK 2026-12-09): tick = confirmed,
// untick = removed, Dismiss drops a suggestion (from class history); one confirmed trainer is the main trainer (star). The database checks every change (course_trainers_set) and the nightly refresh never undoes it.
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and course_trainers_set calls; no configurable value.
import { useCallback, useEffect, useState } from "react";
import MasterResourcesPanel from "@/pages/admin/lms/MasterResourcesPanel";
import LoadingState from "@/components/ui/LoadingState";
import CourseTrainersDrawer from "@/pages/admin/lms/CourseTrainersDrawer";
import { rto, shortDate, type StaffOption } from "@/pages/admin/lib/rto";
import { courseTrainersList, courseTrainersSet, forgetCourseTrainers, hoursText, useTrainerHours, type CourseTrainer } from "@/pages/admin/lib/courseTrainers";
import { SuggestedTag } from "@/pages/admin/lib/courseTrainersUi";
import { activeTrainers } from "@/pages/admin/lib/courseStaffChoice";

const btn = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";

// rule-policy: technical extras-tidy 2026-12-08 owner (EXTRAS-TIDY): the setup step hides the intro line; no configurable value.
export default function CourseTrainersTab({ courseId, canEdit, onChanged, compact = false }: { courseId: string; canEdit: boolean; onChanged?: () => void; /** EXTRAS-TIDY: no intro line (the setup step has its own hint). */ compact?: boolean }) {
  const [rows, setRows] = useState<CourseTrainer[] | null>(null);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // AUTO-TRAINER (owner, 2026-12-08): this week's teaching hours of each trainer against their weekly limit.
  const hours = useTrainerHours((rows ?? []).filter((r) => r.status !== "removed").map((r) => r.staffId));
  // ADD-TRAINERS-DRAWER: Add or remove trainers opens CourseTrainersDrawer (every active trainer, a tick links them).
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    setError("");
    courseTrainersList(courseId).then(setRows).catch((e) => { setRows([]); setError(e instanceof Error ? e.message : "Trainers could not be read."); });
  }, [courseId]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useEffect(() => { activeTrainers().then(setStaff).catch(() => setStaff([])); }, []);

  const set = async (staffId: string, status: "confirmed" | "removed" | null, main: boolean | null = null) => {
    // rule-policy: technical add-trainers-drawer 2026-12-10 owner (ADD-TRAINERS-DRAWER): a course keeps at least one active trainer; no configurable value.
    if (status === "removed" && (rows ?? []).filter((r) => r.status === "confirmed" && (!r.staffStatus || r.staffStatus === "active")).length <= 1 && (rows ?? []).some((r) => r.staffId === staffId && r.status === "confirmed")) {
      setError("A course needs at least one trainer: tick another trainer first, then untick this one."); return; }
    setBusy(staffId); setError("");
    try { setRows(await courseTrainersSet(courseId, staffId, status, main)); forgetCourseTrainers(courseId); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(""); }
  };

  if (rows === null) return <LoadingState variant="list" rows={4} label="Loading trainers" />;
  // COURSE-TRAINERS-LINKED (owner, 2026-12-10: "just show all active trainers who are allowed to come in this course; if a trainer doesn't
  // have the course he can't be shown here"): only active staff linked to this course (confirmed) are listed; untick removes the link.
  // Trainers are linked to a course from Resources > Trainers (Courses), or in course setup. Replaces EASY-PICK's list of every staff member.
  const active = new Map(staff.map((p) => [p.id, p]));
  const s = q.trim().toLowerCase();
  type Pick = { id: string; name: string; r: CourseTrainer };
  // rule-policy: technical course-trainers-linked 2026-12-10 owner (COURSE-TRAINERS-LINKED): display and existing actions; no configurable value.
  const people: Pick[] = rows.filter((r) => active.has(r.staffId) && (!r.staffStatus || r.staffStatus === "active") && r.status === "confirmed")
    .map((r) => ({ id: r.staffId, name: active.get(r.staffId)?.name || r.name || "Trainer", r }));
  const shown = people.filter((p) => !s || p.name.toLowerCase().includes(s))
    .sort((a, b) => Number(!!b.r.isMain) - Number(!!a.r.isMain) || a.name.localeCompare(b.name));
  // rule-policy: technical course-trainers-linked 2026-12-10 owner (COURSE-TRAINERS-LINKED): display and existing actions; no configurable value.
  const confirmedCount = people.filter((p) => p.r.status === "confirmed").length;

  const line = (p: Pick) => {
    const r = p.r, on = r?.status === "confirmed", h = hours[p.id];
    return <li key={p.id} data-testid="course-trainer-row" data-status={r?.status ?? "none"}
      className={`flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 ${r?.status === "suggested" ? "bg-amber-50/60" : "hover:bg-background-50"}`}>
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={on} disabled={!canEdit || !!busy} onChange={() => void set(p.id, on ? "removed" : "confirmed")} data-testid="course-trainer-tick" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground-950">{r?.isMain ? <i className="ri-star-fill text-amber-500" title="Main trainer" aria-label="Main trainer" /> : null}{p.name}
            {/* // rule-policy: technical course-trainers-linked 2026-12-10 owner (COURSE-TRAINERS-LINKED): display and existing actions; no configurable value. */}
            {r?.status === "suggested" ? <SuggestedTag /> : null}</span>
          {r && (r.classesTaught || on) ? <span className="block text-xs text-foreground-600">{r.classesTaught} class{r.classesTaught === 1 ? "" : "es"} taught · last {r.lastTaught ? shortDate(r.lastTaught) : "never"}
            {h ? <span className={h.weekHours >= h.maxHours ? " font-semibold text-amber-800" : ""} data-testid="course-trainer-week"> · this week {hoursText(h)}</span> : null}</span> : null}
        </span>
      </label>
      {canEdit && on ? <button type="button" aria-pressed={r?.isMain} title={r?.isMain ? "Main trainer (tap to unset)" : "Make main trainer"} disabled={!!busy}
        className={`${btn} border ${r?.isMain ? "border-amber-400 bg-amber-50 text-amber-900" : "border-background-300 hover:bg-background-100"}`}
        onClick={() => void set(p.id, null, !r?.isMain)}><i className={r?.isMain ? "ri-star-fill text-amber-500" : "ri-star-line"} aria-hidden="true" />Main</button> : null}
      {canEdit && r?.status === "suggested" ? <button type="button" className={`${btn} border border-background-300 hover:bg-background-100`} disabled={!!busy} onClick={() => void set(p.id, "removed")}>Dismiss</button> : null}
    </li>;
  };

  return <div className="space-y-3" data-testid="course-trainers">
    {compact ? null : <p className="text-sm text-foreground-600">The active trainers who teach this course. Only they can be put on its classes and batches; untick to take a trainer off the course (they leave this list).
      To add a trainer, use Add or remove trainers.</p>}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {canEdit ? <button type="button" onClick={() => setAdding(true)} data-testid="course-trainers-add"
      className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"><i className="ri-user-add-line" aria-hidden="true" />Add or remove trainers</button> : null}
    {adding ? <CourseTrainersDrawer courseId={courseId} onClose={() => setAdding(false)} onChanged={() => { load(); onChanged?.(); }} /> : null}
    <MasterResourcesPanel courseId={courseId} kind="trainer" canEdit={canEdit} onChanged={() => { load(); onChanged?.(); }} />
    <div className="rounded-xl border border-background-300 bg-white" data-testid="course-trainer-picker">
      <label className="relative block border-b border-background-200"><span className="sr-only">Search trainers</span>
        <i className="ri-search-line absolute left-3 top-2.5 text-foreground-400" aria-hidden="true" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search trainers" className="w-full rounded-t-xl bg-transparent py-2 pl-9 pr-2 text-sm focus:outline-none" data-testid="course-trainer-search" /></label>
      <ul className="max-h-96 space-y-0.5 overflow-auto p-1">{shown.length ? shown.map(line) : <li className="px-2 py-3 text-center text-xs text-foreground-500">{s ? "No matching trainers" : "No active trainer has this course yet."}</li>}</ul>
      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-background-200 px-3 py-1.5 text-xs">
        <span className={confirmedCount ? "text-foreground-500" : "font-semibold text-amber-800"}>{confirmedCount ? `${confirmedCount} ticked` : "No trainer ticked: classes of this course cannot get a trainer."}{busy ? " · Saving…" : ""}</span>
      </p>
    </div>
  </div>;
}

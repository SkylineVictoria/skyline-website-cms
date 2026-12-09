// COURSE-TRAINERS (owner, 2026-12-08): the course's Trainers tab, one tick list of active staff (EASY-PICK 2026-12-09): tick = confirmed,
// untick = removed, Dismiss drops a suggestion (from class history); one confirmed trainer is the main trainer (star). The database checks every change (course_trainers_set) and the nightly refresh never undoes it.
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and course_trainers_set calls; no configurable value.
import { useCallback, useEffect, useState } from "react";
import MasterResourcesPanel from "@/pages/admin/lms/MasterResourcesPanel";
import LoadingState from "@/components/ui/LoadingState";
import { rto, shortDate, type StaffOption } from "@/pages/admin/lib/rto";
import { courseTrainersList, courseTrainersSet, forgetCourseTrainers, hoursText, useTrainerHours, type CourseTrainer } from "@/pages/admin/lib/courseTrainers";
import { SuggestedTag } from "@/pages/admin/lib/courseTrainersUi";

const btn = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";

// rule-policy: technical extras-tidy 2026-12-08 owner (EXTRAS-TIDY): the setup step hides the intro line; no configurable value.
export default function CourseTrainersTab({ courseId, canEdit, onChanged, compact = false }: { courseId: string; canEdit: boolean; onChanged?: () => void; /** EXTRAS-TIDY: no intro line (the setup step has its own hint). */ compact?: boolean }) {
  const [rows, setRows] = useState<CourseTrainer[] | null>(null);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [q, setQ] = useState("");
  const [showOthers, setShowOthers] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // AUTO-TRAINER (owner, 2026-12-08): this week's teaching hours of each trainer against their weekly limit.
  const hours = useTrainerHours((rows ?? []).filter((r) => r.status !== "removed").map((r) => r.staffId));

  const load = useCallback(() => {
    setError("");
    courseTrainersList(courseId).then(setRows).catch((e) => { setRows([]); setError(e instanceof Error ? e.message : "Trainers could not be read."); });
  }, [courseId]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useEffect(() => { rto<StaffOption[]>("staff_list").then(setStaff).catch(() => setStaff([])); }, []);

  const set = async (staffId: string, status: "confirmed" | "removed" | null, main: boolean | null = null) => {
    setBusy(staffId); setError("");
    try { setRows(await courseTrainersSet(courseId, staffId, status, main)); forgetCourseTrainers(courseId); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(""); }
  };

  if (rows === null) return <LoadingState variant="list" rows={4} label="Loading trainers" />;
  // EASY-PICK (owner 2026-12-09: "Allow me to course to trainor and trainor to course selection easy"): every trainer in one always-open
  // tick list; a tick saves at once (confirmed), an untick removes them. Suggested (from class history) are listed first, not ticked.
  const byId = new Map(rows.map((r) => [r.staffId, r]));
  const s = q.trim().toLowerCase();
  type Pick = { id: string; name: string; r: CourseTrainer | undefined; trainer: boolean };
  const people: Pick[] = staff.map((p) => ({ id: p.id, name: p.name, r: byId.get(p.id), trainer: !!p.isTrainer }));
  rows.filter((r) => !staff.some((p) => p.id === r.staffId)).forEach((r) => people.push({ id: r.staffId, name: r.name || "Trainer", r, trainer: true }));
  const rank = (p: Pick) => (p.r?.status === "confirmed" ? 0 : p.r?.status === "suggested" ? 1 : p.trainer ? 2 : 3);
  const shown = people.filter((p) => (s ? p.name.toLowerCase().includes(s) : rank(p) < 3 || showOthers))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const others = people.filter((p) => rank(p) === 3).length;
  const confirmedCount = rows.filter((r) => r.status === "confirmed").length;
  const toReview = rows.filter((r) => r.status === "suggested").length;

  const line = (p: Pick) => {
    const r = p.r, on = r?.status === "confirmed", h = hours[p.id];
    return <li key={p.id} data-testid="course-trainer-row" data-status={r?.status ?? "none"}
      className={`flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 ${r?.status === "suggested" ? "bg-amber-50/60" : "hover:bg-background-50"}`}>
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={on} disabled={!canEdit || !!busy} onChange={() => void set(p.id, on ? "removed" : "confirmed")} data-testid="course-trainer-tick" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground-950">{r?.isMain ? <i className="ri-star-fill text-amber-500" title="Main trainer" aria-label="Main trainer" /> : null}{p.name}
            {r?.status === "suggested" ? <SuggestedTag /> : null}{!p.trainer ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold text-foreground-600">Not a trainer role</span> : null}
            {r?.staffStatus && r.staffStatus !== "active" ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold capitalize text-foreground-600">{r.staffStatus}</span> : null}</span>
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
    {compact ? (toReview ? <p className="text-xs font-semibold text-amber-900">{toReview} to review.</p> : null)
      : <p className="text-sm text-foreground-600">Tick the trainers who teach this course; each tick saves at once. Only ticked trainers can be put on its classes and batches.{toReview ? <b className="text-amber-900"> {toReview} suggested from class history: tick to confirm.</b> : null}</p>}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <MasterResourcesPanel courseId={courseId} kind="trainer" canEdit={canEdit} onChanged={() => { load(); onChanged?.(); }} />
    <div className="rounded-xl border border-background-300 bg-white" data-testid="course-trainer-picker">
      <label className="relative block border-b border-background-200"><span className="sr-only">Search trainers</span>
        <i className="ri-search-line absolute left-3 top-2.5 text-foreground-400" aria-hidden="true" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search trainers" className="w-full rounded-t-xl bg-transparent py-2 pl-9 pr-2 text-sm focus:outline-none" data-testid="course-trainer-search" /></label>
      <ul className="max-h-96 space-y-0.5 overflow-auto p-1">{shown.length ? shown.map(line) : <li className="px-2 py-3 text-center text-xs text-foreground-500">No matching trainers</li>}</ul>
      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-background-200 px-3 py-1.5 text-xs">
        <span className={confirmedCount ? "text-foreground-500" : "font-semibold text-amber-800"}>{confirmedCount ? `${confirmedCount} ticked` : "No trainer ticked: classes of this course cannot get a trainer."}{busy ? " · Saving…" : ""}</span>
        {!s && others ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => setShowOthers((v) => !v)}>{showOthers ? "Hide other staff" : `Show other staff (${others})`}</button> : null}
      </p>
    </div>
  </div>;
}

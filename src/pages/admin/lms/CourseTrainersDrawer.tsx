// ADD-TRAINERS-DRAWER (owner, 2026-12-10: "allow a drawer to open with trainers and their status and assign them to this course with a
// checkbox"; "show batches he is teaching here too"; "don't allow jumps of screen"): every active trainer (Trainer role) with their status,
// this week's hours and their batches (classes of the next 12 weeks, resource_calendar; a batch opens in the record drawer); a tick links
// them to the course (course_trainers_set; the database checks it). Used by the course's Trainers tab and the setup's trainer picker.
// rule-policy: technical add-trainers-drawer 2026-12-10 owner (ADD-TRAINERS-DRAWER): display and course_trainers_set per tick; no configurable value.
// TRAINER-COURSES-HERE (owner 2026-12-10: "show courses he teaches, allow to add a course ... so the admin can add a course and also remove
// from here"): each trainer's row lists the courses they teach (staff_courses_get) with a remove button and an "Add a course" picker
// (course_trainers_set); a course keeps at least one trainer.
// rule-policy: technical trainer-courses-here 2026-12-10 owner (TRAINER-COURSES-HERE): display and course_trainers_set calls; a course keeps one trainer; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { addDays, todayIso, type StaffOption } from "@/pages/admin/lib/rto";
import { supabase } from "@/pages/admin/lib/supabase";
import { courseTrainersList, courseTrainersSet, forgetCourseTrainers, hoursText, staffCoursesGet, useTrainerHours, type CourseTrainer, type StaffCourse } from "@/pages/admin/lib/courseTrainers";
import { useDataVersion } from "@/lib/liveData";
import AvailabilityTimeline from "@/pages/admin/lms/resources/AvailabilityTimeline";
import TrainerDayHours from "@/pages/admin/lms/resources/TrainerDayHours";
import { SuggestedTag } from "@/pages/admin/lib/courseTrainersUi";
import { activeTrainers } from "@/pages/admin/lib/courseStaffChoice";
import SearchableSelect from "@/components/ui/SearchableSelect";

type TB = { id: string; name: string; course: string; classes: number };

export default function CourseTrainersDrawer({ courseId, onClose, onChanged }: { courseId: string; onClose: () => void; onChanged?: () => void }) {
  const navigate = useNavigate();
  const [staff, setStaff] = useState<StaffOption[] | null>(null);
  const [rows, setRows] = useState<CourseTrainer[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [batchesOf, setBatchesOf] = useState<Record<string, TB[]> | null>(null);
  const hours = useTrainerHours((staff ?? []).map((p) => p.id));
  const version = useDataVersion();
  // TRAINER-AVAILABILITY-HERE (owner 2026-12-10: "allow the trainer's availability to be changed from here"): a trainer's week opens in a
  // drawer over this one; a day's hours / time off are changed there (TrainerDayHours), without leaving the page.
  const [availOf, setAvailOf] = useState<{ id: string; name: string } | null>(null);
  const [dayOf, setDayOf] = useState<string | null>(null);
  const [availKey, setAvailKey] = useState(0);
  const [availMsg, setAvailMsg] = useState("");
  const [coursesOf, setCoursesOf] = useState<Record<string, StaffCourse[]>>({});
  const [allCourses, setAllCourses] = useState<{ id: string; code: string; name: string }[]>([]);
  const staffKey = (staff ?? []).map((p) => p.id).join(",");
  useEffect(() => {
    let live = true;
    const ids = staffKey ? staffKey.split(",") : [];
    void Promise.all(ids.map((id) => staffCoursesGet(id).then((l) => [id, l] as const).catch(() => [id, [] as StaffCourse[]] as const)))
      .then((pairs) => { if (live) setCoursesOf(Object.fromEntries(pairs)); });
    return () => { live = false; };
  }, [staffKey, version, rows]);
  useEffect(() => { void supabase.from("cms_courses").select("id, code, name").order("code").then(({ data }) => setAllCourses((data ?? []) as { id: string; code: string; name: string }[])); }, [version]);
  // rule-policy: technical trainer-courses-here 2026-12-10 owner (TRAINER-COURSES-HERE): a course keeps one trainer; no configurable value.
  const setOther = async (staffId: string, cid: string, status: "confirmed" | "removed") => {
    if (cid === courseId) { await set(staffId, status); return; }
    setBusy(staffId); setError("");
    try {
      // rule-policy: technical trainer-courses-here 2026-12-10 owner (TRAINER-COURSES-HERE): a course keeps one trainer; no configurable value.
      if (status === "removed") {
        const list = await courseTrainersList(cid);
        // rule-policy: technical trainer-courses-here 2026-12-10 owner (TRAINER-COURSES-HERE): a course keeps one trainer; no configurable value.
        if (list.filter((r) => r.status === "confirmed" && (!r.staffStatus || r.staffStatus === "active")).length <= 1) {
          const code = allCourses.find((c) => c.id === cid)?.code ?? "That course";
          setError(`${code} needs at least one trainer: add another trainer to it first, then take this one off.`); return;
        }
      }
      await courseTrainersSet(cid, staffId, status); forgetCourseTrainers(cid);
      const l = await staffCoursesGet(staffId); setCoursesOf((m) => ({ ...m, [staffId]: l }));
      onChanged?.();
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(""); }
  };

  const load = useCallback(() => { courseTrainersList(courseId).then(setRows).catch(() => setRows([])); }, [courseId]);
  useEffect(() => { load(); activeTrainers().then(setStaff).catch(() => setStaff([])); }, [load]);
  useEffect(() => {
    let live = true;
    void supabase.rpc("resource_calendar", { p_from: todayIso(), p_to: addDays(todayIso(), 83) }).then(({ data }) => {
      if (!live) return;
      const m: Record<string, Map<string, TB>> = {};
      for (const c of (data ?? []) as { status: string; cohortId: string | null; cohortName: string | null; batch: string; courseCode: string; trainers: { id: string }[] }[]) {
        if (c.status === "cancelled" || !c.cohortId) continue;
        for (const t of c.trainers) {
          const b = (m[t.id] ??= new Map()).get(c.cohortId) ?? { id: c.cohortId, name: c.cohortName ?? c.batch, course: c.courseCode, classes: 0 };
          b.classes += 1; m[t.id].set(c.cohortId, b);
        }
      }
      setBatchesOf(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, [...v.values()].sort((a, b) => a.course.localeCompare(b.course) || a.name.localeCompare(b.name))])));
    });
    return () => { live = false; };
  }, []);

  const set = async (staffId: string, status: "confirmed" | "removed") => {
    // rule-policy: technical add-trainers-drawer 2026-12-10 owner (ADD-TRAINERS-DRAWER): a course keeps at least one active trainer; no configurable value.
    if (status === "removed" && rows.filter((r) => r.status === "confirmed" && (!r.staffStatus || r.staffStatus === "active")).length <= 1 && rows.some((r) => r.staffId === staffId && r.status === "confirmed")) {
      setError("A course needs at least one trainer: tick another trainer first, then untick this one."); return; }
    setBusy(staffId); setError("");
    try { setRows(await courseTrainersSet(courseId, staffId, status)); forgetCourseTrainers(courseId); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(""); }
  };

  return <Drawer title="Trainers for this course" onClose={onClose} testId="course-trainers-drawer">
    <p className="mb-3 text-sm text-foreground-600">Every active trainer. Tick to let them teach this course (its classes and batches); untick to take them off. Each tick saves at once.</p>
    {error ? <p role="alert" className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {staff === null ? <LoadingState variant="list" rows={4} label="Loading trainers" />
      : !staff.length ? <p className="text-sm text-foreground-600">No active trainer. Add staff with the Trainer role in HR first.</p>
      : <ul className="divide-y divide-background-200 rounded-xl border border-background-200">{[...staff].sort((a, b) => a.name.localeCompare(b.name)).map((p) => {
        const r = rows.find((x) => x.staffId === p.id), on = r?.status === "confirmed", h = hours[p.id], mine = batchesOf?.[p.id] ?? [];
        return <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid="course-trainers-drawer-row">
          <input type="checkbox" className="h-4 w-4" checked={on} disabled={!!busy} onChange={() => void set(p.id, on ? "removed" : "confirmed")} aria-label={`${p.name} teaches this course`} />
          <span className="min-w-0 flex-1"><b className="block truncate text-foreground-950">{p.name}{r?.isMain && on ? <i className="ri-star-fill ml-1 text-amber-500" title="Main trainer" aria-label="Main trainer" /> : null}</b>
            <span className="text-xs text-foreground-600">{p.email}{h ? ` · this week ${hoursText(h)}` : ""}{r && r.classesTaught ? ` · ${r.classesTaught} classes taught here` : ""}</span></span>
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">Active</span>
          {on ? <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-800 ring-1 ring-primary-200">Teaches this course</span>
            : r?.status === "suggested" ? <SuggestedTag /> : null}
          {busy === p.id ? <span className="text-xs text-foreground-500">Saving…</span> : null}
          <button type="button" onClick={() => { setAvailMsg(""); setAvailOf({ id: p.id, name: p.name }); }} data-testid="course-trainers-availability"
            className="inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-primary-50">
            <i className="ri-calendar-check-line" aria-hidden="true" />Availability</button>
          {(() => {
            // rule-policy: technical trainer-courses-here 2026-12-10 owner (TRAINER-COURSES-HERE): a course keeps one trainer; no configurable value.
            const teaches = (coursesOf[p.id] ?? []).filter((c) => c.status === "confirmed");
            const free = allCourses.filter((c) => !teaches.some((t) => t.courseId === c.id));
            return <span className="flex basis-full flex-wrap items-center gap-1 pl-7 text-xs" data-testid="course-trainers-drawer-courses">
              <span className="text-foreground-500">Courses:</span>
              {!teaches.length ? <span className="text-foreground-500">none yet</span> : teaches.map((c) =>
                <span key={c.courseId} title={c.title} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ring-1 ${c.courseId === courseId ? "bg-primary-50 text-primary-800 ring-primary-200" : "bg-background-100 text-foreground-800 ring-background-300"}`}>
                  {c.isMain ? <i className="ri-star-fill text-amber-500" aria-label="Main trainer" /> : null}{c.code}
                  <button type="button" disabled={!!busy} onClick={() => void setOther(p.id, c.courseId, "removed")} aria-label={`Take ${p.name} off ${c.code}`} title={`Take off ${c.code}`}
                    className="rounded-full text-foreground-500 hover:text-red-700 disabled:opacity-40"><i className="ri-close-line" aria-hidden="true" /></button></span>)}
              {free.length ? <SearchableSelect value="" disabled={!!busy} onChange={(e) => { if (e.target.value) void setOther(p.id, e.target.value, "confirmed"); }} aria-label={`Add a course for ${p.name}`}
                className="rounded-full border border-dashed border-primary-300 bg-white px-2 py-0.5 text-xs font-semibold text-primary-700">
                <option value="">+ Add a course</option>
                {free.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </SearchableSelect> : null}
            </span>;
          })()}
          <span className="basis-full pl-7 text-xs" data-testid="course-trainers-drawer-batches">{batchesOf === null ? <span className="text-foreground-400">Loading batches…</span>
            : !mine.length ? <span className="text-foreground-500">No batches in the next 12 weeks</span>
            : <span className="flex flex-wrap items-center gap-1"><span className="text-foreground-500">Batches:</span>{mine.map((b) => <button key={b.id} type="button" onClick={() => navigate(`/admin/lms/batch/${b.id}`)}
                className="rounded-full bg-background-100 px-2 py-0.5 font-semibold text-foreground-800 ring-1 ring-background-300 hover:bg-primary-50 hover:text-primary-800" title={`${b.classes} class${b.classes === 1 ? "" : "es"} in the next 12 weeks`}>{b.course} · {b.name}</button>)}</span>}</span>
        </li>; })}</ul>}
    {/* INACTIVE-TRAINER-STAYS (owner 2026-12-10: "let him stay in the trainers as deactivated"): a trainer whose staff profile went inactive
        stays on the course, greyed with Inactive; they get no new classes (pickers offer active staff only) and can be taken off here. */}
    {/* // rule-policy: technical inactive-trainer-stays 2026-12-10 owner (INACTIVE-TRAINER-STAYS): display; course_trainers_set takes them off; no configurable value. */}
    {(() => { const gone = rows.filter((r) => r.status === "confirmed" && r.staffStatus && r.staffStatus !== "active" && !(staff ?? []).some((p) => p.id === r.staffId));
      return gone.length ? <div className="mt-4" data-testid="course-trainers-inactive">
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-foreground-500">Inactive trainers on this course</p>
        <ul className="divide-y divide-background-200 rounded-xl border border-background-200 bg-background-50">{gone.map((r) => <li key={r.staffId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-foreground-500">
          <i className="ri-user-unfollow-line text-lg" aria-hidden="true" />
          <span className="min-w-0 flex-1"><b className="block truncate text-foreground-700">{r.name}</b><span className="text-xs">{r.email ?? ""}{r.classesTaught ? ` · ${r.classesTaught} classes taught here` : ""} · gets no new classes</span></span>
          <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold text-foreground-700">Inactive</span>
          <button type="button" disabled={!!busy} onClick={() => void set(r.staffId, "removed")} className="rounded-md border border-background-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-50">Take off the course</button>
        </li>)}</ul></div> : null; })()}
    {availOf ? <Drawer title={`${availOf.name}: availability`} onClose={() => { setAvailOf(null); setDayOf(null); }} testId="course-trainer-availability-drawer">
      {/* // rule-policy: technical trainer-availability-here 2026-12-10 owner (TRAINER-AVAILABILITY-HERE): display and saveTrainerAvailability; no configurable value. */}
      <p className="mb-3 text-sm text-foreground-600">Their week: classes, free time and time off. Press Set hours on a day to change their available hours or add time off.</p>
      {availMsg ? <p role="status" className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{availMsg}</p> : null}
      <AvailabilityTimeline kind="trainer" id={availOf.id} onSetDay={(d) => setDayOf(d)} reload={availKey} />
      {dayOf ? <TrainerDayHours staffId={availOf.id} name={availOf.name} date={dayOf} onClose={() => setDayOf(null)}
        onSaved={(m) => { setDayOf(null); setAvailMsg(m); setAvailKey((k) => k + 1); }} /> : null}
    </Drawer> : null}
  </Drawer>;
}

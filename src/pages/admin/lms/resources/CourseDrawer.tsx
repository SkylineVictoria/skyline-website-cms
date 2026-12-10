// COURSE-DRAWER (owner, 2026-12-10: "allow to click on course and land it to course drawer"): a course at a glance from Resources > Trainers:
// status and enrolments, units, its active trainers (main starred) and rooms, with Open course / Trainers / Rooms links, and (opened from a
// trainer) "Take <trainer> off this course" (course_trainers_set removed; the database checks it and pauses the course if it is left
// without an active trainer, COURSE-NEEDS-STAFF).
// rule-policy: technical course-drawer 2026-12-10 owner (COURSE-DRAWER): display of the course and an existing course_trainers_set call; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { courseTrainersList, courseTrainersSet, forgetCourseTrainers, type CourseTrainer } from "@/pages/admin/lib/courseTrainers";
import { courseRooms, useActiveRooms } from "@/pages/admin/lib/courseStaffChoice";
import { enrolmentLabel } from "@/pages/admin/lib/enrolmentPause";

const link = "inline-flex items-center gap-1 rounded-lg border border-background-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50";

export default function CourseDrawer({ courseId, trainer, canEdit, onClose, onChanged }: {
  courseId: string; /** the trainer it was opened from */ trainer?: { id: string; name: string }; canEdit: boolean; onClose: () => void; onChanged: (message: string) => void;
}) {
  const navigate = useNavigate();
  const [course, setCourse] = useState<RtoCourse | null | undefined>(undefined);
  const [trainers, setTrainers] = useState<CourseTrainer[] | null>(null);
  const [roomIds, setRoomIds] = useState<{ roomId: string; isMain: boolean }[] | null>(null);
  const rooms = useActiveRooms();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    rto<RtoCourse[]>("course_list").then((l) => setCourse(l.find((c) => c.id === courseId) ?? null)).catch(() => setCourse(null));
    courseTrainersList(courseId).then(setTrainers).catch(() => setTrainers([]));
    void courseRooms(courseId).then((r) => setRoomIds(r ?? []));
  }, [courseId]);
  useEffect(() => { load(); }, [load]);

  const go = (tab: string) => navigate(`/admin/lms/courses?course=${encodeURIComponent(courseId)}&tab=${tab}`);
  const mine = (trainers ?? []).filter((t) => t.status === "confirmed" && (!t.staffStatus || t.staffStatus === "active"))
    .sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name));
  const roomRows = (roomIds ?? []).map((r) => ({ ...r, room: rooms?.find((x) => x.id === r.roomId) })).filter((r) => r.room)
    .sort((a, b) => Number(b.isMain) - Number(a.isMain));
  const onCourse = !!trainer && mine.some((t) => t.staffId === trainer.id);

  const takeOff = async () => {
    if (!trainer || !window.confirm(`Take ${trainer.name} off ${course?.code ?? "this course"}? They can no longer be put on its classes and batches.`)) return;
    setBusy(true); setError("");
    try { setTrainers(await courseTrainersSet(courseId, trainer.id, "removed")); forgetCourseTrainers(courseId); onChanged(`${trainer.name} is off ${course?.code ?? "the course"}.`); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };

  return <Drawer title={course ? `${course.code} · ${course.name}` : "Course"} onClose={onClose} testId="course-drawer"
    actions={<button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => go("overview")}>Open course</button>}>
    {course === undefined ? <LoadingState variant="list" rows={4} label="Loading the course" />
      : course === null ? <p className="text-sm text-foreground-600">This course could not be read.</p>
      : <div className="space-y-4 text-sm">
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${course.isActive ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-background-100 text-foreground-700 ring-background-300"}`}>{course.isActive ? "Active" : "Not active"}</span>
          <span className="rounded-full bg-background-100 px-2 py-0.5 text-[11px] font-semibold text-foreground-700 ring-1 ring-background-300">{course.status || "Draft"}</span>
          <span className="rounded-full bg-background-100 px-2 py-0.5 text-[11px] font-semibold text-foreground-700 ring-1 ring-background-300">{enrolmentLabel(course.enrolment)}</span>
          {course.cricos ? <span className="text-xs text-foreground-500">CRICOS {course.cricos}</span> : null}
        </div>
        <dl className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl border border-background-200 p-2"><dt className="text-[11px] font-semibold uppercase text-foreground-500">Units</dt><dd className="font-bold tabular-nums">{course.activeUnits}</dd></div>
          <div className="rounded-xl border border-background-200 p-2"><dt className="text-[11px] font-semibold uppercase text-foreground-500">Duration</dt><dd className="font-bold">{course.duration || "—"}</dd></div>
          <div className="rounded-xl border border-background-200 p-2"><dt className="text-[11px] font-semibold uppercase text-foreground-500">Open intakes</dt><dd className="font-bold tabular-nums">{course.openIntakes}</dd></div>
        </dl>
        <section>
          <div className="mb-1.5 flex items-center justify-between"><h3 className="font-semibold text-foreground-900">Trainers ({mine.length})</h3>
            <button type="button" className={link} onClick={() => go("trainers")}>Trainers tab<i className="ri-arrow-right-line" aria-hidden="true" /></button></div>
          {trainers === null ? <LoadingState variant="list" rows={2} label="Loading trainers" />
            : !mine.length ? <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">No active trainer: new enrolments stay paused.</p>
            : <ul className="divide-y divide-background-200 rounded-xl border border-background-200">{mine.map((t) => <li key={t.staffId} className={`flex items-center gap-2 px-3 py-2 ${t.staffId === trainer?.id ? "bg-primary-50/60" : ""}`}>
                {t.isMain ? <i className="ri-star-fill text-amber-500" title="Main trainer" aria-label="Main trainer" /> : <span className="w-4" />}
                <span className="min-w-0 flex-1"><b className="block truncate">{t.name}</b><span className="text-xs text-foreground-600">{t.classesTaught} class{t.classesTaught === 1 ? "" : "es"} taught</span></span></li>)}</ul>}
        </section>
        <section>
          <div className="mb-1.5 flex items-center justify-between"><h3 className="font-semibold text-foreground-900">Rooms ({roomRows.length})</h3>
            <button type="button" className={link} onClick={() => go("rooms")}>Rooms tab<i className="ri-arrow-right-line" aria-hidden="true" /></button></div>
          {roomIds === null || rooms === null ? <LoadingState variant="list" rows={1} label="Loading rooms" />
            : !roomRows.length ? <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">No active room: new enrolments stay paused.</p>
            : <ul className="divide-y divide-background-200 rounded-xl border border-background-200">{roomRows.map((r) => <li key={r.roomId} className="flex items-center gap-2 px-3 py-2">
                {r.isMain ? <i className="ri-star-fill text-amber-500" title="Main room" aria-label="Main room" /> : <span className="w-4" />}<b>{r.room?.name}</b><span className="text-xs text-foreground-500">· {r.room?.location}</span></li>)}</ul>}
        </section>
        {canEdit && onCourse ? <button type="button" disabled={busy} onClick={() => void takeOff()} data-testid="course-drawer-take-off"
          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
          <i className="ri-user-unfollow-line" aria-hidden="true" />{busy ? "Saving…" : `Take ${trainer?.name} off this course`}</button> : null}
      </div>}
  </Drawer>;
}

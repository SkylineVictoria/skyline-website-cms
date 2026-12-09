// COURSE-ROOM-TRAINER (owner 2026-12-09: "before the course is active it must have one trainer and one room, picked in the wizard while the
// course is onboarded, so there is no orphan batch; ask on the last screen and let the admin change them" / "to bring any trainer we must
// assign the course to him; a trainer can have many courses, the same for rooms"): one trainer and one room for every session of the weekly
// timetables, offered from availability (free at every session), with a default the admin can change. On Finish the pick goes into every
// weekly session and the trainer and the room's location are linked to the course (confirmed).
// rule-policy: technical course-room-trainer 2026-12-09 owner (COURSE-ROOM-TRAINER): one trainer and one room from availability, linked to the course; no configurable value.
import { useEffect, useMemo } from "react";
import { sessionAt as at, sessionsOverlap, toMin, useWeekAvailability, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { useCourseTrainers } from "@/pages/admin/lib/courseTrainers";
import { useCourseLocations } from "@/pages/admin/lib/courseLocations";

export type RoomTrainerPick = { roomId: string; trainerId: string };

export default function CourseRoomTrainer({ courseId, sessions, from, value, onChange, disabled }: {
  courseId: string; sessions: WeekRow[]; from: string; value: RoomTrainerPick; onChange: (v: RoomTrainerPick) => void; disabled?: boolean;
}) {
  // The sessions keep their saved room / trainer: those classes are this course's own, not busy.
  const own = useMemo(() => sessions.filter((s) => s.roomId || s.trainerId).map((s) => ({ weekday: s.weekday, start: s.start, end: s.end, roomId: s.roomId, trainerId: s.trainerId })), [sessions]);
  const av = useWeekAvailability(sessions, from, "", [], own);
  const ref = useMemo(() => ({ courseId }), [courseId]);
  const ct = useCourseTrainers(ref);
  const locs = useCourseLocations(ref);
  const linkedT = useMemo(() => new Set(ct.filter((t) => t.status !== "removed").map((t) => t.staffId)), [ct]);
  const linkedL = useMemo(() => new Set([...(locs?.theory ?? []), ...(locs?.practical ?? [])].filter((l) => l.status !== "removed").map((l) => l.locationId)), [locs]);
  const ready = av.loaded;
  const busyAt = (open: (id: string, wd: number, s: number, e: number) => boolean, id: string) => {
    const s = sessions.find((x) => !open(id, x.weekday, toMin(x.start), toMin(x.end)));
    return s ? at(s) : "";
  };
  const rooms = useMemo(() => av.rooms.map((r) => ({ ...r, busy: ready ? busyAt(av.roomOpen, r.id) : "", linked: !!r.locationId && linkedL.has(r.locationId) }))
    .sort((a, b) => Number(!!a.busy) - Number(!!b.busy) || Number(b.linked) - Number(a.linked)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [av.rooms, av.roomOpen, ready, linkedL, sessions]);
  const staff = useMemo(() => av.staff.map((t) => ({ ...t, busy: ready ? busyAt(av.trainerOpen, t.id) : "", linked: linkedT.has(t.id) }))
    .sort((a, b) => Number(!!a.busy) - Number(!!b.busy) || Number(b.linked) - Number(a.linked)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [av.staff, av.trainerOpen, ready, linkedT, sessions]);
  // Default: the one already in every session, else the first free (the course's own first). A pick that is not free is dropped.
  useEffect(() => {
    if (!ready || !sessions.length) return;
    const same = (k: "roomId" | "trainerId") => { const v = sessions[0][k]; return v && sessions.every((s) => s[k] === v) ? v : ""; };
    const pick = (list: { id: string; busy: string }[], cur: string, saved: string) =>
      (cur && list.some((x) => x.id === cur && !x.busy) ? cur : saved && list.some((x) => x.id === saved && !x.busy) ? saved : list.find((x) => !x.busy)?.id ?? "");
    const next = { roomId: pick(rooms, value.roomId, same("roomId")), trainerId: pick(staff, value.trainerId, same("trainerId")) };
    if (next.roomId !== value.roomId || next.trainerId !== value.trainerId) onChange(next);
  }, [ready, rooms, staff, sessions, value.roomId, value.trainerId, onChange]);

  const overlap = sessionsOverlap(sessions);
  const sel = "mt-1 block w-full rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm font-normal disabled:bg-background-100";
  const none = (list: { busy: string }[]) => ready && !list.some((x) => !x.busy);
  return <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="course-room-trainer">
    <div className="flex flex-wrap items-baseline gap-2">
      <h3 className="text-sm font-semibold text-foreground-800">Trainer and room</h3>
      <span className="text-xs text-foreground-500">Required. They take every weekly class ({sessions.length} a week) and are linked to this course.</span>
    </div>
    {!sessions.length ? <p className="mt-2 text-sm text-amber-800">Set the weekly timetables first (Back: holidays, then Back: weekly timetables).</p>
      : overlap ? <p role="alert" className="mt-2 text-sm text-red-700">Two timetables have classes at the same time ({overlap}): one trainer and one room cannot take both. Change one of the times, or give those classes their own trainer and room in the weekly timetables (Back: holidays, then Back: weekly timetables).</p>
      : <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold text-foreground-800">Trainer
          <select className={sel} disabled={disabled || !ready} value={value.trainerId} onChange={(e) => onChange({ ...value, trainerId: e.target.value })} aria-label="Trainer for the course">
            {!value.trainerId ? <option value="" disabled>{ready ? "Pick a trainer" : "Checking availability…"}</option> : null}
            {staff.map((t) => <option key={t.id} value={t.id} disabled={!!t.busy}>{t.name}{t.busy ? ` · busy ${t.busy}` : t.linked ? "" : " · will be linked to this course"}</option>)}
          </select>
          {none(staff) ? <span className="mt-1 block text-xs font-normal text-red-700">No trainer is free at every class. Add hours in Availability or change the weekly times.</span> : null}
        </label>
        <label className="text-sm font-semibold text-foreground-800">Room
          <select className={sel} disabled={disabled || !ready} value={value.roomId} onChange={(e) => onChange({ ...value, roomId: e.target.value })} aria-label="Room for the course">
            {!value.roomId ? <option value="" disabled>{ready ? "Pick a room" : "Checking availability…"}</option> : null}
            {rooms.map((r) => <option key={r.id} value={r.id} disabled={!!r.busy}>{r.name}{r.busy ? ` · busy ${r.busy}` : r.linked ? "" : " · its location will be linked to this course"}</option>)}
          </select>
          {none(rooms) ? <span className="mt-1 block text-xs font-normal text-red-700">No room is free at every class. Add hours in Availability or change the weekly times.</span> : null}
        </label>
      </div>}
  </section>;
}

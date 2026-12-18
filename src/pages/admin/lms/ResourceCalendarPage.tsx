// RESOURCE-CALENDAR (owner, 2026-12-03: "one resource allocation calendar so the admin can do the job from here without going everywhere").
// Every class of a day, week or month by room, trainer or batch (resource_calendar, migration 20261203220000), coloured by its batch kind
// (CoE, VoE, PreReq, Catch-up). A class opens its panel (students, Reschedule, Can't run, register, open batch); "Needs attention" lists
// clashes, classes without a trainer, trainers on time off, rooms over capacity and classes waiting for a new time, each with Fix.
// rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): a view of the classes and the existing class actions; no configurable value.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { Link } from "react-router-dom";
import { Modal, SidePopups } from "@/pages/admin/components/ui";
import BatchWeekPanel from "@/pages/admin/lms/BatchWeekPanel";
import BatchSlotPlanner from "@/pages/admin/lms/BatchSlotPlanner";
import LmsUnitBatchesPage from "@/pages/admin/lms/LmsUnitBatchesPage";
import CohortsPage from "@/pages/admin/lms/CohortsPage";
import LmsTermBreaksPage from "@/pages/admin/lms/LmsTermBreaksPage";
import PrerequisiteClassTab from "@/pages/admin/lms/PrerequisiteClassTab";
import ResourceAvailability, { type ResourceKind, type ResourceOption } from "@/pages/bookings/ResourceAvailability";
import StudentProfilePanel from "@/components/students/StudentProfilePanel";
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, mondayOf, rto, rtoFlow, shortDate, todayIso, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { bookingRooms, bookingTrainers, roomAvailability, saveRoomAvailability, saveTrainerAvailability, trainerAvailability, type AvailabilityRow, type TimeOffRow } from "@/lib/bookingApi";
import { loadClassStudents, type ClassStudent } from "@/pages/admin/lms/timetable/calendarData";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";
import BatchResourcesDialog from "@/pages/admin/lms/BatchResourcesDialog";
import CantRunDialog from "@/pages/admin/components/rto/CantRunDialog";
import TrainerAttendanceDialog from "@/components/timetable/TrainerAttendanceDialog";
import LoadingState from "@/components/ui/LoadingState";
import { TENTATIVE_BOX, TENTATIVE_TIP, TentativeTag } from "@/pages/admin/lib/tentative";
import { courseTrainersCached, courseTrainersSet, forgetCourseTrainers } from "@/pages/admin/lib/courseTrainers";
import { courseRooms } from "@/pages/admin/lib/courseStaffChoice";
import CourseTrainersDrawer from "@/pages/admin/lms/CourseTrainersDrawer";
import CourseRoomsDrawer from "@/pages/admin/lms/CourseRoomsDrawer";
import AddBatchDrawer from "@/pages/admin/lms/AddBatchDrawer";
import type { RtoCourse } from "@/pages/admin/lib/rto";
import Drawer from "@/components/ui/Drawer";
import ScheduleApprovalsPage from "@/pages/admin/lms/ScheduleApprovalsPage";
import { listLeave, type LeaveRequest } from "@/lib/hrmsApi";
import { listDeferralRequests } from "@/lib/qualification";
import SearchableSelect from "@/components/ui/SearchableSelect";

type Kind = "coe" | "voe" | "prereq" | "catch_up";
interface Cls {
  id: string; date: string; start: string; end: string; type: string; status: string; kind: Kind;
  batch: string; cohortId: string | null; cohortName: string | null; courseId?: string; courseCode: string; courseName: string;
  unitCode: string | null; unitName: string | null; roomId: string | null; room: string | null; campus: string | null;
  trainers: { id: string; name: string }[]; students: number; capacity: number | null; attendance: string | null; needsReschedule: boolean; prerequisite?: boolean; tentative?: boolean; batchActive?: boolean;
  studentList?: { id: string; name: string; email: string | null }[];
}
type View = "rooms" | "trainers" | "batches";
type Span = "day" | "week" | "month";
// rule-policy: technical calendar-click-like-cohorts 2026-12-10 owner (CALENDAR-CLICK-LIKE-COHORTS): a booked class opens the Cohorts box drawer (this class only / every week, trainer and room cards, time); no configurable value.
type Popup = { kind: "catch_up" } | { kind: "new_batch" } | { kind: "cohorts" } | { kind: "holidays" } | { kind: "batch"; id: string; name: string } | { kind: "student"; id: string; name: string }
  | { kind: "hours"; noun: "room" | "trainer"; id: string | null; name: string } | { kind: "prereq"; courseId: string; name: string }
  | { kind: "class_box"; cls: Cls } | { kind: "slot"; date: string; period: number } | { kind: "more" };
// rule-policy: technical resource-calendar-everything 2026-12-03 owner (RESOURCE-CALENDAR-EVERYTHING): rooms' and trainers' Bookings hours and time off, holidays and the prerequisite class open in side popups; no configurable value.
const ROOM_KIND: ResourceKind = { noun: "room", load: roomAvailability, save: saveRoomAvailability, empty: "No rooms yet." };
const TRAINER_KIND: ResourceKind = { noun: "trainer", load: trainerAvailability, save: saveTrainerAvailability, empty: "No active staff yet." };
// rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value.
interface Problem { key: string; cls: Cls; tone: "red" | "amber" | "sky"; title: string; fix: "reschedule" | "cant_run" | "open" | "requests"; chip?: string }
/** RESOURCE-CALENDAR-REQUESTS: a class's requests and exceptions (resource_calendar_flags, 20261211030000). */
interface Flag { sessionId: string; date: string; moveRequested: boolean; onLeave: string[]; leaveAsked: string[]; deferring: string[] }
const names = (l: string[]) => (l.length > 3 ? `${l.slice(0, 3).join(", ")} +${l.length - 3}` : l.join(", "));

const KIND: Record<Kind, { label: string; tone: string; chip: string }> = {
  coe: { label: "Regular · CoE", tone: "border-sky-400 bg-sky-50 text-sky-950", chip: "border-sky-400 bg-sky-100" },
  voe: { label: "Regular · VoE", tone: "border-emerald-400 bg-emerald-50 text-emerald-950", chip: "border-emerald-400 bg-emerald-100" },
  prereq: { label: "PreReq", tone: "border-violet-400 bg-violet-50 text-violet-950", chip: "border-violet-400 bg-violet-100" },
  catch_up: { label: "Catch-up", tone: "border-amber-400 bg-amber-50 text-amber-950", chip: "border-amber-400 bg-amber-100" },
};
// rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): Morning before 12:00, Afternoon to 17:00, Evening after (as the weekly grids); display only.
const PERIODS = [{ label: "Morning", short: "AM", from: 0 }, { label: "Afternoon", short: "PM", from: 12 * 60 }, { label: "Evening", short: "Eve", from: 17 * 60 }];
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
// ROOM-TIMETABLE (owner 2026-12-14: "need to add room on first column and make it look like calender i have attached", the printed SKYLINE
// TIMETABLE): rooms down the side (with their location), Morning / Afternoon / Evening per room, days across; each class reads
// "CODE - batch (trainer) (start to end)" in its course's colour.
// rule-policy: technical room-timetable 2026-12-14 owner (ROOM-TIMETABLE): layout and colours only; no configurable value.
const COURSE_TONES = ["bg-sky-200 text-sky-950", "bg-emerald-200 text-emerald-950", "bg-amber-200 text-amber-950", "bg-violet-200 text-violet-950",
  "bg-rose-200 text-rose-950", "bg-lime-200 text-lime-950", "bg-cyan-200 text-cyan-950", "bg-orange-200 text-orange-950", "bg-fuchsia-200 text-fuchsia-950",
  "bg-teal-200 text-teal-950", "bg-indigo-200 text-indigo-950", "bg-yellow-200 text-yellow-950"];
const toneOf = (code: string) => { let h = 0; for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COURSE_TONES[h % COURSE_TONES.length]; };
const ampm = (t: string) => { const [h, m] = t.slice(0, 5).split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const periodOf = (t: string) => (toMin(t) >= PERIODS[2].from ? 2 : toMin(t) >= PERIODS[1].from ? 1 : 0);
const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const hrs = (c: { start: string; end: string }) => (toMin(c.end) - toMin(c.start)) / 60;
const dayLabel = (iso: string, long = false) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", long ? { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" } : { weekday: "short", day: "numeric", timeZone: "UTC" });
const isoDow = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); return d; };
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
const monthEnd = (iso: string) => { const d = new Date(`${monthStart(iso)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
// SOFT-HOLD-UI: a tentative class holds no room or trainer, so it never clashes.
// rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): tentative classes are not clashes; no configurable value.
const overlap = (a: Cls, b: Cls) => a.id !== b.id && !a.tentative && !b.tentative && a.date === b.date && a.start < b.end && b.start < a.end;
const live = (c: Cls) => c.status !== "cancelled";
const realId = (c: Cls) => !c.prerequisite && !c.id.startsWith("prereq:");
/** CALENDAR-FILTERS: the place and filters are kept in the address (?span=&date=&layout=&loc=&course=&trainer=&room=&q=), so a refresh keeps them. */
// rule-policy: technical calendar-filters 2026-12-10 owner (CALENDAR-FILTERS): which classes show; display only, no configurable value.
const urlAt = (k: string) => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(k));
const btn = "inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";

export default function ResourceCalendarPage() {
  const narrow = typeof window !== "undefined" && window.matchMedia?.("(max-width: 640px)").matches;
  const [view, setView] = useState<View>("rooms");
  // ROOMS-SEPARATE (owner 2026-12-18: "dont mix theory and practical screen", then "Yes fix these 2 also"): the rooms view shows theory
  // rooms or practical rooms, never both; a class counts by its room's location kind (no room yet: by its class type).
  // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): display filter only; no configurable value.
  const [roomKind, setRoomKind] = useState<"theory" | "practical">("theory");
  const [span, setSpan] = useState<Span>(() => { const v = urlAt("span"); return v === "day" || v === "week" || v === "month" ? v : narrow ? "day" : "week"; });
  // CALENDAR-BOXES (owner 2026-12-10: "make it like week vs morning / afternoon / evening, calendar boxes, and manage from there"): Day / Week
  // open as the Cohorts planner's grid, days across and Morning / Afternoon / Evening down; each box holds that time's classes and opens a
  // drawer that manages it (its classes, rooms and trainers free or busy, classes waiting for a new time). "By resource" keeps the rows.
  // rule-policy: technical calendar-boxes 2026-12-10 owner (CALENDAR-BOXES): layout only; the free / busy marks are display, the moves are checked by the server. No configurable value.
  const [layout, setLayout] = useState<"timetable" | "boxes" | "rows">(() => { const v = urlAt("layout"); return v === "rows" || v === "boxes" ? v : "timetable"; });
  const [anchor, setAnchor] = useState(() => { const v = urlAt("date") ?? ""; return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : todayIso(); });
  const [classes, setClasses] = useState<Cls[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [locations, setLocations] = useState<LocationRooms[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [location, setLocation] = useState(() => urlAt("loc") ?? "");
  const [course, setCourse] = useState(() => urlAt("course") ?? "");
  // CALENDAR-FILTERS (owner 2026-12-10: "add filters so it's easy to move"; "no need to show all batch types"): one row (search, location,
  // course, trainer, room, problems, Clear, More); every batch type always shows (its colour tells it apart); More holds the time of day,
  // the free counts and tentative classes.
  // rule-policy: technical calendar-filters 2026-12-10 owner (CALENDAR-FILTERS): which classes show; display only, no configurable value.
  const kinds: Record<Kind, boolean> = { coe: true, voe: true, prereq: true, catch_up: true };
  const [q, setQ] = useState(() => urlAt("q") ?? "");
  const [trainerF, setTrainerF] = useState(() => urlAt("trainer") ?? "");
  const [roomF, setRoomF] = useState(() => urlAt("room") ?? "");
  const [parts, setParts] = useState<boolean[]>([true, true, true]);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [showFree, setShowFree] = useState(true);
  // SOFT-HOLD-UI (owner, 2026-12-07): "Show tentative classes" (on by default).
  const [showTentative, setShowTentative] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [freeSlot, setFreeSlot] = useState<{ row: string; date: string; period: number } | null>(null);
  // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): the calendar's dialogs, incl. room / trainer (batch_resources_set).
  const [dialog, setDialog] = useState<null | { kind: "reschedule" | "cant_run" | "register" | "resources"; cls: Cls; only?: "trainer" | "room" }>(null);
  // RESOURCE-CALENDAR-POPUPS (owner, 2026-12-03: "don't move users to other screens, use popups"; "popups coming from the side, a single
  // page"): a batch's week, a student, the catch-up batches and every dialog slide in from the right (SidePopups); nothing leaves the page.
  // rule-policy: technical resource-calendar-popups 2026-12-03 owner (RESOURCE-CALENDAR-POPUPS): popups instead of links; no configurable value.
  const [popup, setPopup] = useState<Popup | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const [from, to] = span === "day" ? [anchor, anchor] : span === "week" ? [mondayOf(anchor), addDays(mondayOf(anchor), 6)] : [monthStart(anchor), monthEnd(anchor)];
  const days = useMemo(() => { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; }, [from, to]);

  const load = useCallback(async () => {
    setError("");
    const { data, error: e } = await supabase.rpc("resource_calendar", { p_from: from, p_to: to });
    if (e) { setError(e.message); setClasses([]); return; }
    setClasses((data ?? []) as Cls[]);
  }, [from, to]);
  useEffect(() => { setClasses(null); void load(); }, [load]);
  useDataChanged(load);
  // RESOURCE-CALENDAR-REQUESTS (owner 2026-12-10: "approve student request, assign batch trainer, reschedule class, trainer leave, student
  // deferred flow; show in red when some exception is there"): every request waiting for an Admin opens in the Requests drawer (trainers'
  // reschedules, staff leave, students' leave and deferrals: ScheduleApprovalsPage), and a class with a request or a student away is red.
  const [flags, setFlags] = useState<Map<string, Flag>>(new Map());
  const [staffLeave, setStaffLeave] = useState<LeaveRequest[]>([]);
  const [waitingCount, setWaitingCount] = useState(0);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const loadRequests = useCallback(async () => {
    const [f, sl, mv, ab, df] = await Promise.all([
      supabase.rpc("resource_calendar_flags", { p_from: from, p_to: to }),
      // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value.
      listLeave({ status: "pending" }).then((r) => r.requests, () => [] as LeaveRequest[]),
      supabase.rpc("class_reschedule_requests_list"),
      supabase.rpc("student_absence_requests_list"),
      listDeferralRequests().catch(() => []),
    ]);
    if (!f.error) setFlags(new Map(((f.data ?? []) as Flag[]).map((x) => [x.sessionId, x])));
    setStaffLeave(sl);
    // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): the waiting count on the Requests button; no configurable value.
    const moves = ((mv.data as { requests?: { status: string }[] } | null)?.requests ?? []).filter((r) => r.status === "pending").length;
    setWaitingCount(moves + sl.length + ((ab.data as unknown[] | null)?.length ?? 0) + df.filter((d) => d.status === "pending").length);
  }, [from, to]);
  useEffect(() => { void loadRequests(); }, [loadRequests]);
  useDataChanged(() => { void loadRequests(); });
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then(setLocations).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then(setStaff).catch(() => undefined);
  }, []);
  // Trainers' Bookings hours and time off, for their load and for classes on a day they are off.
  const [hours, setHours] = useState<Record<string, { avail: AvailabilityRow[]; off: TimeOffRow[] }>>({});
  const [hoursKey, setHoursKey] = useState(0); // bumped after hours or time off change in the popup
  const trainerIds = useMemo(() => [...new Set((classes ?? []).flatMap((c) => c.trainers.map((t) => t.id)))].sort().join(","), [classes]);
  useEffect(() => {
    for (const id of trainerIds ? trainerIds.split(",") : []) {
      if (hours[id]) continue;
      void trainerAvailability(id).then((r) => setHours((m) => ({ ...m, [id]: { avail: r.availability, off: r.timeOff } }))).catch(() => setHours((m) => ({ ...m, [id]: { avail: [], off: [] } })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per trainer
  }, [trainerIds, hoursKey]);

  // NO-AUTO-ALLOCATION (owner, 2026-12-09: "Resource calender reorganize plz doesn't seem all correct"): an inactive batch is not offered,
  // so its classes are left out; a class with no students holds no room or trainer, so it is not a problem and sits in its own row.
  // rule-policy: technical resource-calendar-reorganize 2026-12-09 owner (NO-AUTO-ALLOCATION): how the calendar groups classes; no configurable value.
  const all = useMemo(() => (classes ?? []).filter((c) => live(c) && c.batchActive !== false), [classes]);
  const courses = useMemo(() => [...new Map(all.map((c) => [c.courseCode, c.courseName])).entries()].sort(), [all]);
  const roomCampus = useMemo(() => new Map(locations.flatMap((l) => l.rooms.map((r) => [r.id, l.name] as const))), [locations]);
  const roomKindOf = useMemo(() => new Map(locations.flatMap((l) => l.rooms.map((r) => [r.id, l.kind] as const))), [locations]);
  const clsKind = (c: Cls) => (c.roomId ? roomKindOf.get(c.roomId) : undefined) ?? (c.type === "practical" ? "practical" : "theory");
  const ql = q.trim().toLowerCase();
  const shown = all.filter((c) => kinds[c.kind] && (showTentative || !c.tentative) && (!course || c.courseCode === course) && parts[periodOf(c.start)]
    && (!trainerF || c.trainers.some((t) => t.id === trainerF)) && (!roomF || c.roomId === roomF)
    && (!ql || [c.unitCode, c.unitName, c.courseCode, c.courseName, c.cohortName, c.batch, c.room, ...c.trainers.map((t) => t.name)].some((v) => (v ?? "").toLowerCase().includes(ql))) && (!location || roomCampus.get(c.roomId ?? "") === location)
    && (view !== "rooms" || clsKind(c) === roomKind));

  // Needs attention
  const problems = useMemo(() => {
    const out: Problem[] = [];
    for (const c of shown) {
      if (c.tentative) continue;
      const roomClash = c.roomId ? shown.find((o) => o.roomId === c.roomId && overlap(c, o)) : undefined;
      const trainerClash = c.trainers.length ? shown.find((o) => overlap(c, o) && o.trainers.some((t) => c.trainers.some((x) => x.id === t.id))) : undefined;
      if (roomClash && c.id < roomClash.id) out.push({ key: `rc${c.id}`, cls: c, tone: "red", fix: "reschedule", title: `Room clash: ${c.room} has ${roomClash.unitCode ?? roomClash.batch} at the same time` });
      if (trainerClash && c.id < trainerClash.id) out.push({ key: `tc${c.id}`, cls: c, tone: "red", fix: "reschedule", title: `Trainer clash: ${c.trainers.map((t) => t.name).join(", ")} also teaches ${trainerClash.unitCode ?? trainerClash.batch}` });
      const off = c.trainers.find((t) => hours[t.id]?.off.some((o) => o.start.slice(0, 10) <= c.date && c.date <= o.end.slice(0, 10)));
      if (off) out.push({ key: `off${c.id}`, cls: c, tone: "red", fix: "reschedule", title: `${off.name} has time off that day` });
      if (!c.trainers.length) out.push({ key: `nt${c.id}`, cls: c, tone: "amber", fix: "reschedule", title: "No trainer" });
      if (!c.roomId) out.push({ key: `nr${c.id}`, cls: c, tone: "amber", fix: "reschedule", title: "No room" });
      if (c.capacity && c.students > c.capacity) out.push({ key: `cap${c.id}`, cls: c, tone: "amber", fix: "reschedule", title: `${c.room} holds ${c.capacity}; ${c.students} students` });
      if (c.needsReschedule) out.push({ key: `nrs${c.id}`, cls: c, tone: "sky", fix: "cant_run", title: "Waiting for a new time" });
      const f = flags.get(c.id);
      // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and students away are red exceptions; no configurable value.
      if (f?.moveRequested) out.push({ key: `mv${c.id}`, cls: c, tone: "red", fix: "requests", chip: "Move asked", title: "The trainer asked to reschedule this class" });
      const asking = c.trainers.filter((t) => staffLeave.some((l) => l.profileId === t.id && l.startDate <= c.date && c.date <= l.endDate));
      if (asking.length) out.push({ key: `tl${c.id}`, cls: c, tone: "red", fix: "requests", chip: "Leave asked", title: `${asking.map((t) => t.name).join(", ")} asked for leave that day` });
      if (f?.leaveAsked.length) out.push({ key: `la${c.id}`, cls: c, tone: "red", fix: "requests", chip: "Leave asked", title: `Asked for leave: ${names(f.leaveAsked)}` });
      if (f?.onLeave.length) out.push({ key: `ol${c.id}`, cls: c, tone: "red", fix: "open", chip: "On leave", title: `On leave: ${names(f.onLeave)}` });
      if (f?.deferring.length) out.push({ key: `df${c.id}`, cls: c, tone: "red", fix: "requests", chip: "Deferral", title: `Deferring: ${names(f.deferring)}` });
    }
    return out.sort((a, b) => (a.cls.date + a.cls.start).localeCompare(b.cls.date + b.cls.start));
  }, [shown, hours, flags, staffLeave]);
  const problemIds = useMemo(() => new Set(problems.map((p) => p.cls.id)), [problems]);
  const visible = onlyProblems ? shown.filter((c) => problemIds.has(c.id)) : shown;

  // Rows: rooms under their location; active trainers (teaching in this range first); batches under their course.
  // Classes with no students yet hold no room or trainer: one row of their own at the end, apart from booked classes missing one.
  const TENT = "tentative";
  const rows = useMemo(() => {
    const tent = visible.some((c) => c.tentative) ? [{ group: "No students yet", items: [{ id: TENT, name: "Classes with no students", sub: "no room or trainer until a student joins" }] }] : [];
    if (view === "rooms") {
      // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): display only; no configurable value.
      const list = locations.filter((l) => (!location || l.name === location) && l.kind === roomKind).map((l) => ({ group: l.name, items: l.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: r.name, sub: r.capacity ? `holds ${r.capacity}` : "" })) }));
      const none = visible.some((c) => !c.tentative && !c.roomId) ? [{ group: "Needs a room", items: [{ id: "", name: "No room", sub: "booked class" }] }] : [];
      return [...none, ...list, ...tent].filter((g) => g.items.length);
    }
    if (view === "trainers") {
      const used = new Set(visible.flatMap((c) => c.trainers.map((t) => t.id)));
      const teaching = staff.filter((s) => used.has(s.id)).map((s) => ({ id: s.id, name: s.name, sub: "" }));
      const free = onlyProblems ? [] : staff.filter((s) => s.isTrainer && !used.has(s.id)).map((s) => ({ id: s.id, name: s.name, sub: "no classes" }));
      const none = visible.some((c) => !c.tentative && !c.trainers.length) ? [{ group: "Needs a trainer", items: [{ id: "", name: "No trainer", sub: "booked class" }] }] : [];
      return [...none, { group: "Teaching", items: teaching }, { group: "Free trainers", items: free }, ...tent].filter((g) => g.items.length);
    }
    const groups = new Map<string, Map<string, { id: string; name: string; sub: string }>>();
    for (const c of visible) {
      const key = c.cohortId ?? `${c.kind}:${c.batch}`;
      const g = `${c.courseCode} · ${c.courseName}`;
      if (!groups.has(g)) groups.set(g, new Map());
      groups.get(g)!.set(key, { id: key, name: c.cohortName ?? c.batch, sub: KIND[c.kind].label });
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([g, m]) => ({ group: g, items: [...m.values()].sort((a, b) => a.sub.localeCompare(b.sub) || a.name.localeCompare(b.name)) }));
  }, [view, locations, location, staff, visible, onlyProblems, roomKind]);
  const inRow = (rowId: string, c: Cls) => view === "batches" ? (c.cohortId ?? `${c.kind}:${c.batch}`) === rowId
    : c.tentative ? rowId === TENT : rowId === TENT ? false : view === "rooms" ? (c.roomId ?? "") === rowId : (rowId ? c.trainers.some((t) => t.id === rowId) : !c.trainers.length);
  const cellClasses = useMemo(() => {
    const m = new Map<string, Cls[]>();
    for (const c of visible) for (const g of rows) for (const r of g.items) if (inRow(r.id, c)) {
      const k = `${r.id}|${c.date}|${periodOf(c.start)}`; if (!m.has(k)) m.set(k, []); m.get(k)!.push(c);
    }
    for (const list of m.values()) list.sort((a, b) => a.start.localeCompare(b.start));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inRow follows view
  }, [visible, rows, view]);

  // Summary
  const sessions = shown.filter((c) => !c.tentative).length;
  const roomHours = shown.filter((c) => c.roomId && !c.tentative).reduce((n, c) => n + hrs(c), 0);
  const roomCount = locations.reduce((n, l) => n + l.rooms.filter((r) => r.isActive && (!location || l.name === location)).length, 0);
  // rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): room use counted over a 7am-10pm teaching day (lms.class_suggestion_hours' default); display only.
  const roomUse = roomCount ? Math.round((roomHours / (roomCount * days.length * 15)) * 100) : 0;
  const trainerHours = shown.filter((c) => !c.tentative).reduce((n, c) => n + hrs(c) * Math.max(1, c.trainers.length), 0);
  const tentativeCount = all.filter((c) => c.tentative && kinds[c.kind] && (!course || c.courseCode === course)).length;
  // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): clashes and time off only; requests have their own count; no configurable value.
  const clashes = problems.filter((p) => p.tone === "red" && !p.chip).length;
  const noTrainer = problems.filter((p) => p.title === "No trainer").length;
  const waiting = problems.filter((p) => p.fix === "cant_run").length;
  const trainerLoad = useMemo(() => {
    const m = new Map<string, { name: string; h: number }>();
    for (const c of shown) for (const t of c.trainers) { const x = m.get(t.id) ?? { name: t.name, h: 0 }; x.h += hrs(c); m.set(t.id, x); }
    const weeks = Math.max(1, days.length / 7);
    return [...m.entries()].map(([id, x]) => {
      const a = hours[id]?.avail ?? [];
      // Bookings hours on the days shown: that weekday for a day, the week's hours for each week shown
      const open = (rows: AvailabilityRow[]) => rows.reduce((n, r) => n + (toMin(r.end) - toMin(r.start)) / 60, 0);
      const avail = a.length ? Math.round(span === "day" ? open(a.filter((r) => r.weekday === isoDow(days[0]))) : open(a) * weeks) : null;
      return { id, ...x, avail };
    }).sort((a, b) => b.h - a.h);
  }, [shown, hours, days, span]);

  const sel = all.find((c) => c.id === selected) ?? null;
  const pick = (id: string | null) => { setSelected(id); setFreeSlot(null); if (id) window.setTimeout(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50); };
  const go = (n: number) => setAnchor(span === "day" ? addDays(anchor, n) : span === "week" ? addDays(anchor, 7 * n) : (() => { const d = new Date(`${monthStart(anchor)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); })());
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    const put = (k: string, v: string) => { if (v) u.set(k, v); else u.delete(k); };
    put("span", span); put("date", anchor === todayIso() ? "" : anchor); put("layout", layout === "timetable" ? "" : layout); put("loc", location); put("course", course);
    put("trainer", trainerF); put("room", roomF); put("q", q.trim());
    const next = `${window.location.pathname}${u.toString() ? `?${u}` : ""}${window.location.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, "", next);
  }, [span, anchor, layout, location, course, trainerF, roomF, q]);
  const filtered = !!(q.trim() || location || course || trainerF || roomF || onlyProblems || parts.some((x) => !x));
  const clearFilters = () => { setQ(""); setLocation(""); setCourse(""); setTrainerF(""); setRoomF(""); setOnlyProblems(false); setParts([true, true, true]); };
  const rangeText = span === "day" ? dayLabel(anchor, true) : span === "week" ? `${shortDate(from).replace(/ \d{4}$/, "")} – ${shortDate(to)}` : new Date(`${from}T00:00:00Z`).toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
  const done = (msg: string) => { setDialog(null); setNotice(msg); void load(); };
  const fix = (p: Problem) => {
    pick(p.cls.id);
    if (p.fix === "requests") { setRequestsOpen(true); return; }
    if (p.fix === "open") return;
    // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value.
    if (realId(p.cls)) setDialog({ kind: p.fix === "cant_run" ? "cant_run" : "reschedule", cls: p.cls });
  };

  // CALENDAR-LOOK-LIKE-COHORTS (owner 2026-12-10: "make the UI look like the Cohorts batch view"): each class is a box like the Cohorts
  // planner's: time and a status chip on top, the batch, then the trainer and room lines with their icons; a missing trainer / room is a red chip.
  // rule-policy: technical calendar-look-like-cohorts 2026-12-10 owner (CALENDAR-LOOK-LIKE-COHORTS): layout only; no configurable value.
  const box = (c: Cls) => {
    const red = problems.find((p) => p.cls.id === c.id && p.tone === "red"), bad = !!red, warn = problemIds.has(c.id), on = selected === c.id;
    // rule-policy: technical calendar-look-like-cohorts 2026-12-10 owner (CALENDAR-LOOK-LIKE-COHORTS): layout only; no configurable value.
    const chip = c.status === "cancelled" ? ["Cancelled", "bg-background-200 text-foreground-600"] : bad ? [red?.chip ?? "Clash", "bg-red-600 text-white"] : warn ? ["Check", "bg-amber-500 text-white"]
      : c.tentative ? null : ["Booked", "bg-emerald-100 text-emerald-800"];
    return <button key={c.id} type="button" onClick={() => { const next = !on; pick(next ? c.id : null); if (next && realId(c) && c.cohortId && !c.tentative) setPopup({ kind: "class_box", cls: c }); }} data-testid="rc-class"
      title={`${c.unitCode ?? ""} ${c.courseCode} ${c.cohortName ?? c.batch} · ${clock(c.start)}–${clock(c.end)} · ${c.room ?? "No room"} · ${c.trainers.map((t) => t.name).join(", ") || "No trainer"}${c.tentative ? `\nTentative: ${TENTATIVE_TIP}` : ""}`}
      // rule-policy: technical calendar-look-like-cohorts 2026-12-10 owner (CALENDAR-LOOK-LIKE-COHORTS): layout only; no configurable value.
      className={`flex w-full flex-col gap-0.5 rounded-lg border border-l-4 p-1.5 text-left text-[11px] leading-tight transition hover:shadow-sm ${KIND[c.kind].tone} ${c.tentative ? TENTATIVE_BOX : ""}
        ${bad ? "ring-2 ring-red-400" : ""} ${on ? "ring-2 ring-primary-500" : ""}`} data-tentative={c.tentative ? "true" : undefined}>
      <span className="flex items-center justify-between gap-1">
        <b className="text-foreground-900">{clock(c.start)}–{clock(c.end)}</b>
        {c.tentative ? <TentativeTag /> : chip ? <span className={`rounded px-1 text-[10px] font-bold ${chip[1]}`}>{chip[0]}</span> : null}
      </span>
      <span className="truncate font-semibold">{c.unitCode ?? c.courseCode} · {c.cohortName ?? c.batch}</span>
      {layout === "boxes" || view !== "trainers" ? <span className={`flex min-w-0 items-center gap-1 ${c.trainers.length ? "text-foreground-800" : ""}`}><i className="ri-user-star-line text-foreground-500" aria-hidden="true" />
        {c.trainers.length ? <span className="truncate">{c.trainers.map((t) => t.name).join(", ")}</span> : c.tentative ? <span className="text-foreground-500">Given when a student joins</span>
          : <span className="rounded bg-red-600 px-1 text-[10px] font-bold text-white">No trainer</span>}</span> : null}
      {layout === "boxes" || view !== "rooms" ? <span className="flex min-w-0 items-center gap-1 text-foreground-800"><i className="ri-door-open-line text-foreground-500" aria-hidden="true" />
        {c.room ? <span className="truncate">{c.room}</span> : c.tentative ? <span className="text-foreground-500">Given when a student joins</span>
          : <span className="rounded bg-red-600 px-1 text-[10px] font-bold text-white">No room</span>}</span> : null}
      {/* // rule-policy: technical calendar-look-like-cohorts 2026-12-10 owner (CALENDAR-LOOK-LIKE-COHORTS): layout only; no configurable value. */}
      <span className="flex items-center gap-1 text-foreground-600"><i className="ri-group-line" aria-hidden="true" />{c.students}{c.capacity ? ` of ${c.capacity}` : ""}</span>
    </button>;
  };
  const cell = (rowId: string, date: string, p: number) => {
    const list = cellClasses.get(`${rowId}|${date}|${p}`) ?? [];
    if (list.length) return <div className="space-y-0.5">{list.map(box)}</div>;
    if (!showFree || view === "batches" || !rowId || rowId === TENT) return <div className="h-9 rounded-lg bg-background-50" />;
    const on = freeSlot?.row === rowId && freeSlot.date === date && freeSlot.period === p;
    return <button type="button" onClick={() => { setSelected(null); setFreeSlot(on ? null : { row: rowId, date, period: p }); }}
      className={`flex h-9 w-full items-center justify-between rounded-lg border border-dashed px-1.5 text-[10px] ${on ? "border-emerald-500 bg-emerald-50 text-emerald-800" : "border-background-200 bg-white text-foreground-400 hover:border-emerald-400 hover:text-emerald-700"}`}>
      <span>{PERIODS[p].label}</span><span className={`rounded px-1 font-bold ${on ? "bg-emerald-600 text-white" : "bg-emerald-50 text-emerald-700"}`}>Free</span></button>;
  };

  // A row's name opens its room's or trainer's hours and time off, or its batch's week.
  const rowButton = (r: { id: string; name: string }) => {
    const batch = view === "batches" && /^[0-9a-f-]{36}$/.test(r.id);
    if (!r.id || r.id === TENT || (view === "batches" && !batch)) return r.name;
    return <button type="button" className="text-left hover:text-primary-700 hover:underline" title={batch ? "Open the batch's week" : "Hours and time off"}
      onClick={() => setPopup(batch ? { kind: "batch", id: r.id, name: r.name } : { kind: "hours", noun: view === "rooms" ? "room" : "trainer", id: r.id, name: r.name })}>{r.name}</button>;
  };
  // rule-policy: technical calendar-boxes 2026-12-10 owner (CALENDAR-BOXES): layout only; the free / busy marks are display, the moves are checked by the server. No configurable value.
  const waitingList = problems.filter((p) => p.fix === "cant_run").map((p) => p.cls);
  const inSlot = (d: string, p: number) => visible.filter((c) => c.date === d && periodOf(c.start) === p).sort((a, b) => a.start.localeCompare(b.start));
  // CALENDAR-BOXES (Month): a month calendar, one box per day with its Morning / Afternoon / Evening counts and class-type dots; a part opens
  // that time's Manage drawer, the date opens the day. Days of the months either side are faded (their classes are not loaded).
  // rule-policy: technical calendar-boxes 2026-12-10 owner (CALENDAR-BOXES): layout only; no configurable value.
  const monthBoxes = () => {
    const start = mondayOf(from), cells: string[] = [];
    // rule-policy: technical calendar-manage 2026-12-10 owner (CALENDAR-MANAGE): display and the course drawers; no configurable value.
    for (let d = start; d <= to || cells.length % 7; d = addDays(d, 1)) cells.push(d);
    return <div className="min-w-[900px] p-1.5" data-testid="rc-month-boxes">
      <div className="grid grid-cols-7 gap-1.5">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <p key={d} className="py-1 text-center text-xs font-semibold uppercase tracking-wide text-foreground-500">{d}</p>)}
        {cells.map((d) => {
          const out = d < from || d > to, list = out ? [] : visible.filter((c) => c.date === d);
          const bad = list.some((c) => problems.some((x) => x.cls.id === c.id && x.tone === "red")), today = d === todayIso();
          return <div key={d} data-testid="rc-month-day" className={`flex min-h-28 flex-col gap-1 rounded-lg border p-1.5 text-[11px] ${out ? "border-background-100 bg-background-50 opacity-40"
            : bad ? "border-red-300 bg-red-50/60" : list.length ? "border-primary-200 bg-white" : "border-background-200 bg-background-50"} ${today ? "ring-2 ring-primary-500" : ""}`}>
            <span className="flex items-center justify-between gap-1">
              <button type="button" disabled={out} onClick={() => { setAnchor(d); setSpan("day"); }} title="Open this day"
                className={`rounded-full px-1.5 text-sm font-bold ${today ? "bg-primary-600 text-white" : "text-foreground-900 hover:bg-background-100"}`}>{Number(d.slice(8))}</button>
              {out ? null : bad ? <span className="rounded bg-red-600 px-1 text-[10px] font-bold text-white">Clash</span>
                : list.length ? <span className="rounded bg-emerald-100 px-1 text-[10px] font-bold text-emerald-800">{list.length} class{list.length === 1 ? "" : "es"}</span>
                : <span className="text-foreground-400">No classes</span>}</span>
            {PERIODS.map((pp, p) => { const inP = list.filter((c) => periodOf(c.start) === p); if (!inP.length) return null;
              return <button key={pp.label} type="button" onClick={() => setPopup({ kind: "slot", date: d, period: p })} data-testid="rc-month-part"
                className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-left hover:bg-primary-50 ${inP.some((c) => problemIds.has(c.id)) ? "bg-amber-50" : "bg-background-100"}`}>
                <b className="w-16 font-semibold text-foreground-700">{pp.label}</b>
                {inP.slice(0, 4).map((c) => <span key={c.id} className={`h-2 w-2 rounded-full border ${KIND[c.kind].chip} ${c.tentative ? TENTATIVE_BOX : ""}`} />)}
                <span className="ml-auto font-semibold">{inP.length}</span></button>; })}
          </div>;
        })}</div></div>;
  };
  // ROOM-TIMETABLE: the printed timetable's layout (see COURSE_TONES)
  const timetable = () => {
    const roomRows = rows.flatMap((g) => g.items.map((r) => ({ ...r, group: g.group, address: locations.find((l) => l.name === g.group)?.address ?? "" })));
    const shownParts = PERIODS.map((x, i) => ({ ...x, i })).filter((x) => parts[x.i]);
    return <table className={`w-full table-fixed border-collapse text-[11px] ${span === "week" ? "min-w-[1150px]" : "min-w-[520px]"}`} data-testid="rc-timetable">
      <thead><tr className="bg-foreground-800 text-white">
        <th className="w-44 border border-foreground-600 px-2 py-1.5 text-left font-semibold">Classroom</th>
        <th className="w-20 border border-foreground-600 px-2 py-1.5 text-left font-semibold">Timeslot</th>
        {days.map((d) => <th key={d} className={`border border-foreground-600 px-2 py-1.5 text-left font-semibold ${d === todayIso() ? "bg-primary-600" : ""}`}>
          <button type="button" className="text-left hover:underline" onClick={() => { setAnchor(d); setSpan("day"); }}>{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", timeZone: "UTC" })}<span className="block text-[10px] font-normal opacity-80">{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC" })}</span></button></th>)}
      </tr></thead>
      <tbody>
        {roomRows.map((r) => shownParts.map((x, k) => <tr key={`${r.group}|${r.id}|${x.i}`} className="align-top">
          {k === 0 ? <td rowSpan={shownParts.length} className="border border-background-300 bg-background-50 px-2 py-1.5 align-middle">
            <p className="text-xs font-semibold text-foreground-950">{rowButton(r)}</p>
            <p className="text-[10px] leading-snug text-foreground-500">{r.group}{r.address ? ` (${r.address})` : ""}</p>
            {r.sub ? <p className="text-[10px] text-foreground-400">{r.sub}</p> : null}</td> : null}
          <td className="border border-background-300 px-2 py-1.5 text-foreground-600">{x.label}</td>
          {days.map((d) => {
            const list = (cellClasses.get(`${r.id}|${d}|${x.i}`) ?? []).slice().sort((a, b) => a.start.localeCompare(b.start));
            return <td key={d} className={`border border-background-300 p-0.5 ${d === todayIso() ? "bg-primary-50/40" : ""}`}>
              {list.length ? list.map((c) => <button key={c.id} type="button" onClick={() => pick(c.id)} data-testid="rc-tt-class"
                title={[c.unitCode && `${c.unitCode} ${c.unitName ?? ""}`, `${c.students} student${c.students === 1 ? "" : "s"}`, c.tentative ? "no students yet" : ""].filter(Boolean).join(" · ")}
                className={`mb-0.5 block w-full rounded px-1.5 py-1 text-left leading-snug ${toneOf(c.courseCode)} ${c.tentative ? "border border-dashed border-foreground-500 opacity-80" : ""} ${problemIds.has(c.id) ? "ring-2 ring-red-500" : ""} ${selected === c.id ? "ring-2 ring-primary-600" : ""}`}>
                <span className="font-semibold">{c.courseCode} - {c.cohortName ?? c.batch}</span>{" "}
                ({c.trainers.length ? c.trainers.map((t) => t.name.split(" ")[0]).join(", ") : "no trainer"}) ({ampm(c.start)} to {ampm(c.end)})
              </button>) : <button type="button" aria-label={`Free: ${r.name}, ${dayLabel(d)}, ${x.label}`} onClick={() => setFreeSlot({ row: r.id, date: d, period: x.i })}
                className="block min-h-[2.25rem] w-full rounded hover:bg-background-100" />}
            </td>;
          })}
        </tr>))}
        {!roomRows.length ? <tr><td colSpan={days.length + 2} className="p-6 text-sm text-foreground-500">Nothing to show for these filters.</td></tr> : null}
      </tbody>
    </table>;
  };
  const boxGrid = () => <table className={`w-full table-fixed border-separate border-spacing-1 text-xs ${span === "week" ? "min-w-[1050px]" : "min-w-[360px]"}`} data-testid="rc-boxes">
    {/* // rule-policy: technical calendar-boxes 2026-12-10 owner (CALENDAR-BOXES): layout only; no configurable value. */}
    <thead><tr><th className="w-24" />{days.map((d) => <th key={d} className={`rounded-md py-1 text-center font-semibold uppercase tracking-wide ${d === todayIso() ? "bg-primary-600 text-white" : "text-foreground-500"}`}>
      <button type="button" className="uppercase hover:underline" onClick={() => { setAnchor(d); setSpan("day"); }}>{dayLabel(d)}</button></th>)}</tr></thead>
    <tbody>{PERIODS.map((pp, p) => <tr key={pp.label}>
      <th className="align-top px-1 py-1 text-left font-semibold text-foreground-800">{pp.label}<span className="block text-[10px] font-normal text-foreground-500">{PART_TEXT[p]}</span></th>
      {days.map((d) => {
        const list = inSlot(d, p), f = slotFree(all, staff, locations, hours, d, p, location);
        const fr = f.rooms.filter((x) => x.free).length, ft = f.trainers.filter((x) => x.free).length;
        const bad = list.some((c) => problems.some((x) => x.cls.id === c.id && x.tone === "red"));
        return <td key={d} className="align-top"><div data-testid="rc-box" className={`flex min-h-36 flex-col gap-1 rounded-lg border p-1.5 ${bad ? "border-red-300 bg-red-50/50" : list.length ? "border-primary-200 bg-white" : "border-background-200 bg-background-50"}`}>
          <button type="button" onClick={() => setPopup({ kind: "slot", date: d, period: p })} className="flex flex-col items-start gap-0.5 text-left" title="Manage this time">
            <b className={list.length ? "text-foreground-900" : "font-normal text-foreground-400"}>{list.length ? `${list.length} class${list.length === 1 ? "" : "es"}` : "No classes"}</b>
            {showFree ? <span className="rounded bg-emerald-100 px-1 text-right text-[10px] font-semibold leading-tight text-emerald-800">{fr} room{fr === 1 ? "" : "s"} · {ft} trainer{ft === 1 ? "" : "s"} free</span> : null}</button>
          <div className={span === "day" ? "grid gap-1 sm:grid-cols-2 xl:grid-cols-3" : "space-y-1"}>{list.map(box)}</div>
          <button type="button" onClick={() => setPopup({ kind: "slot", date: d, period: p })} data-testid="rc-box-manage"
            className="mt-auto flex items-center justify-center gap-1 rounded-md border border-primary-300 bg-primary-50 px-1 py-0.5 text-[11px] font-semibold text-primary-800 hover:bg-primary-100"><i className="ri-settings-3-line" aria-hidden="true" />Manage</button>
        </div></td>;
      })}
    </tr>)}</tbody>
  </table>;
  const hoursClosed = () => { setPopup(null); setHours({}); setHoursKey((k) => k + 1); void load(); };
  const fsel = (label: string, icon: string, cur: string, set: (v: string) => void, opts: [string, string][]) => <label className={`inline-flex max-w-[15rem] items-center gap-1 rounded-lg border px-2 py-1.5 ${cur ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 bg-white text-foreground-800"}`}>
    <i className={`${icon} ${cur ? "text-primary-600" : "text-foreground-500"}`} aria-hidden="true" />
    <SearchableSelect aria-label={label} value={cur} onChange={(e) => set(e.target.value)} className="min-w-0 truncate bg-transparent font-semibold outline-none">{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SearchableSelect></label>;
  const seg = (cur: string, set: (v: never) => void, opts: [string, string][]) => <div className="flex rounded-lg bg-background-200 p-0.5 text-xs font-semibold">
    {opts.map(([v, l]) => <button key={v} type="button" aria-pressed={cur === v} onClick={() => set(v as never)} className={`rounded-md px-2.5 py-1 ${cur === v ? "bg-white text-foreground-950 shadow-sm" : "text-foreground-600"}`}>{l}</button>)}</div>;
  const tile = (v: string | number, label: string, tone = "") => <div className={`rounded-lg border px-3 py-2 ${tone || "border-background-200 bg-white"}`}><p className="text-lg font-bold leading-tight">{v}</p><p className="text-xs opacity-80">{label}</p></div>;

  return <SidePopups><div className="mx-auto max-w-[1500px] space-y-3 pb-10" data-testid="resource-calendar">
    <div className="flex flex-wrap items-end gap-3">
      <div><p className="text-xs text-foreground-500">Resources</p><h1 className="text-xl font-bold text-foreground-950">Resource calendar</h1></div>
      <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
        <div className="flex items-center rounded-lg border border-background-300 bg-white">
          <button type="button" aria-label="Earlier" onClick={() => go(-1)} className="px-2 py-1.5"><i className="ri-arrow-left-s-line" /></button>
          <span className="min-w-[9rem] px-1 text-center font-semibold">{rangeText}</span>
          <button type="button" aria-label="Later" onClick={() => go(1)} className="px-2 py-1.5"><i className="ri-arrow-right-s-line" /></button></div>
        <button type="button" onClick={() => setAnchor(todayIso())} className="rounded-lg border border-background-300 bg-white px-3 py-1.5 font-semibold">Today</button>
        {seg(layout, (v: "timetable" | "boxes" | "rows") => { setLayout(v); if (v === "timetable") setView("rooms"); }, [["timetable", "Timetable"], ["boxes", "Boxes"], ["rows", "By resource"]])}
        {layout === "rows" ? seg(view, setView, [["rooms", "Rooms"], ["trainers", "Trainers"], ["batches", "Batches"]]) : null}
        {view === "rooms" ? <div data-testid="rc-room-kind">{seg(roomKind, setRoomKind, [["theory", "Theory rooms"], ["practical", "Practical rooms"]])}</div> : null}
        {seg(span, setSpan, [["day", "Day"], ["week", "Week"], ["month", "Month"]])}
        <button type="button" onClick={() => setPopup({ kind: "hours", noun: view === "rooms" ? "room" : "trainer", id: null, name: "" })} className="rounded-lg border border-background-300 bg-white px-3 py-1.5 font-semibold"><i className="ri-time-line" /> Hours &amp; time off</button>
        <button type="button" onClick={() => setPopup({ kind: "holidays" })} className="rounded-lg border border-background-300 bg-white px-3 py-1.5 font-semibold"><i className="ri-sun-line" /> Holidays</button>
        {/* NEW-BATCH-FROM-CALENDAR (owner, 2026-12-07: "not only catch-up but prereq and regular batch also can be scheduled from here"). */}
        <button type="button" onClick={() => setRequestsOpen(true)} data-testid="rc-requests"
          className={`rounded-lg border px-3 py-1.5 font-semibold ${waitingCount ? "border-red-600 bg-red-600 text-white" : "border-background-300 bg-white text-foreground-700"}`}>
          <i className="ri-inbox-line mr-1" aria-hidden="true" />Requests{waitingCount ? ` · ${waitingCount}` : ""}</button>
        <button type="button" onClick={() => setPopup({ kind: "new_batch" })} data-testid="rc-new-batch" className="rounded-lg bg-primary-600 px-3 py-1.5 font-semibold text-white hover:bg-primary-700"><i className="ri-add-line" /> New batch</button>
      </div>
    </div>

    <div className="grid grid-cols-2 gap-2 text-foreground-950 sm:grid-cols-3 lg:grid-cols-6">
      {tile(sessions, span === "day" ? "Classes with students that day" : `Classes with students this ${span}`)}
      {tile(`${roomUse}%`, "Room use (7am–10pm)")}
      {tile(`${Math.round(trainerHours)} h`, "Trainer hours")}
      {tile(clashes, "Clashes to fix", clashes ? "border-red-200 bg-red-50 text-red-800" : "")}
      {tile(noTrainer, `Class${noTrainer === 1 ? "" : "es"} without a trainer`, noTrainer ? "border-amber-200 bg-amber-50 text-amber-900" : "")}
      {tile(waiting, "Waiting for a new time", waiting ? "border-sky-200 bg-sky-50 text-sky-900" : "")}
    </div>

    {/* // rule-policy: technical calendar-filters 2026-12-10 owner (CALENDAR-FILTERS): which classes show; display only, no configurable value. */}
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="rc-filters">
      <label className="relative min-w-[12rem] flex-1 sm:max-w-xs"><i className="ri-search-line absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search batch, unit or trainer" aria-label="Search" data-testid="rc-search"
          className="w-full rounded-lg border border-background-300 bg-white py-1.5 pl-8 pr-2" /></label>
      {fsel("Location", "ri-map-pin-line", location, setLocation, [["", "All locations"], ...locations.map((l) => [l.name, l.name] as [string, string])])}
      {fsel("Course", "ri-book-2-line", course, setCourse, [["", "All courses"], ...courses.map(([code, name]) => [code, `${code} ${name}`] as [string, string])])}
      {fsel("Trainer", "ri-user-star-line", trainerF, setTrainerF, [["", "All trainers"], ...staff.filter((x) => x.isTrainer).map((x) => [x.id, x.name] as [string, string])])}
      {fsel("Room", "ri-door-open-line", roomF, setRoomF, [["", "All rooms"], ...locations.filter((l) => !location || l.name === location).flatMap((l) => l.rooms.filter((r) => r.isActive).map((r) => [r.id, location ? r.name : `${r.name} · ${l.name}`] as [string, string]))])}
      <button type="button" aria-pressed={onlyProblems} onClick={() => setOnlyProblems((v) => !v)} disabled={!problems.length && !onlyProblems} data-testid="rc-only-problems"
        className={`rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-50 ${onlyProblems ? "border-red-600 bg-red-600 text-white" : "border-red-200 bg-red-50 text-red-700"}`}>
        <i className="ri-error-warning-line mr-1" aria-hidden="true" />{problemIds.size} problem{problemIds.size === 1 ? "" : "s"}</button>
      {filtered ? <button type="button" onClick={clearFilters} className="font-semibold text-primary-700 hover:underline" data-testid="rc-clear">Clear</button> : null}
      <button type="button" onClick={() => setPopup({ kind: "more" })} className="ml-auto rounded-lg border border-background-300 bg-white px-3 py-1.5 font-semibold text-foreground-700" data-testid="rc-more">
        <i className="ri-settings-3-line mr-1" aria-hidden="true" />More{!showFree || !showTentative || parts.some((x) => !x) ? <span className="ml-1 inline-block h-2 w-2 rounded-full bg-primary-600" /> : null}</button>
    </div>
    {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{notice} <button type="button" className="ml-2 text-xs underline" onClick={() => setNotice("")}>Close</button></p> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_330px]">
      <div className="min-w-0 overflow-x-auto rounded-xl border border-background-200 bg-white">
        {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton while the classes load; no configurable value. */}
        {classes === null ? <div className="p-3"><LoadingState variant="table" rows={6} columns={8} label="Loading the classes" /></div> : span === "month" && layout !== "rows" ? monthBoxes() : span === "month" ? <MonthGrid days={days} rows={rows} visible={visible} inRow={inRow} problemIds={problemIds} rowButton={rowButton}
          onDay={(d) => { setAnchor(d); setSpan("day"); }} /> : layout === "timetable" ? timetable() : layout === "boxes" ? boxGrid() :
        <table className={`w-full border-separate border-spacing-1 ${span === "week" ? "min-w-[1050px]" : "min-w-[560px]"} table-fixed`}>
          <thead><tr>
            <th className="sticky left-0 z-10 w-36 bg-white px-2 py-1.5 text-left text-[10px] font-normal text-foreground-400">{span === "week" ? "Morning · Afternoon · Evening, top to bottom" : ""}</th>
            {/* // rule-policy: technical calendar-look-like-cohorts 2026-12-10 owner (CALENDAR-LOOK-LIKE-COHORTS): layout only; no configurable value. */}
            {span === "week" ? days.map((d) => <th key={d} className={`rounded-md py-1 text-center text-xs font-semibold uppercase tracking-wide ${d === todayIso() ? "bg-primary-600 text-white" : "text-foreground-500"}`}>
              <button type="button" className="hover:underline" onClick={() => { setAnchor(d); setSpan("day"); }}>{dayLabel(d)}{d === todayIso() ? " · today" : ""}</button></th>)
              : PERIODS.map((p) => <th key={p.label} className="py-1 text-center text-xs font-semibold uppercase tracking-wide text-foreground-500">{p.label}</th>)}
          </tr></thead>
          <tbody>{rows.map((g) => [
            <tr key={`g${g.group}`}><td colSpan={span === "week" ? 8 : 4} className="rounded-md bg-background-100 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{g.group}</td></tr>,
            ...g.items.map((r) => <tr key={`${g.group}${r.id}`} className="align-top">
              <td className="sticky left-0 z-10 rounded-lg border border-background-200 bg-white px-2 py-1.5 text-xs font-semibold text-foreground-900">
                <i className={`${view === "rooms" ? "ri-door-open-line" : view === "trainers" ? "ri-user-star-line" : "ri-team-line"} mr-1 text-foreground-500`} aria-hidden="true" />{rowButton(r)}{r.sub ? <span className="block text-[10px] font-normal text-foreground-400">{r.sub}</span> : null}</td>
              {/* // rule-policy: technical calendar-look-like-cohorts 2026-12-10 owner (CALENDAR-LOOK-LIKE-COHORTS): layout only; no configurable value. */}
              {span === "week" ? days.map((d) => <td key={d} className={`rounded-lg p-0.5 ${d === todayIso() ? "bg-primary-50/60" : ""}`}><div className="space-y-1">{PERIODS.map((_, p) => <div key={p}>{cell(r.id, d, p)}</div>)}</div></td>)
                : PERIODS.map((_, p) => <td key={p} className="p-0.5">{cell(r.id, anchor, p)}</td>)}
            </tr>)])}
            {!rows.length ? <tr><td colSpan={8} className="p-6 text-sm text-foreground-500">Nothing to show for these filters.</td></tr> : null}
          </tbody>
        </table>}
        <p className="border-t border-background-200 px-3 py-2 text-[11px] text-foreground-500">Click a class to see it and change it · a day&rsquo;s name opens that day · &ldquo;free&rdquo; shows who can teach then.</p>
      </div>

      <div className="space-y-3" ref={panelRef}>
        {sel ? <ClassPanel c={sel} problems={problems.filter((p) => p.cls.id === sel.id)} onClose={() => pick(null)} onAction={(kind, only) => setDialog({ kind, cls: sel, only })} onPopup={setPopup} onRequests={() => setRequestsOpen(true)} /> : null}
        {freeSlot ? <FreePanel slot={freeSlot} view={view} all={all} staff={staff} locations={locations} hours={hours} onClose={() => setFreeSlot(null)} onPopup={setPopup}
          waiting={problems.filter((p) => p.fix === "cant_run").map((p) => p.cls)} onMove={(c) => { setFreeSlot(null); pick(c.id); setDialog({ kind: "reschedule", cls: c }); }} /> : null}
        <div className="rounded-xl border border-background-200 bg-white">
          <p className="flex items-center gap-2 border-b border-background-200 px-3 py-2 text-sm font-semibold text-foreground-950">Needs attention
            <span className={`rounded-full px-1.5 text-xs text-white ${problems.length ? "bg-red-600" : "bg-green-600"}`}>{problems.length}</span></p>
          {problems.length ? <ul className="max-h-[420px] divide-y divide-background-100 overflow-y-auto text-sm" data-testid="rc-problems">{problems.slice(0, 60).map((p) =>
            <li key={p.key} className="flex items-start gap-2 px-3 py-2">
              <i className={`mt-0.5 ${p.tone === "red" ? "ri-error-warning-fill text-red-600" : p.tone === "amber" ? "ri-alert-fill text-amber-500" : "ri-time-fill text-sky-600"}`} aria-hidden="true" />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => pick(p.cls.id)}>
                <p className="font-semibold text-foreground-950">{p.title}</p>
                <p className="truncate text-xs text-foreground-500">{p.cls.unitCode ?? p.cls.courseCode} · {p.cls.cohortName ?? p.cls.batch} · {dayLabel(p.cls.date)} {clock(p.cls.start)}–{clock(p.cls.end)}</p></button>
              {realId(p.cls) ? <button type="button" onClick={() => fix(p)} className={`${btn} shrink-0 border border-primary-300 bg-primary-50 text-primary-800 hover:bg-primary-100`}>{p.fix === "requests" ? "Review" : p.fix === "open" ? "Open" : "Fix"}</button> : null}
            </li>)}</ul> : <p className="px-3 py-3 text-sm text-foreground-500">{classes === null ? <LoadingState variant="inline" label="Checking" /> : "Nothing to fix in this range."}</p>}
        </div>
        <div className="rounded-xl border border-background-200 bg-white px-3 py-2">
          <p className="text-sm font-semibold text-foreground-950">Trainer load {span === "day" ? "that day" : `this ${span}`}</p>
          {trainerLoad.length ? <div className="mt-2 space-y-1.5 text-xs">{trainerLoad.slice(0, 12).map((t) => {
            const pct = t.avail ? Math.min(100, Math.round((t.h / t.avail) * 100)) : 0;
            return <button key={t.id} type="button" className="block w-full text-left" title="Hours and time off" onClick={() => setPopup({ kind: "hours", noun: "trainer", id: t.id, name: t.name })}>
              <span className="flex justify-between"><span className="truncate">{t.name}</span><span className={t.avail && t.h > t.avail ? "font-semibold text-red-700" : ""}>{Math.round(t.h)}{t.avail ? ` / ${t.avail}` : ""} h</span></span>
              <span className="mt-0.5 block h-1.5 rounded bg-background-100"><span className={`block h-1.5 rounded ${pct >= 100 ? "bg-red-500" : pct >= 85 ? "bg-amber-500" : "bg-primary-500"}`} style={{ width: `${t.avail ? pct : 100}%`, opacity: t.avail ? 1 : 0.25 }} /></span>
            </button>;
          })}</div> : <p className="mt-1 text-xs text-foreground-500">No classes in this range.</p>}
          <p className="mt-2 text-[10px] text-foreground-400">Booked hours / hours open. Click a trainer to change their hours or time off.</p>
        </div>
      </div>
    </div>

    {popup?.kind === "batch" ? <Modal open title={`Batch week · ${popup.name}`} width="max-w-5xl" onClose={() => { setPopup(null); void load(); }}>
      <BatchWeekPanel batchId={popup.id} canManage end={null} onSaved={load} /></Modal> : null}
    {popup?.kind === "class_box" && popup.cls.cohortId ? <Modal open title={`${popup.cls.courseCode} · ${popup.cls.cohortName ?? popup.cls.batch} · ${dayLabel(popup.cls.date)} ${clock(popup.cls.start)}`} width="max-w-5xl"
      onClose={() => { setPopup(null); void load(); }}>
      <BatchSlotPlanner batchId={popup.cls.cohortId} courseId={popup.cls.courseId} from={null} onSaved={load} focusClass={{ id: popup.cls.id, date: popup.cls.date, start: popup.cls.start }} /></Modal> : null}
    {popup?.kind === "slot" ? <Modal open title={`${dayLabel(popup.date, true)} · ${PERIODS[popup.period].label}`} width="max-w-2xl" onClose={() => setPopup(null)}>
      <SlotDrawer list={inSlot(popup.date, popup.period)} free={slotFree(all, staff, locations, hours, popup.date, popup.period, location)} problems={problems} waiting={waitingList}
        onClass={(c) => { pick(c.id); if (realId(c) && c.cohortId && !c.tentative) setPopup({ kind: "class_box", cls: c }); else setPopup(null); }}
        // rule-policy: technical calendar-boxes 2026-12-10 owner (CALENDAR-BOXES): layout only; no configurable value.
        onCantRun={(c) => setDialog({ kind: "cant_run", cls: c })} onMove={(c) => setDialog({ kind: "reschedule", cls: c })} onCatchUp={() => setPopup({ kind: "catch_up" })} onChanged={(msg) => { if (msg) setNotice(msg); void load(); }} /></Modal> : null}
    {popup?.kind === "more" ? <Modal open title="More filters" width="max-w-md" onClose={() => setPopup(null)}>
      <div className="space-y-4 text-sm" data-testid="rc-more-drawer">
        <div><p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-foreground-500">Time of day</p>
          {PERIODS.map((pp, i) => <label key={pp.label} className="mb-1 flex items-center gap-2 rounded-lg border border-background-200 px-3 py-2"><input type="checkbox" checked={parts[i]}
            onChange={(e) => setParts((v) => v.map((x, j) => (j === i ? e.target.checked : x)))} /><b>{pp.label}</b><span className="text-xs text-foreground-500">{PART_TEXT[i]}</span></label>)}</div>
        <div><p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-foreground-500">Show</p>
          <label className="mb-1 flex items-center gap-2 rounded-lg border border-background-200 px-3 py-2"><input type="checkbox" checked={showFree} onChange={(e) => setShowFree(e.target.checked)} />Free rooms and trainers on each box</label>
          <label className="flex items-center gap-2 rounded-lg border border-background-200 px-3 py-2" title={TENTATIVE_TIP}><input type="checkbox" checked={showTentative} onChange={(e) => setShowTentative(e.target.checked)} data-testid="rc-show-tentative" />Tentative classes <span className="text-xs text-foreground-500">(no students yet)</span></label></div>
        <div className="flex gap-2 border-t border-background-200 pt-3"><button type="button" onClick={() => setPopup(null)} className={`${btn} bg-primary-600 text-white hover:bg-primary-700`}>Done</button>
          <button type="button" onClick={() => { setParts([true, true, true]); setShowFree(true); setShowTentative(true); }} className={`${btn} border border-background-300 hover:bg-background-100`}>Reset</button></div>
      </div></Modal> : null}
    {popup?.kind === "student" ? <Modal open title={popup.name} width="max-w-4xl" onClose={() => setPopup(null)}><StudentProfilePanel studentId={popup.id} editable={false} /></Modal> : null}
    {popup?.kind === "hours" ? <HoursPopup noun={popup.noun} id={popup.id} onClose={hoursClosed} /> : null}
    {popup?.kind === "holidays" ? <Modal open title="Holidays and term breaks" width="max-w-5xl" onClose={() => { setPopup(null); void load(); }}><LmsTermBreaksPage /></Modal> : null}
    {popup?.kind === "prereq" ? <Modal open title={`Prerequisite class · ${popup.name}`} width="max-w-4xl" onClose={() => { setPopup(null); void load(); }}>
      <PrerequisiteClassTab courseId={popup.courseId} canEdit onStudent={(id, name) => setPopup({ kind: "student", id, name })} /></Modal> : null}
    {popup?.kind === "new_batch" ? <Modal open title="New batch" width="max-w-md" onClose={() => setPopup(null)}>
      {/* // rule-policy: technical new-batch-from-calendar 2026-12-07 owner (NEW-BATCH-FROM-CALENDAR): opens the existing new-batch screens in popups; the server checks each batch. No configurable value. */}
      <div className="space-y-2" data-testid="rc-new-batch-choices">
        {([["cohorts", "ri-team-line", "Regular batch", "A CoE or VoE batch of a course: its classes follow the master calendar and its weekly class times."],
          ["cohorts", "ri-flag-line", "PreReq batch", "The course's prerequisite units, done before the Regular batch."],
          ["catch_up", "ri-refresh-line", "Catch-up batch", "Missed units for one or more students, on the days and times you pick."]] as const).map(([k, icon, label, text]) =>
          <button key={label} type="button" onClick={() => setPopup({ kind: k })} className="flex w-full items-start gap-3 rounded-xl border border-background-200 bg-white p-3 text-left hover:border-primary-300 hover:bg-primary-50">
            <i className={`${icon} mt-0.5 text-lg text-primary-600`} aria-hidden="true" />
            <span><b className="block text-sm text-foreground-900">{label}</b><span className="block text-xs text-foreground-600">{text}</span></span></button>)}
        <p className="text-xs text-foreground-500">Regular and PreReq batches are made from the course&rsquo;s cohort: pick the course, then New batch.</p>
      </div>
    </Modal> : null}
    {popup?.kind === "cohorts" ? <Modal open title="Intake / Batches · new batches" width="max-w-7xl" onClose={() => { setPopup(null); void load(); }}><CohortsPage embedded /></Modal> : null}
    {popup?.kind === "catch_up" ? <Modal open title="Catch-up batches" width="max-w-6xl" onClose={() => { setPopup(null); void load(); }}><LmsUnitBatchesPage type="catchup" /></Modal> : null}
    {requestsOpen ? <Drawer title="Requests waiting for an Admin" onClose={() => setRequestsOpen(false)} testId="rc-requests-drawer">
      {/* // rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): requests and exceptions shown and approved from the Resource calendar; server checks every decision; no configurable value. */}
      <div className="p-4 sm:p-5"><ScheduleApprovalsPage embedded onChanged={() => { void load(); void loadRequests(); }} /></div>
    </Drawer> : null}
    {dialog?.kind === "reschedule" ? <RescheduleClassDialog sessionId={dialog.cls.id} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "cant_run" ? <CantRunDialog sessionId={dialog.cls.id} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "resources" && dialog.cls.cohortId ? <BatchResourcesDialog batchId={dialog.cls.cohortId} sessionId={dialog.cls.id} sessionDate={dialog.cls.date} only={dialog.only}
      title={`Room / trainer · ${dialog.cls.courseCode} ${dialog.cls.cohortName ?? dialog.cls.batch}`} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "register" ? <TrainerAttendanceDialog sessionId={dialog.cls.id} title={`${dayLabel(dialog.cls.date)} ${clock(dialog.cls.start)}–${clock(dialog.cls.end)} · ${dialog.cls.unitCode ?? ""} · ${dialog.cls.courseCode} ${dialog.cls.cohortName ?? dialog.cls.batch}`}
      onClose={() => { setDialog(null); void load(); }} onSaved={() => undefined} side /> : null}
  </div></SidePopups>;
}

// rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): the class panel opens the room / trainer dialog; batch_resources_set holds the rules.
function ClassPanel({ c, problems, onClose, onAction, onPopup, onRequests }: { c: Cls; problems: Problem[]; onClose: () => void; onAction: (k: "reschedule" | "cant_run" | "register" | "resources", only?: "trainer" | "room") => void; onPopup: (p: Popup) => void; onRequests: () => void }) {
  const [students, setStudents] = useState<ClassStudent[] | null>(null);
  const [showStudents, setShowStudents] = useState(false);
  useEffect(() => { setStudents(null); setShowStudents(false); }, [c.id]);
  useEffect(() => {
    if (!showStudents || students) return;
    if (!realId(c)) { setStudents((c.studentList ?? []).map((x) => ({ id: x.id, name: x.name, email: x.email, joined: null, carryOver: false, prereqFirst: false, status: "active", mark: null }))); return; }
    let ok = true;
    loadClassStudents(c.id).then((r) => { if (ok) setStudents(r); }).catch(() => { if (ok) setStudents([]); });
    return () => { ok = false; };
  }, [showStudents, students, c]);
  const real = realId(c);
  const row = (k: string, v: React.ReactNode) => <><dt className="text-foreground-500">{k}</dt><dd className="min-w-0 text-foreground-950">{v}</dd></>;
  // EASY-CHANGE (owner 2026-12-13): a Change button beside the room and the trainer opens the simple change drawer on that tab.
  // rule-policy: technical easy-change 2026-12-13 owner (EASY-CHANGE): shown for a class with a batch and students; the database checks; no configurable value.
  const canChange = !!c.cohortId && !c.tentative;
  const change = (what: "trainer" | "room") => canChange ? <button type="button" onClick={() => onAction("resources", what)} data-testid={`rc-change-${what}`}
    className="ml-2 rounded border border-primary-300 bg-primary-50 px-1.5 py-0.5 text-[11px] font-semibold text-primary-800 hover:bg-primary-100">Change</button> : null;
  return <div className="rounded-xl border-2 border-primary-300 bg-white" data-testid="rc-panel">
    <div className="flex items-start justify-between gap-2 border-b border-background-200 px-3 py-2">
      <div className="min-w-0"><p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-primary-700">{KIND[c.kind].label} · {c.type}{c.tentative ? <TentativeTag className="text-foreground-600" /> : realId(c) ? <span className="rounded-full bg-green-50 px-1.5 text-[10px] normal-case text-green-800" data-testid="rc-panel-booked">Booked</span> : null}</p>
        {c.tentative ? <p className="mt-0.5 text-xs text-foreground-600" data-testid="rc-panel-tentative">{TENTATIVE_TIP}</p> : null}
        <p className="font-semibold text-foreground-950">{c.unitCode ?? c.courseCode} · {dayLabel(c.date)} · {clock(c.start)}–{clock(c.end)}</p>
        <p className="truncate text-xs text-foreground-500">{c.courseCode} · {c.cohortName ?? c.batch} · {Math.round(hrs(c) * 100) / 100} h</p></div>
      <button type="button" aria-label="Close" onClick={onClose} className="text-foreground-400 hover:text-foreground-700"><i className="ri-close-line text-lg" /></button>
    </div>
    {problems.length ? <ul className="space-y-1 border-b border-background-200 px-3 py-2 text-xs">{problems.map((p) => <li key={p.key} className={p.tone === "red" ? "text-red-700" : p.tone === "amber" ? "text-amber-800" : "text-sky-800"}><i className="ri-error-warning-line mr-1" />{p.title}</li>)}
      {problems.some((p) => p.fix === "requests") ? <li><button type="button" onClick={onRequests} data-testid="rc-panel-requests" className="font-semibold text-primary-700 hover:underline">Review the requests ›</button></li> : null}</ul> : null}
    <dl className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1 px-3 py-2 text-sm">
      {row("Unit", c.unitName ?? "—")}
      {row("Room", <>{c.room ? <button type="button" title="Hours and time off" className="text-left hover:text-primary-700 hover:underline" onClick={() => c.roomId && onPopup({ kind: "hours", noun: "room", id: c.roomId, name: c.room ?? "" })}>{c.room}{c.campus ? ` · ${c.campus}` : ""}</button> : <span className="text-amber-800">No room</span>}{change("room")}</>)}
      {row("Trainer", c.trainers.length ? <span className="flex flex-wrap gap-x-2">{c.trainers.map((t) => <button key={t.id} type="button" title="Hours and time off" className="text-left hover:text-primary-700 hover:underline"
        onClick={() => onPopup({ kind: "hours", noun: "trainer", id: t.id, name: t.name })}>{t.name}</button>)}{change("trainer")}</span> : <span className="text-amber-800">No trainer{change("trainer")}</span>)}
      {row("Students", <button type="button" disabled={!c.students} onClick={() => setShowStudents((v) => !v)} className="text-left font-semibold text-primary-700 hover:underline disabled:text-foreground-950 disabled:no-underline">
        {c.students}{c.capacity ? ` of ${c.capacity}` : ""}{c.students ? (showStudents ? " · hide" : " · show") : ""}</button>)}
      {row("Register", c.attendance ? (c.attendance === "final" ? "Final" : c.attendance) : c.date <= todayIso() ? "Not marked yet" : "Not due yet")}
    </dl>
    {showStudents ? <ul className="mx-3 mb-2 max-h-40 divide-y divide-background-100 overflow-y-auto rounded border border-background-200 text-xs">
      {students === null ? <li className="px-2 py-1.5"><LoadingState variant="inline" label="Loading the students" /></li> : students.map((s) => <li key={s.id} className="flex justify-between gap-2 px-2 py-1">
        <button type="button" onClick={() => onPopup({ kind: "student", id: s.id, name: s.name })} className="truncate text-left text-primary-700 hover:underline">{s.name}</button>{s.mark ? <span className="capitalize text-foreground-500">{s.mark}</span> : null}</li>)}
    </ul> : null}
    <div className="grid grid-cols-2 gap-1.5 border-t border-background-200 p-3">
      {real ? <>
        <button type="button" onClick={() => onAction("reschedule")} className={`${btn} bg-primary-600 text-white hover:bg-primary-700`}><i className="ri-calendar-event-line" />Reschedule</button>
        <button type="button" onClick={() => onAction("register")} disabled={c.date > todayIso() || !c.unitCode} title={c.date > todayIso() ? "The register opens on the day" : ""} className={`${btn} border border-background-300 hover:bg-background-100`}><i className="ri-checkbox-circle-line" />Register</button>
        <button type="button" disabled={!c.cohortId} onClick={() => c.cohortId && onPopup({ kind: "batch", id: c.cohortId, name: `${c.courseCode} · ${c.cohortName ?? c.batch}` })} className={`${btn} border border-background-300 hover:bg-background-100`}><i className="ri-team-line" />Batch week</button>
        <button type="button" onClick={() => onAction("cant_run")} className={`${btn} border border-red-200 text-red-700 hover:bg-red-50`}><i className="ri-calendar-close-line" />Can&rsquo;t run…</button>
        {/* RESOURCES-FOLLOW-STUDENTS (owner 2026-12-09): the same room / trainer dialog as the batch page; a class with no students books nothing. */}
        <button type="button" disabled={!c.cohortId || c.tentative} title={c.tentative ? "No students: a room and trainer are given when a student joins" : ""} onClick={() => onAction("resources")} data-testid="rc-resources"
          className={`${btn} col-span-2 border border-primary-300 bg-primary-50 text-primary-800 hover:bg-primary-100 disabled:opacity-50`}><i className="ri-door-open-line" />Room / trainer…</button>
        {/* BATCH-DRAWER (owner 2026-12-09): the class's actions in the batch drawer (date, time, room, trainer, cancel; Override with a reason). */}
        {c.cohortId ? <Link to={`/admin/lms/batch/${c.cohortId}?tab=classes&class=${c.id}`} data-testid="rc-class-actions"
          className={`${btn} col-span-2 border border-background-300 hover:bg-background-100`}><i className="ri-more-fill" />Class actions (batch)…</Link> : null}
      </> : <><p className="col-span-2 text-xs text-foreground-600">A late joiners&rsquo; prerequisite class: its trainer, room and weekly times are set on the course&rsquo;s prerequisite class.</p>
        <button type="button" disabled={!c.courseId} onClick={() => c.courseId && onPopup({ kind: "prereq", courseId: c.courseId, name: `${c.courseCode} ${c.courseName}` })} className={`${btn} col-span-2 bg-primary-600 text-white hover:bg-primary-700`}><i className="ri-settings-3-line" />Prerequisite class</button></>}
    </div>
  </div>;
}

const PART_TEXT = ["before 12pm", "12pm – 5pm", "after 5pm"];
type Free = { rooms: { id: string; name: string; free: boolean; by?: string; capacity?: number | null }[]; trainers: { id: string; name: string; free: boolean; by?: string }[] };
// rule-policy: technical calendar-boxes 2026-12-10 owner (CALENDAR-BOXES): layout only; the free / busy marks are display, the moves are checked by the server. No configurable value.
/** Rooms and trainers free or busy in that day's part (a cancelled or tentative class holds nothing; a trainer off or outside their Bookings hours is busy). */
function slotFree(all: Cls[], staff: StaffOption[], locations: LocationRooms[], hours: Record<string, { avail: AvailabilityRow[]; off: TimeOffRow[] }>, date: string, period: number, location: string): Free {
  const lo = PERIODS[period].from, hi = PERIODS[period + 1]?.from ?? 24 * 60, wd = isoDow(date);
  const busy = all.filter((c) => live(c) && !c.tentative && c.date === date && toMin(c.start) < hi && toMin(c.end) > lo);
  const what = (c: Cls) => `${c.unitCode ?? c.courseCode} · ${c.cohortName ?? c.batch} ${clock(c.start)}`;
  const offWhy = (id: string) => { const h = hours[id]; if (!h) return "";
    if (h.off.some((o) => o.start.slice(0, 10) <= date && date <= o.end.slice(0, 10))) return "Time off";
    return h.avail.length && !h.avail.some((r) => r.weekday === wd && toMin(r.start) < hi && toMin(r.end) > lo) ? "Not working then" : ""; };
  const rooms = locations.filter((l) => !location || l.name === location).flatMap((l) => l.rooms.filter((r) => r.isActive).map((r) => {
    const c = busy.find((x) => x.roomId === r.id); return { id: r.id, name: r.name, free: !c, by: c ? what(c) : undefined, capacity: r.capacity }; }));
  const trainers = staff.filter((s) => s.isTrainer).map((s) => { const c = busy.find((x) => x.trainers.some((t) => t.id === s.id)), off = c ? "" : offWhy(s.id);
    return { id: s.id, name: s.name, free: !c && !off, by: c ? what(c) : off || undefined }; });
  return { rooms, trainers };
}

// CALENDAR-MANAGE (owner 2026-12-10: "allow to assign trainer to course, add batch and also rooms from here"): the Manage drawer of a box
// lists its classes (Change / Can't run), every trainer and room free or busy with the courses of these classes they are on, a quick
// "+ add to <course>" for a free trainer when a class here has none, "+ Add trainer / room to a course" (the course's own trainer / room
// drawers) and "+ Add batch here" (course, intake side, Regular / PreReq, then the week step that suggests and checks the times).
// rule-policy: technical calendar-manage 2026-12-10 owner (CALENDAR-MANAGE): the Manage drawer calls course_trainers_set / course_rooms_set (through the course drawers) and the parallel batch step; the database checks each. No configurable value.
function SlotDrawer({ list, free, problems, waiting, onClass, onCantRun, onMove, onCatchUp, onChanged }: { list: Cls[]; free: Free; problems: Problem[]; waiting: Cls[];
  onClass: (c: Cls) => void; onCantRun: (c: Cls) => void; onMove: (c: Cls) => void; onCatchUp: () => void; onChanged: (msg?: string) => void }) {
  const fr = free.rooms.filter((x) => x.free).length, ft = free.trainers.filter((x) => x.free).length;
  const here = useMemo(() => [...new Map(list.filter((c) => c.courseId).map((c) => [c.courseId!, c.courseCode])).entries()].map(([id, code]) => ({ id, code })), [list]);
  const [mode, setMode] = useState<null | "batch" | "trainer" | "room">(null);
  const [allCourses, setAllCourses] = useState<RtoCourse[] | null>(null);
  const [groups, setGroups] = useState<{ id: string; courseId: string; calendar: string; name: string }[] | null>(null);
  const [pc, setPc] = useState(""), [grp, setGrp] = useState(""), [bType, setBType] = useState<"regular" | "prerequisite">("regular");
  const [drawer, setDrawer] = useState<null | { kind: "trainers" | "rooms"; courseId: string } | { kind: "batch"; groupId: string; type: "regular" | "prerequisite" }>(null);
  const [onCourse, setOnCourse] = useState<{ t: Record<string, string[]>; r: Record<string, string[]> }>({ t: {}, r: {} });
  const [version, setVersion] = useState(0);
  const [added, setAdded] = useState<{ name: string; cls: Cls } | null>(null);
  const [busy, setBusy] = useState(""), [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    // rule-policy: technical calendar-manage 2026-12-10 owner (CALENDAR-MANAGE): display and the course drawers; no configurable value.
    void Promise.all(here.map(async (c) => ({ code: c.code, t: (await courseTrainersCached(c.id)).filter((x) => x.status === "confirmed").map((x) => x.staffId), r: ((await courseRooms(c.id).catch(() => null)) ?? []).map((x) => x.roomId) })))
      .then((rows) => { if (!live) return; const t: Record<string, string[]> = {}, r: Record<string, string[]> = {};
        for (const row of rows) { for (const id of row.t) (t[id] ??= []).push(row.code); for (const id of row.r) (r[id] ??= []).push(row.code); }
        setOnCourse({ t, r }); });
    return () => { live = false; };
  }, [here, version]);
  useEffect(() => {
    if (!mode || allCourses) return;
    rto<RtoCourse[]>("course_list").then(setAllCourses).catch((e: Error) => setErr(e.message));
    void supabase.rpc("cohort_groups_overview").then(({ data }) => setGroups(((data ?? []) as { id: string; courseId: string; calendar: string; name: string }[])));
  }, [mode, allCourses]);
  const courseOpts = useMemo(() => { const ids = new Set(here.map((c) => c.id));
    return [...here.map((c) => ({ id: c.id, label: `${c.code} (a class here)` })), ...(allCourses ?? []).filter((c) => !ids.has(c.id)).map((c) => ({ id: c.id, label: `${c.code} ${c.name}` }))]; }, [here, allCourses]);
  const openMode = (m: "batch" | "trainer" | "room") => { setMode(mode === m ? null : m); setPc(here[0]?.id ?? ""); setGrp(""); setErr(""); };
  const noTrainer = list.find((c) => !c.tentative && !c.trainers.length && c.courseId);
  const addToCourse = async (t: Free["trainers"][number], c: Cls) => {
    setBusy(t.id); setErr("");
    try { await courseTrainersSet(c.courseId!, t.id, "confirmed"); forgetCourseTrainers(c.courseId!); setAdded({ name: t.name, cls: c }); setVersion((v) => v + 1); onChanged(); }
    catch (x) { setErr(x instanceof Error ? x.message : String(x)); } finally { setBusy(""); }
  };
  const sel = "w-full rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm";
  const sec = "mb-1 mt-4 flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide text-foreground-500";
  const addBtn = (m: "batch" | "trainer" | "room", label: string) => <button type="button" onClick={() => openMode(m)} aria-expanded={mode === m} data-testid={`rc-slot-add-${m}`}
    className="rounded-md border border-primary-300 bg-primary-50 px-2 py-0.5 text-[11px] font-bold normal-case tracking-normal text-primary-800 hover:bg-primary-100"><i className="ri-add-line" aria-hidden="true" />{label}</button>;
  const coursePick = <label className="block text-xs font-semibold text-foreground-600">Course<SearchableSelect value={pc} onChange={(e) => { setPc(e.target.value); setGrp(""); }} className={sel}>
    <option value="">Pick a course…</option>{courseOpts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</SearchableSelect></label>;
  const res = (x: Free["rooms"][number], icon: string, codes: string[] | undefined, extra?: React.ReactNode) => <li key={x.id} title={x.by} className="flex items-start justify-between gap-1 rounded-md border border-background-200 bg-white px-2 py-1 text-xs">
    <span className="min-w-0"><i className={`${icon} mr-1 text-foreground-500`} aria-hidden="true" /><b>{x.name}</b>
      {/* // rule-policy: technical calendar-manage 2026-12-10 owner (CALENDAR-MANAGE): display and the course drawers; no configurable value. */}
      <span className="block truncate text-[10px] text-foreground-500">{[x.capacity ? `holds ${x.capacity}` : "", codes?.length ? `on ${codes.join(" · ")}` : here.length ? "not on these courses" : ""].filter(Boolean).join(" · ")}</span>
      {x.by ? <span className={`block truncate text-[10px] ${x.free ? "text-foreground-500" : "text-red-700"}`}>{x.free ? x.by : `Busy: ${x.by}`}</span> : null}{extra}</span>
    <span className={`shrink-0 rounded px-1 text-[10px] font-bold ${x.free ? "bg-emerald-100 text-emerald-800" : "bg-red-600 text-white"}`}>{x.free ? "Free" : "Busy"}</span></li>;
  return <div className="text-sm" data-testid="rc-slot-drawer">
    <p className="text-foreground-600">{list.length} class{list.length === 1 ? "" : "es"} · {fr} room{fr === 1 ? "" : "s"} and {ft} trainer{ft === 1 ? "" : "s"} free</p>
    {err ? <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{err}</p> : null}
    <div className={sec}><span>Classes at this time</span>{addBtn("batch", "Add batch here")}</div>
    {mode === "batch" ? <div className="mb-2 space-y-2 rounded-xl border-2 border-primary-200 bg-primary-50/40 p-3" data-testid="rc-slot-batch-form">
      <div className="grid gap-2 sm:grid-cols-2">{coursePick}
        <label className="block text-xs font-semibold text-foreground-600">Intake<SearchableSelect value={grp} onChange={(e) => setGrp(e.target.value)} disabled={!pc} className={sel}>
          <option value="">{groups === null ? "Loading…" : "Pick an intake…"}</option>{(groups ?? []).filter((g) => g.courseId === pc).map((g) => <option key={g.id} value={g.id}>{g.calendar.toUpperCase()} · {g.name}</option>)}</SearchableSelect></label>
        <label className="block text-xs font-semibold text-foreground-600">Kind<SearchableSelect value={bType} onChange={(e) => setBType(e.target.value as "regular" | "prerequisite")} className={sel}>
          <option value="regular">Regular</option><option value="prerequisite">PreReq</option></SearchableSelect></label></div>
      {pc && groups && !groups.some((g) => g.courseId === pc) ? <p className="text-xs text-amber-800">This course has no intake yet: finish its setup first.</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!grp} onClick={() => setDrawer({ kind: "batch", groupId: grp, type: bType })} className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} data-testid="rc-slot-batch-next">Next: plan its week</button>
        <button type="button" onClick={onCatchUp} className={`${btn} border border-background-300 bg-white hover:bg-background-100`}>Catch-up batch instead</button>
        <button type="button" onClick={() => setMode(null)} className="text-xs font-semibold text-foreground-600 hover:underline">Cancel</button></div>
      <p className="text-[11px] text-foreground-500">The next step suggests the batch&rsquo;s class times and checks rooms and trainers; nothing is made until you create it there.</p>
    </div> : null}
    {!list.length ? <p className="rounded-lg border border-background-200 bg-background-50 p-3 text-xs text-foreground-600">No classes at this time.</p> : <ul className="space-y-1.5">
      {list.map((c) => { const pr = problems.filter((x) => x.cls.id === c.id), red = pr.some((x) => x.tone === "red");
        return <li key={c.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-l-4 px-2 py-1.5 ${KIND[c.kind].tone} ${red ? "ring-1 ring-red-400" : ""}`}>
          <button type="button" onClick={() => onClass(c)} className="min-w-0 flex-1 text-left">
            <b className="block text-foreground-950">{clock(c.start)}–{clock(c.end)} · {c.unitCode ?? c.courseCode} · {c.cohortName ?? c.batch}{c.tentative ? <TentativeTag className="ml-1" /> : null}</b>
            <span className="flex flex-wrap gap-x-2 text-xs text-foreground-700"><span><i className="ri-user-star-line mr-0.5" aria-hidden="true" />{c.trainers.map((t) => t.name).join(", ") || (c.tentative ? "Given when a student joins" : "No trainer")}</span>
              <span><i className="ri-door-open-line mr-0.5" aria-hidden="true" />{c.room ?? (c.tentative ? "Given when a student joins" : "No room")}</span>
              <span><i className="ri-group-line mr-0.5" aria-hidden="true" />{c.students}{c.capacity ? ` of ${c.capacity}` : ""}</span></span>
            {pr.length ? <span className="mt-0.5 block text-[11px] font-semibold text-red-700">{pr.map((x) => x.title).join(" · ")}</span> : null}</button>
          <span className="flex gap-1">
            <button type="button" onClick={() => onClass(c)} className={`${btn} border border-primary-300 bg-white text-primary-800 hover:bg-primary-50`}><i className="ri-edit-line" aria-hidden="true" />Change</button>
            {realId(c) ? <button type="button" onClick={() => onCantRun(c)} className={`${btn} border border-red-200 bg-white text-red-700 hover:bg-red-50`}>Can&rsquo;t run</button> : null}</span>
        </li>; })}</ul>}
    <div className={sec}><span>Trainers</span>{addBtn("trainer", "Add trainer to a course")}</div>
    {mode === "trainer" ? <div className="mb-2 flex flex-wrap items-end gap-2 rounded-xl border-2 border-primary-200 bg-primary-50/40 p-3"><div className="min-w-[14rem] flex-1">{coursePick}</div>
      <button type="button" disabled={!pc} onClick={() => setDrawer({ kind: "trainers", courseId: pc })} className={`${btn} bg-primary-600 text-white hover:bg-primary-700`}>Choose its trainers</button></div> : null}
    {/* // rule-policy: technical calendar-manage 2026-12-10 owner (CALENDAR-MANAGE): display and the course drawers; no configurable value. */}
    {added ? <p className="mb-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-xs text-emerald-900" role="status"><i className="ri-check-line mr-1" aria-hidden="true" />{added.name} now teaches {added.cls.courseCode}.
      <button type="button" onClick={() => onClass(added.cls)} className="ml-1 font-bold underline">Give the {clock(added.cls.start)} class to {added.name}</button></p> : null}
    {free.trainers.length ? <ul className="grid gap-1 sm:grid-cols-2">{free.trainers.map((x) => res(x, "ri-user-star-line", onCourse.t[x.id],
      noTrainer && x.free && !(onCourse.t[x.id] ?? []).includes(noTrainer.courseCode) ? <button type="button" disabled={busy === x.id} onClick={() => void addToCourse(x, noTrainer)}
        className="mt-0.5 text-[10px] font-bold text-primary-700 hover:underline disabled:opacity-50">+ add to {noTrainer.courseCode}</button> : undefined))}</ul> : <p className="text-xs text-foreground-500">No trainers.</p>}
    <div className={sec}><span>Rooms</span>{addBtn("room", "Add room to a course")}</div>
    {mode === "room" ? <div className="mb-2 flex flex-wrap items-end gap-2 rounded-xl border-2 border-primary-200 bg-primary-50/40 p-3"><div className="min-w-[14rem] flex-1">{coursePick}</div>
      <button type="button" disabled={!pc} onClick={() => setDrawer({ kind: "rooms", courseId: pc })} className={`${btn} bg-primary-600 text-white hover:bg-primary-700`}>Choose its rooms</button></div> : null}
    {free.rooms.length ? <ul className="grid gap-1 sm:grid-cols-2">{free.rooms.map((x) => res(x, "ri-door-open-line", onCourse.r[x.id]))}</ul> : <p className="text-xs text-foreground-500">No active rooms.</p>}
    {waiting.length ? <><div className={sec}><span>Waiting for a new time</span></div><ul className="space-y-1">{waiting.slice(0, 8).map((c) => <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-background-200 bg-white px-2 py-1 text-xs">
      <span><b>{c.unitCode ?? c.courseCode}</b> · {c.cohortName ?? c.batch} · was {dayLabel(c.date)} {clock(c.start)}</span>
      <button type="button" onClick={() => onMove(c)} className={`${btn} border border-primary-300 bg-white text-primary-800 hover:bg-primary-50`}>Reschedule…</button></li>)}</ul></> : null}
    {/* // rule-policy: technical calendar-manage 2026-12-10 owner (CALENDAR-MANAGE): display and the course drawers; no configurable value. */}
    <p className="mt-3 text-[11px] text-foreground-500">Change and Reschedule offer only the times, rooms and trainers that are free; the server checks again when you save.</p>
    {drawer?.kind === "trainers" ? <CourseTrainersDrawer courseId={drawer.courseId} onClose={() => { setDrawer(null); forgetCourseTrainers(drawer.courseId); setVersion((v) => v + 1); onChanged(); }} /> : null}
    {drawer?.kind === "rooms" ? <CourseRoomsDrawer courseId={drawer.courseId} onClose={() => { setDrawer(null); setVersion((v) => v + 1); onChanged(); }} /> : null}
    {drawer?.kind === "batch" ? <AddBatchDrawer groupId={drawer.groupId} type={drawer.type} onClose={() => setDrawer(null)}
      onCreated={(made) => { setDrawer(null); setMode(null); onChanged(`${made.name} was made with ${made.classes} class${made.classes === 1 ? "" : "es"}.`); }} /> : null}
  </div>;
}

function FreePanel({ slot, view, all, staff, locations, hours, waiting, onClose, onMove, onPopup }: { slot: { row: string; date: string; period: number }; view: View; all: Cls[]; staff: StaffOption[]; locations: LocationRooms[];
  hours: Record<string, { avail: AvailabilityRow[]; off: TimeOffRow[] }>; waiting: Cls[]; onClose: () => void; onMove: (c: Cls) => void; onPopup: (p: Popup) => void }) {
  const p = PERIODS[slot.period], lo = p.from, hi = PERIODS[slot.period + 1]?.from ?? 24 * 60;
  const busy = all.filter((c) => c.date === slot.date && toMin(c.start) < hi && toMin(c.end) > lo);
  const wd = isoDow(slot.date);
  const open = (id: string) => { const h = hours[id]; if (!h || !h.avail.length) return null; return h.avail.some((r) => r.weekday === wd && toMin(r.start) < hi && toMin(r.end) > lo) && !h.off.some((o) => o.start.slice(0, 10) <= slot.date && slot.date <= o.end.slice(0, 10)); };
  const rooms = locations.flatMap((l) => l.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${l.name}` })));
  const name = view === "rooms" ? rooms.find((r) => r.id === slot.row)?.name : staff.find((s) => s.id === slot.row)?.name;
  const freeTrainers = staff.filter((s) => s.isTrainer && !busy.some((c) => c.trainers.some((t) => t.id === s.id)) && open(s.id) !== false);
  const freeRooms = rooms.filter((r) => !busy.some((c) => c.roomId === r.id));
  const list = view === "rooms" ? freeTrainers : freeRooms;
  return <div className="rounded-xl border-2 border-primary-200 bg-white" data-testid="rc-free">
    <div className="flex items-start justify-between border-b border-background-200 px-3 py-2"><div><p className="text-[11px] font-semibold uppercase tracking-wide text-green-700">Free</p>
      <p className="font-semibold text-foreground-950">{name ?? "—"} · {dayLabel(slot.date)} · {p.label.toLowerCase()}</p></div>
      <button type="button" aria-label="Close" onClick={onClose} className="text-foreground-400"><i className="ri-close-line text-lg" /></button></div>
    <div className="px-3 py-2 text-sm">
      <p className="text-xs font-semibold text-foreground-600">{view === "rooms" ? "Trainers free then" : "Rooms free then"} ({list.length})</p>
      <p className="mt-1 flex flex-wrap gap-1 text-xs text-foreground-800">{list.length ? list.slice(0, 12).map((x) => <button key={x.id} type="button" title="Hours and time off"
        onClick={() => onPopup({ kind: "hours", noun: view === "rooms" ? "trainer" : "room", id: x.id, name: x.name })} className="rounded border border-background-200 px-1.5 py-0.5 hover:border-primary-300 hover:text-primary-700">{x.name}</button>) : "None"}{list.length > 12 ? <span className="py-0.5">and {list.length - 12} more</span> : null}</p>
      {view === "rooms" ? <p className="mt-1 text-[10px] text-foreground-400">Trainers with no hours in Bookings are listed too; the move checks them.</p> : null}
      {waiting.length ? <><p className="mt-3 text-xs font-semibold text-foreground-600">Move a class waiting for a new time here</p>
        <ul className="mt-1 space-y-1">{waiting.slice(0, 6).map((c) => <li key={c.id}><button type="button" onClick={() => onMove(c)} className="w-full rounded border border-background-200 px-2 py-1 text-left text-xs hover:border-primary-300">
          <b>{c.unitCode ?? c.courseCode}</b> · {c.cohortName ?? c.batch} · was {dayLabel(c.date)} {clock(c.start)}</button></li>)}</ul></> : null}
      <p className="mt-3 text-[11px] text-foreground-500">To put a class here, open it and choose Reschedule: the new time, room and trainer are offered only where they are free.</p>
      <button type="button" onClick={() => onPopup({ kind: "catch_up" })} className={`${btn} mt-2 w-full border border-primary-300 bg-primary-50 text-primary-800 hover:bg-primary-100`}><i className="ri-add-line" />New catch-up batch</button>
    </div>
  </div>;
}

function MonthGrid({ days, rows, visible, inRow, problemIds, onDay, rowButton }: { days: string[]; rows: { group: string; items: { id: string; name: string; sub: string }[] }[]; visible: Cls[];
  inRow: (rowId: string, c: Cls) => boolean; problemIds: Set<string>; onDay: (d: string) => void; rowButton: (r: { id: string; name: string }) => React.ReactNode }) {
  return <table className="w-full min-w-[1100px] table-fixed border-collapse text-[10px]">
    <thead><tr className="border-b border-background-200"><th className="sticky left-0 z-10 w-36 bg-white" />
      {days.map((d) => <th key={d} className={`border-l border-background-100 py-1 font-semibold text-foreground-700 ${d === todayIso() ? "bg-primary-50" : ""}`}>
        <button type="button" onClick={() => onDay(d)} className="hover:underline">{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "narrow", timeZone: "UTC" })}<br />{Number(d.slice(8))}</button></th>)}</tr></thead>
    <tbody>{rows.map((g) => [
      <tr key={`g${g.group}`}><td colSpan={days.length + 1} className="bg-background-100 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{g.group}</td></tr>,
      ...g.items.map((r) => <tr key={`${g.group}${r.id}`} className="border-t border-background-100">
        <td className="sticky left-0 z-10 truncate bg-white px-2 py-1 text-xs font-semibold text-foreground-900">{rowButton(r)}</td>
        {days.map((d) => { const list = visible.filter((c) => c.date === d && inRow(r.id, c)); const bad = list.some((c) => problemIds.has(c.id));
          return <td key={d} className="border-l border-background-100 p-0.5 text-center">{list.length ? <button type="button" onClick={() => onDay(d)} title={`${list.length} class${list.length === 1 ? "" : "es"}`}
            className={`flex w-full flex-wrap justify-center gap-0.5 rounded py-0.5 ${bad ? "ring-1 ring-red-400" : ""}`}>{list.slice(0, 3).map((c) => <span key={c.id} title={c.tentative ? `Tentative: ${TENTATIVE_TIP}` : undefined} className={`h-2 w-2 rounded-full border ${KIND[c.kind].chip} ${c.tentative ? TENTATIVE_BOX : ""}`} />)}{list.length > 3 ? <span>+{list.length - 3}</span> : null}</button> : null}</td>; })}
      </tr>)])}</tbody>
  </table>;
}

/** A room's or trainer's weekly hours and time off (the same Bookings screen), in a side popup; its own list switches between them. */
function HoursPopup({ noun, id, onClose }: { noun: "room" | "trainer"; id: string | null; onClose: () => void }) {
  const [opts, setOpts] = useState<{ canEdit: boolean; options: ResourceOption[] } | null>(null);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  useEffect(() => {
    let ok = true;
    (noun === "room" ? bookingRooms().then((r) => ({ canEdit: r.canEdit, options: r.rooms.map((x) => ({ id: x.id, name: x.name, group: x.location, detail: [x.capacity ? `${x.capacity} seats` : "", x.openDays ? "" : "no hours set"].filter(Boolean).join(" · ") })) }))
      : bookingTrainers().then((r) => ({ canEdit: r.canEdit, options: r.trainers.map((x) => ({ id: x.id, name: x.name, group: "Trainers", detail: x.openDays ? "" : "no hours set" })) })))
      .then((o) => { if (ok) setOpts(o); }).catch((e) => { if (ok) { setErr(e instanceof Error ? e.message : "Could not load"); setOpts({ canEdit: false, options: [] }); } });
    return () => { ok = false; };
  }, [noun]);
  return <Modal open title={noun === "room" ? "Room hours and time off" : "Trainer hours and time off"} width="max-w-3xl" onClose={onClose}>
    {msg ? <p role="status" className="mb-3 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{msg}</p> : null}
    {err ? <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{err}</p> : null}
    {opts === null ? <LoadingState variant="panel" label="Loading the hours" /> : <ResourceAvailability kind={noun === "room" ? ROOM_KIND : TRAINER_KIND} options={opts.options} canEdit={opts.canEdit} initial={id}
      onSaved={(m) => { setErr(""); setMsg(m); }} onError={(e) => { setMsg(""); setErr(e instanceof Error ? e.message : "Could not save"); }} />}
  </Modal>;
}

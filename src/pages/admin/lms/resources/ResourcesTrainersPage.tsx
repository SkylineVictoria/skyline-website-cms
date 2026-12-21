// RESOURCES-GROUP (owner, 2026-12-04): Resources › Trainers. Every active staff member as a card (teaching now / off / free, the week's
// teaching hours against their Bookings hours, the next class); a trainer opens a side popup with their week and their hours and time off
// (the same Bookings hours the timetable reads). Nothing leaves the screen.
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): trainers from the existing Bookings and class data; no configurable value.
import AvailabilityTimeline from "./AvailabilityTimeline";
import TrainerClasses from "./TrainerClasses";
import TrainerDayHours from "./TrainerDayHours";
import AssignClassDialog from "./AssignClassDialog";
import CourseDrawer from "./CourseDrawer";
import { asmAdmin } from "@/lib/assessment/api";
import type { WeekClass } from "./kit";
import LmsUnitBatchesPage from "@/pages/admin/lms/LmsUnitBatchesPage";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { Modal, SidePopups } from "@/pages/admin/components/ui";
import DeleteNotReadyDrawer from "./DeleteNotReadyDrawer";
import { adminDeleteStaff } from "@/lib/staffApi";
import Drawer from "@/components/ui/Drawer";
import PersonMessageIcon from "@/pages/admin/components/PersonMessageIcon";
import LoadingState from "@/components/ui/LoadingState";
import { useNavigate } from "react-router-dom";
import EmployeeFormDialog from "@/pages/admin/components/EmployeeFormDialog";
import { staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import ResourceAvailability, { type ResourceKind } from "@/pages/bookings/ResourceAvailability";
import { bookingTrainers, saveTrainerAvailability, trainerAvailability, type AvailabilityRow, type BookingTrainer, type TimeOffRow } from "@/lib/bookingApi";
import { rto, shortDate, todayIso, type RtoCourse, type StaffOption } from "@/pages/admin/lib/rto";
import StaffStatusPick from "@/pages/admin/components/hrms/StaffStatusPick";
import { Button } from "@/pages/admin/components/ui";
import { forgetCourseTrainers, staffCoursesGet, staffCoursesSet, type StaffCourse } from "@/pages/admin/lib/courseTrainers";
import { CoursesMultiSelect } from "@/pages/admin/lib/courseTrainersUi";
import AxcelerateResourceImport from "@/components/axcelerate/AxcelerateResourceImport";
import TrainerWeekHoursDrawer from "./TrainerWeekHoursDrawer";
import StaffCoursesCard from "@/pages/admin/components/hrms/StaffCoursesCard";
import { trainerWeekHours, type TrainerWeekRow } from "@/pages/admin/lib/trainerWeekHours";
import { Banner, Chips, Empty, Meter, PopupTabs, ResourceHeader, SearchBox, Toolbar, WeekPlanner, WeekStepper, classHours, clock, dangerBtn, dayName, fmtH, nowTime, primaryBtn, ResourceTable, rowCls, surface, toMin, useWeekClasses } from "./kit";

const TRAINER_KIND: ResourceKind = { noun: "trainer", load: trainerAvailability, save: saveTrainerAvailability, empty: "No active staff yet." };
// TRAINERS-STATUS-HERE (owner 2026-12-09: "I don't see status drop down and still see active status without subjects"): each row has the
// Active / Inactive drop-down (StaffStatusPick) and the courses the trainer teaches; a Trainer with none shows "No courses" with Pick courses.
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
type Tab = "slots" | "classes" | "week" | "hours" | "courses";
type Status = "all" | "teaching" | "free" | "off" | "nohours" | "nocourses";
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";
const TINTS = ["bg-sky-100 text-sky-800", "bg-emerald-100 text-emerald-800", "bg-violet-100 text-violet-800", "bg-amber-100 text-amber-800", "bg-rose-100 text-rose-800", "bg-teal-100 text-teal-800"];
const tint = (id: string) => TINTS[[...id].reduce((s, ch) => s + ch.charCodeAt(0), 0) % TINTS.length];

export default function ResourcesTrainersPage() {
  const week = useWeekClasses();
  const [trainers, setTrainers] = useState<BookingTrainer[]>([]);
  const [avail, setAvail] = useState<Record<string, { hours: AvailabilityRow[]; off: TimeOffRow[] }>>({});
  const [canEdit, setCanEdit] = useState(false);
  // ADD-TRAINER (owner 2026-12-09: "allow to add trainers, add new"): Add trainer opens HR's Add staff member; the new profile opens next,
  // where its courses are picked (a trainer teaches only the courses linked to them).
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const [status, setStatus] = useState<Status>("all");
  const [open, setOpen] = useState<{ id: string; tab: Tab } | null>(null);
  // TRAINER-HOURS-HERE: the day picked on the Availability timeline (its hours editor); bumping `slotsKey` refetches the timeline.
  const [dayFor, setDayFor] = useState("");
  const [slotsKey, setSlotsKey] = useState(0);
  // TRAINER-ALL-HERE: give the drawer's trainer a class of a day, or take them off one
  // COURSE-DRAWER: a course code in the Courses column opens the course drawer (for that trainer)
  const [courseFor, setCourseFor] = useState<{ courseId: string; trainer: { id: string; name: string } } | null>(null);
  const [assign, setAssign] = useState<{ date: string; takeOff?: WeekClass } | null>(null);
  // SLOT-STATES: "Book anyway" on a shared slot opens the catch-up batches (where a class is booked); the database confirms the trainer.
  const [booking, setBooking] = useState(false);
  const [isTrainer, setIsTrainer] = useState<Record<string, boolean>>({});
  const [mine, setMine] = useState<Record<string, StaffCourse[]>>({});
  const [courseList, setCourseList] = useState<RtoCourse[]>([]);
  const [picking, setPicking] = useState<{ id: string; name: string; ids: string[]; suggested: string[] } | null>(null);
  const [pickBusy, setPickBusy] = useState(false);
  const [pickError, setPickError] = useState("");
  // DELETE-NOT-READY (owner 2026-12-10: "allow me to delete room trainer ... u can delete anything which is not ready"): a trainer with no
  // courses is not ready and can be deleted here (one, or every not-ready trainer shown); hr_admin_staff_delete decides what may go.
  const [deleting, setDeleting] = useState<BookingTrainer[] | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  // TRAINER-WEEK-HOURS (owner 2026-12-20): Billable / Non-billable / Max per week columns (booked against set), set by an Admin / RTO Manager.
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): display of the set and booked hours; no configurable value.
  const [weekHours, setWeekHours] = useState<Record<string, TrainerWeekRow>>({});
  const [hoursFor, setHoursFor] = useState<BookingTrainer | null>(null);
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): display of the set and booked hours; no configurable value.
  const loadWeekHours = useCallback(() => trainerWeekHours(week.monday).then(setWeekHours).catch((e) => setError(e instanceof Error ? e.message : "The hours a week could not be loaded.")), [week.monday]);
  useEffect(() => { void loadWeekHours(); }, [loadWeekHours]);
  useDataChanged(loadWeekHours);


  const load = useCallback(async () => {
    const list = await bookingTrainers();
    setTrainers(list.trainers); setCanEdit(list.canEdit);
    const got = await Promise.all(list.trainers.map((t) => trainerAvailability(t.id)
      .then((a) => [t.id, { hours: a.availability, off: a.timeOff }] as const).catch(() => [t.id, { hours: [], off: [] }] as const)));
    setAvail(Object.fromEntries(got));
    const [staff, courses] = await Promise.all([asmAdmin<StaffOption[]>("staff_list").catch(() => [] as StaffOption[]),
      Promise.all(list.trainers.map((t) => staffCoursesGet(t.id).then((c) => [t.id, c] as const).catch(() => [t.id, [] as StaffCourse[]] as const)))]);
    setIsTrainer(Object.fromEntries(staff.map((p) => [p.id, !!p.isTrainer])));
    setMine(Object.fromEntries(courses));
  }, []);
  const confirmed = (id: string) => (mine[id] ?? []).filter((c) => c.status === "confirmed");
  const noCourses = (id: string) => !!isTrainer[id] && !!mine[id] && !confirmed(id).length;
  const openPick = async (t: BookingTrainer) => {
    const list = courseList.length ? courseList : await rto<RtoCourse[]>("course_list").catch(() => [] as RtoCourse[]);
    setCourseList(list); setPickError("");
    const m = mine[t.id] ?? [];
    setPicking({ id: t.id, name: t.name, ids: m.filter((c) => c.status === "confirmed").map((c) => c.courseId), suggested: m.filter((c) => c.status === "suggested").map((c) => c.courseId) });
  };
  const savePick = async () => {
    if (!picking) return;
    if (!picking.ids.length) { setPickError("Tick at least one course this trainer teaches."); return; }
    setPickBusy(true); setPickError("");
    try { await staffCoursesSet(picking.id, picking.ids, "manual"); forgetCourseTrainers(); setNotice(`Courses saved for ${picking.name}.`); setPicking(null); await load(); }
    catch (e) { setPickError(e instanceof Error ? e.message : "Not saved."); }
    finally { setPickBusy(false); }
  };
  const deleteNow = async () => {
    if (!deleting) return;
    setDeleteBusy(true); setDeleteError("");
    const gone: string[] = [], failed: string[] = [];
    for (const t of deleting) {
      try { await adminDeleteStaff(t.id); gone.push(t.name); }
      catch (e) { failed.push(`${t.name}: ${e instanceof Error ? e.message : "not deleted"}`); }
    }
    setDeleteBusy(false);
    if (failed.length) setDeleteError(`${gone.length ? `Deleted: ${gone.join(", ")}. ` : ""}Not deleted: ${failed.join("; ")}`);
    else { setDeleting(null); setNotice(`Deleted: ${gone.join(", ")}.`); }
    if (gone.length) { forgetCourseTrainers(); await load().catch(() => undefined); }
  };
  useEffect(() => { load().catch((e) => setError(e instanceof Error ? e.message : "The trainers could not be loaded.")).finally(() => setLoading(false)); }, [load]);
  useDataChanged(() => load().catch((e) => setError(e instanceof Error ? e.message : "The trainers could not be loaded.")));

  const today = todayIso(), now = nowTime();
  const classes = useMemo(() => week.classes ?? [], [week.classes]);
  const byTrainer = useMemo(() => {
    const m = new Map<string, typeof classes>();
    for (const c of classes) for (const t of c.trainers) m.set(t.id, [...(m.get(t.id) ?? []), c]);
    return m;
  }, [classes]);
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const openH = (id: string) => (avail[id]?.hours ?? []).reduce((s, r) => s + (toMin(r.end) - toMin(r.start)) / 60, 0);
  const offNow = (id: string) => (avail[id]?.off ?? []).find((o) => o.start <= today && today <= o.end);
  const nextOff = (id: string) => (avail[id]?.off ?? []).filter((o) => o.start > today).sort((a, b) => a.start.localeCompare(b.start))[0];
  const teachingNow = (id: string) => (byTrainer.get(id) ?? []).find((c) => c.date === today && c.start <= now && now < c.end);
  const nextClass = (id: string) => (byTrainer.get(id) ?? []).filter((c) => c.date > today || (c.date === today && c.start > now)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0];
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const statusOf = (id: string): Exclude<Status, "all"> => offNow(id) ? "off" : !openH(id) ? "nohours" : (byTrainer.get(id) ?? []).length ? "teaching" : "free";
  const q = search.trim().toLowerCase();
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const shown = trainers.filter((t) => (status === "all" || (status === "nocourses" ? noCourses(t.id) : statusOf(t.id) === status)) && (!q || t.name.toLowerCase().includes(q) || (t.email ?? "").toLowerCase().includes(q)));
  const count = (s: Exclude<Status, "all" | "nocourses">) => trainers.filter((t) => statusOf(t.id) === s).length;
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  // SOFT-HOLD-UI: tentative classes hold no trainer time.
  const teachHours = classes.filter((c) => !c.tentative).reduce((s, c) => s + classHours(c) * (c.trainers.length ? 1 : 0), 0);
  const noTrainer = classes.filter((c) => !c.trainers.length).length;
  const current = trainers.find((t) => t.id === open?.id) ?? null;

  const info = (t: BookingTrainer) => {
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    const list = byTrainer.get(t.id) ?? [], used = list.filter((c) => !c.tentative).reduce((s, c) => s + classHours(c), 0), cap = openH(t.id);
    const off = offNow(t.id), live = teachingNow(t.id), next = nextClass(t.id), later = nextOff(t.id);
    const st = statusOf(t.id);
    const pill = off ? ["bg-rose-50 text-rose-800 ring-rose-200", "Off today"] : live ? ["bg-primary-50 text-primary-800 ring-primary-200", "Teaching now"]
      // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
      : st === "nohours" ? ["bg-amber-50 text-amber-900 ring-amber-200", "No hours set"] : ["bg-emerald-50 text-emerald-800 ring-emerald-200", "Available"];
    const line = off ? <>Off until {shortDate(off.end)}{off.note ? ` · ${off.note}` : ""}</>
      : live ? <><b className="text-foreground-900">{live.unitCode ?? live.courseCode}</b> · {live.room ?? "No room"} until {clock(live.end)}</>
      : next ? <>Next: <b className="text-foreground-900">{dayName(next.date)} {clock(next.start)}</b> · {next.unitCode ?? next.courseCode}</>
      // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
      : later ? <>Time off from {shortDate(later.start)}</> : "No classes coming up this week";
    return { list, used, cap, pill, line, live, next };
  };
  const row = (t: BookingTrainer) => {
    const { list, used, cap, pill, line, live, next } = info(t);
    // CLICK-EVERY-COLUMN (owner 2026-12-09: "make all columns clickable and open drawers no new page"): the name opens the employee drawer,
    // Status / Now-next the class's batch drawer (else the week), Classes / hours / load the trainer's drawer on that tab; the chat icon opens Messages.
    const cell = (tab: Tab) => (e: React.MouseEvent) => { e.stopPropagation(); setOpen({ id: t.id, tab }); };
    const cls = live ?? next ?? null;
    const openClass = (e: React.MouseEvent) => { e.stopPropagation(); if (cls?.cohortId) navigate(`/admin/lms/batch/${cls.cohortId}?tab=classes&class=${cls.id}`); else setOpen({ id: t.id, tab: "week" }); };
    return <tr key={t.id} className={rowCls} onClick={() => setOpen({ id: t.id, tab: "slots" })} data-testid="trainer-row">
      <td className="px-3 py-2"><button type="button" className="flex items-center gap-2 text-left hover:underline" title="Open employee" onClick={(e) => { e.stopPropagation(); navigate(staffEmployeePath(t.id)); }}>
        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-bold ${tint(t.id)}`}>{initials(t.name)}</span><b className="text-foreground-950">{t.name}</b></button></td>
      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>{canEdit
        ? <StaffStatusPick id={t.id} name={t.name} status="active" isTrainer={!!isTrainer[t.id]} onDone={(m) => { setNotice(m); void load(); }} onError={setError} />
        : <span className="text-xs font-semibold text-accent-900">Active</span>}</td>
      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()} data-testid="trainer-courses">{noCourses(t.id)
        ? <span className="flex items-center gap-1.5 whitespace-nowrap"><span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800 ring-1 ring-red-200">No courses</span>
          {canEdit ? <button type="button" className="text-xs font-semibold text-primary-700 underline" onClick={() => void openPick(t)}>Pick courses</button> : null}
          {canEdit ? <button type="button" className="inline-flex items-center gap-0.5 text-xs font-semibold text-red-700 hover:underline" title={`Delete ${t.name} (not ready: no courses)`}
            onClick={() => { setDeleteError(""); setDeleting([t]); }} data-testid="trainer-delete"><i className="ri-delete-bin-line" aria-hidden="true" />Delete</button> : null}</span>
        : <span className="flex items-center gap-2"><span className="flex max-w-[14rem] flex-wrap gap-x-1.5 text-xs text-foreground-700" title={confirmed(t.id).map((c) => c.code).join(", ")}>
            {/* // rule-policy: technical course-drawer 2026-12-10 owner (COURSE-DRAWER): a course code opens the course drawer; no configurable value. */}
            {mine[t.id] ? (confirmed(t.id).length ? confirmed(t.id).map((c) => <button key={c.courseId} type="button" className="font-semibold text-primary-700 hover:underline" title={`Open ${c.code} · ${c.title}`}
              onClick={() => setCourseFor({ courseId: c.courseId, trainer: { id: t.id, name: t.name } })} data-testid="trainer-course-link">{c.code}</button>) : "—") : "…"}</span>
          {canEdit && mine[t.id] ? <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-full border border-background-300 px-2 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-primary-50"
            onClick={() => void openPick(t)} data-testid="trainer-courses-change"><i className="ri-pencil-line" aria-hidden="true" />Change</button> : null}</span>}</td>
      <td className="px-3 py-2 text-foreground-600" onClick={(e) => e.stopPropagation()}><span className="inline-flex items-center whitespace-nowrap">{t.email ?? "—"}
        <PersonMessageIcon name={t.name} email={t.email} /></span></td>
      <td className="px-3 py-2" onClick={openClass} title={cls ? "Open the class's batch" : "Open the week"}><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${pill[0]}`}>{pill[1]}</span></td>
      <td className="max-w-[18rem] truncate px-3 py-2 text-xs text-foreground-600 hover:underline" onClick={openClass}>{line}</td>
      <td className="px-3 py-2 text-right tabular-nums hover:underline" onClick={cell("classes")} title="Open the classes">{list.length}</td>
      {hoursCells(t)}
      {/* // rule-policy: technical trainer-classes-here 2026-12-10 owner (TRAINER-CLASSES-HERE): display and existing actions; no configurable value. */}
      <td className="px-3 py-2 text-right tabular-nums hover:underline" onClick={cell("classes")} title="Open the classes">{cap ? fmtH(cap) : "no hours"}</td>
      <td className="w-28 px-3 py-2" onClick={cell("classes")} title="Open the classes"><Meter value={used} max={cap} tone="auto" /></td>
    </tr>;
  };

  // TRAINER-WEEK-HOURS: booked / set per column; a trainer only (other staff show —). An Admin / RTO Manager clicks to set them.
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): display of the set and booked hours; no configurable value.
  function hoursCells(t: BookingTrainer) {
    const w = weekHours[t.id];
    const trainer = w ? w.isTrainer : !!isTrainer[t.id];
    // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): display of the set and booked hours; no configurable value.
    const edit = (e: React.MouseEvent) => { e.stopPropagation(); if (canEdit && trainer) setHoursFor(t); else setOpen({ id: t.id, tab: "classes" }); };
    const tip = canEdit && trainer ? "Set the hours a week" : "Open the classes";
    const one = (booked: number, set: number | null, over: string, testId: string) => <td key={testId} className={`whitespace-nowrap px-3 py-2 text-right tabular-nums hover:underline ${set != null && booked > set + 0.001 ? over : ""}`}
      onClick={edit} title={tip} data-testid={testId}>{!trainer ? "—" : set == null ? fmtH(booked) : `${Math.round(booked * 10) / 10} / ${fmtH(set)}`}</td>;
    return <>{one(w?.bookedBillable ?? 0, w?.billable ?? null, "font-semibold text-amber-700", "trainer-billable")}
      {one(w?.bookedNonBillable ?? 0, w?.nonBillable ?? null, "font-semibold text-amber-700", "trainer-non-billable")}
      {trainer && w?.max == null
        // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): display of the set and booked hours; no configurable value.
        ? <td className="whitespace-nowrap px-3 py-2 text-right text-xs text-foreground-500 hover:underline" onClick={edit} title={tip} data-testid="trainer-max-week">{fmtH(w?.booked ?? 0)} · {canEdit ? <span className="font-semibold text-primary-700">Set</span> : "no limit"}</td>
        : one(w?.booked ?? 0, w?.max ?? null, "font-semibold text-red-700", "trainer-max-week")}</>;
  }

  return <SidePopups><div className="mx-auto max-w-7xl space-y-5 pb-12" data-testid="resources-trainers">
    <ResourceHeader icon="ri-user-star-line" title="Trainers"
      /* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */
      subtitle={loading ? "Loading…" : `${trainers.length} active staff · ${fmtH(teachHours)} of classes ${week.thisWeek ? "this week" : "that week"}${noTrainer ? ` · ${noTrainer} class${noTrainer === 1 ? "" : "es"} without a trainer` : ""}`}
      actions={canEdit ? <>
        <AxcelerateResourceImport kind="trainers" onDone={() => void load()} />
        <button type="button" onClick={() => setAdding(true)} className={primaryBtn}>
        <i className="ri-user-add-line" aria-hidden="true" />Add trainer</button></> : undefined} />
    {adding ? <EmployeeFormDialog defaultRole="Trainer" noMobile onClose={() => setAdding(false)} onSaved={(id, result) => { setAdding(false); navigate(staffEmployeePath(id), { state: { message: `${result?.message ?? "Trainer added."} Pick the courses they teach under Courses.`, offerDetails: result?.mode === "onboard" } }); }} /> : null}

    <Toolbar>
      <SearchBox value={search} onChange={setSearch} placeholder="Search trainers" />
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <Chips label="Trainer availability" value={status} onChange={setStatus} options={[{ id: "all", label: "All", count: trainers.length }, { id: "teaching", label: "Teaching", count: count("teaching") },
        { id: "free", label: "No classes", count: count("free") }, { id: "off", label: "Off", count: count("off") }, { id: "nohours", label: "No hours", count: count("nohours") },
        { id: "nocourses", label: "Not ready (no courses)", count: trainers.filter((t) => noCourses(t.id)).length }]} />
      {canEdit && status === "nocourses" && shown.length ? <button type="button" className={dangerBtn} onClick={() => { setDeleteError(""); setDeleting(shown.filter((t) => noCourses(t.id))); }} data-testid="trainers-delete-not-ready">
        <i className="ri-delete-bin-line" aria-hidden="true" />Delete {shown.filter((t) => noCourses(t.id)).length} not ready</button> : null}
      <WeekStepper week={week} />
    </Toolbar>

    {error || week.error ? <Banner tone="error" onClose={() => setError("")}>{error || week.error}</Banner> : null}
    {notice ? <Banner tone="ok" onClose={() => setNotice("")}>{notice}</Banner> : null}

    {loading ? <LoadingState variant="list" rows={6} label="Loading trainers" />
      // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
      : !trainers.length ? <Empty icon="ri-user-star-line" title="No active staff yet" text="Trainers come from HR staff profiles. Add staff in HR, then set their teaching hours here." />
      : !shown.length ? <Empty icon="ri-search-line" title="No trainers match" text="Try another search or filter." />
      : <ResourceTable head={["Trainer", "Active", "Courses", "Email", "Availability", "Now / next", "Classes", "Billable", "Non-billable", "Max / week", "Available h", "Load"]} right={[6, 7, 8, 9, 10]}>{shown.map(row)}</ResourceTable>}

    {current && open ? <Drawer title={current.name} onClose={() => setOpen(null)} testId="trainer-drawer"
      actions={<button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => navigate(staffEmployeePath(current.id))}>Open employee</button>}>
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <p className="mb-3 text-sm text-foreground-600">{current.email ?? "No email"} · {fmtH((byTrainer.get(current.id) ?? []).reduce((s, c) => s + classHours(c), 0))} teaching {week.thisWeek ? "this week" : "that week"}</p>
      {notice ? <div className="mb-3"><Banner tone="ok" onClose={() => setNotice("")}>{notice}</Banner></div> : null}
      <PopupTabs value={open.tab} onChange={(tab) => setOpen({ ...open, tab })} tabs={[{ id: "slots", label: "Availability", icon: "ri-layout-row-line" }, { id: "classes", label: "Classes", icon: "ri-list-check-2" }, { id: "week", label: week.thisWeek ? "This week" : "That week", icon: "ri-calendar-line" },
        // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
        { id: "hours", label: "Hours & time off", icon: "ri-time-line" },
        // rule-policy: technical trainer-drawer-courses 2026-12-21 owner (TRAINER-DRAWER-COURSES, "when we click on trainer name also we can see it too cources"): display of the Employee › Courses card; no configurable value.
        { id: "courses", label: "Courses & qualifications", icon: "ri-award-line" }]} />
      {open.tab === "slots" ? <AvailabilityTimeline key={current.id} kind="trainer" id={current.id} onBook={() => setBooking(true)} reload={slotsKey} onSetDay={canEdit ? setDayFor : undefined} />
        : open.tab === "classes" ? <TrainerClasses classes={byTrainer.get(current.id) ?? []} available={openH(current.id)} weekLabel={week.label} canEdit={canEdit}
          // rule-policy: technical trainer-classes-here 2026-12-10 owner (TRAINER-CLASSES-HERE): display and existing actions; no configurable value.
          onShift={week.shift} onSetHours={() => setOpen({ ...open, tab: "hours" })} onChanged={(m) => { setNotice(m); void week.reload(); setSlotsKey((k) => k + 1); }}
          onAssign={() => setAssign({ date: today })} onTakeOff={(c) => setAssign({ date: c.date, takeOff: c })} />
        : open.tab === "courses" ? <StaffCoursesCard key={current.id} profileId={current.id} onSaved={(m) => { setNotice(m); void load(); }} />
        : open.tab === "week" ? <WeekPlanner monday={week.monday} classes={byTrainer.get(current.id) ?? []} hours={avail[current.id]?.hours ?? []} timeOff={avail[current.id]?.off ?? []} show="trainer" />
        : <ResourceAvailability key={current.id} single kind={TRAINER_KIND} canEdit={canEdit} initial={current.id}
          options={[{ id: current.id, name: current.name, group: "Trainers", detail: "" }]}
          onSaved={(m) => { setNotice(m); void load(); }} onError={(e) => setError(e instanceof Error ? e.message : "Not saved.")} />}
    </Drawer> : null}
    {current && dayFor ? <TrainerDayHours staffId={current.id} name={current.name} date={dayFor} onClose={() => setDayFor("")}
      onAssign={canEdit ? () => { const d = dayFor; setDayFor(""); setAssign({ date: d }); } : undefined}
      onSaved={(m) => { setDayFor(""); setNotice(m); setSlotsKey((k) => k + 1); void load(); }} /> : null}
    {courseFor ? <CourseDrawer courseId={courseFor.courseId} trainer={courseFor.trainer} canEdit={canEdit} onClose={() => setCourseFor(null)}
      onChanged={(m) => { setNotice(m); void load(); }} /> : null}
    {current && assign ? <AssignClassDialog staffId={current.id} name={current.name} date={assign.date} takeOff={assign.takeOff} courseCodes={confirmed(current.id).map((c) => c.code)}
      onClose={() => setAssign(null)} onDone={(m) => { setAssign(null); setNotice(m); void week.reload(); setSlotsKey((k) => k + 1); }} /> : null}
    {picking ? <Modal open title={`Courses ${picking.name} teaches`} width="max-w-lg" closable={!pickBusy} onClose={() => { if (!pickBusy) setPicking(null); }}
      footer={<><Button variant="outline" disabled={pickBusy} onClick={() => setPicking(null)}>Cancel</Button>
        <Button disabled={pickBusy || !picking.ids.length} onClick={() => void savePick()} data-testid="trainer-courses-save">{pickBusy ? "Saving…" : "Save courses"}</Button></>}>
      <p className="mb-2 text-sm text-foreground-700">Tick the courses this trainer teaches: they can be put on those courses' classes and batches (CoE, VoE, catch-up), and on no other course.</p>
      {pickError ? <p role="alert" className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{pickError}</p> : null}
      <CoursesMultiSelect courses={courseList} value={picking.ids} onChange={(ids) => setPicking({ ...picking, ids })} suggested={picking.suggested} disabled={pickBusy} emptyNote="None ticked: pick at least one" />
    </Modal> : null}
    {deleting ? <DeleteNotReadyDrawer noun="trainer" items={deleting.map((t) => ({ id: t.id, name: t.name, why: "no courses" }))}
      goes={["Their staff record, onboarding, offers, documents and employment", "Their time, leave and timesheet records, and documents they signed (files included)",
        "Their sign-in account, unless they also use the CMS or the portal", "Classes they were on show \"No trainer\" until one is picked", "To keep someone, pick their courses or make them inactive instead"]}
      busy={deleteBusy} error={deleteError} onCancel={() => setDeleting(null)} onConfirm={() => void deleteNow()} /> : null}
    {hoursFor ? <TrainerWeekHoursDrawer id={hoursFor.id} name={hoursFor.name} row={weekHours[hoursFor.id]} onClose={() => setHoursFor(null)}
      onSaved={(m) => { setHoursFor(null); setNotice(m); void loadWeekHours(); }} /> : null}
    {booking ? <Modal open title="Book a class: catch-up batches" width="max-w-6xl" onClose={() => setBooking(false)}><LmsUnitBatchesPage type="catchup" /></Modal> : null}
  </div></SidePopups>;
}

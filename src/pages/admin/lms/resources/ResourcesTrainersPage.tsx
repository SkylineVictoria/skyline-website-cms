// RESOURCES-GROUP (owner, 2026-12-04): Resources › Trainers. Every active staff member as a card (teaching now / off / free, the week's
// teaching hours against their Bookings hours, the next class); a trainer opens a side popup with their week and their hours and time off
// (the same Bookings hours the timetable reads). Nothing leaves the screen.
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): trainers from the existing Bookings and class data; no configurable value.
import AvailabilityTimeline from "./AvailabilityTimeline";
import LmsUnitBatchesPage from "@/pages/admin/lms/LmsUnitBatchesPage";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Modal, SidePopups } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { useNavigate } from "react-router-dom";
import EmployeeFormDialog from "@/pages/admin/components/EmployeeFormDialog";
import { staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import ResourceAvailability, { type ResourceKind } from "@/pages/bookings/ResourceAvailability";
import { bookingTrainers, saveTrainerAvailability, trainerAvailability, type AvailabilityRow, type BookingTrainer, type TimeOffRow } from "@/lib/bookingApi";
import { shortDate, todayIso } from "@/pages/admin/lib/rto";
import { Banner, Chips, Empty, Meter, PopupTabs, ResourceHeader, SearchBox, Toolbar, WeekPlanner, WeekStepper, classHours, clock, dayName, fmtH, nowTime, primaryBtn, ResourceTable, rowCls, surface, toMin, useWeekClasses } from "./kit";

const TRAINER_KIND: ResourceKind = { noun: "trainer", load: trainerAvailability, save: saveTrainerAvailability, empty: "No active staff yet." };
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
type Status = "all" | "teaching" | "free" | "off" | "nohours";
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
  const [open, setOpen] = useState<{ id: string; tab: "slots" | "week" | "hours" } | null>(null);
  // SLOT-STATES: "Book anyway" on a shared slot opens the catch-up batches (where a class is booked); the database confirms the trainer.
  const [booking, setBooking] = useState(false);

  const load = useCallback(async () => {
    const list = await bookingTrainers();
    setTrainers(list.trainers); setCanEdit(list.canEdit);
    const got = await Promise.all(list.trainers.map((t) => trainerAvailability(t.id)
      .then((a) => [t.id, { hours: a.availability, off: a.timeOff }] as const).catch(() => [t.id, { hours: [], off: [] }] as const)));
    setAvail(Object.fromEntries(got));
  }, []);
  useEffect(() => { load().catch((e) => setError(e instanceof Error ? e.message : "The trainers could not be loaded.")).finally(() => setLoading(false)); }, [load]);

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
  const shown = trainers.filter((t) => (status === "all" || statusOf(t.id) === status) && (!q || t.name.toLowerCase().includes(q) || (t.email ?? "").toLowerCase().includes(q)));
  const count = (s: Exclude<Status, "all">) => trainers.filter((t) => statusOf(t.id) === s).length;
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
    return { list, used, cap, pill, line };
  };
  const row = (t: BookingTrainer) => {
    const { list, used, cap, pill, line } = info(t);
    return <tr key={t.id} className={rowCls} onClick={() => setOpen({ id: t.id, tab: "slots" })} data-testid="trainer-row">
      <td className="px-3 py-2"><button type="button" className="flex items-center gap-2 text-left" onClick={(e) => { e.stopPropagation(); setOpen({ id: t.id, tab: "slots" }); }}>
        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-bold ${tint(t.id)}`}>{initials(t.name)}</span><b className="text-foreground-950">{t.name}</b></button></td>
      <td className="px-3 py-2 text-foreground-600">{t.email ?? "—"}</td>
      <td className="px-3 py-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${pill[0]}`}>{pill[1]}</span></td>
      <td className="max-w-[18rem] truncate px-3 py-2 text-xs text-foreground-600">{line}</td>
      <td className="px-3 py-2 text-right tabular-nums">{list.length}</td>
      <td className={`px-3 py-2 text-right tabular-nums ${cap && used > cap ? "font-semibold text-red-700" : ""}`}>{fmtH(used)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{cap ? fmtH(cap) : "no hours"}</td>
      <td className="w-28 px-3 py-2"><Meter value={used} max={cap} tone="auto" /></td>
    </tr>;
  };

  return <SidePopups><div className="mx-auto max-w-7xl space-y-5 pb-12" data-testid="resources-trainers">
    <ResourceHeader icon="ri-user-star-line" title="Trainers"
      /* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */
      subtitle={loading ? "Loading…" : `${trainers.length} active staff · ${fmtH(teachHours)} of classes ${week.thisWeek ? "this week" : "that week"}${noTrainer ? ` · ${noTrainer} class${noTrainer === 1 ? "" : "es"} without a trainer` : ""}`}
      actions={canEdit ? <button type="button" onClick={() => setAdding(true)} className={primaryBtn}>
        <i className="ri-user-add-line" aria-hidden="true" />Add trainer</button> : undefined} />
    {adding ? <EmployeeFormDialog defaultRole="Trainer" noMobile onClose={() => setAdding(false)} onSaved={(id, result) => { setAdding(false); navigate(staffEmployeePath(id), { state: { message: `${result?.message ?? "Trainer added."} Pick the courses they teach under Courses.`, offerDetails: result?.mode === "onboard" } }); }} /> : null}

    <Toolbar>
      <SearchBox value={search} onChange={setSearch} placeholder="Search trainers" />
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <Chips label="Trainer status" value={status} onChange={setStatus} options={[{ id: "all", label: "All", count: trainers.length }, { id: "teaching", label: "Teaching", count: count("teaching") },
        { id: "free", label: "No classes", count: count("free") }, { id: "off", label: "Off", count: count("off") }, { id: "nohours", label: "No hours", count: count("nohours") }]} />
      <WeekStepper week={week} />
    </Toolbar>

    {error || week.error ? <Banner tone="error" onClose={() => setError("")}>{error || week.error}</Banner> : null}
    {notice ? <Banner tone="ok" onClose={() => setNotice("")}>{notice}</Banner> : null}

    {loading ? <LoadingState variant="list" rows={6} label="Loading trainers" />
      // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
      : !trainers.length ? <Empty icon="ri-user-star-line" title="No active staff yet" text="Trainers come from HR staff profiles. Add staff in HR, then set their teaching hours here." />
      : !shown.length ? <Empty icon="ri-search-line" title="No trainers match" text="Try another search or filter." />
      : <ResourceTable head={["Trainer", "Email", "Status", "Now / next", "Classes", "Teaching h", "Available h", "Load"]} right={[4, 5, 6]}>{shown.map(row)}</ResourceTable>}

    {current && open ? <Modal open title={current.name} width="max-w-3xl" onClose={() => setOpen(null)}>
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <p className="mb-3 text-sm text-foreground-600">{current.email ?? "No email"} · {fmtH((byTrainer.get(current.id) ?? []).reduce((s, c) => s + classHours(c), 0))} teaching {week.thisWeek ? "this week" : "that week"}</p>
      <PopupTabs value={open.tab} onChange={(tab) => setOpen({ ...open, tab })} tabs={[{ id: "slots", label: "Availability", icon: "ri-layout-row-line" }, { id: "week", label: week.thisWeek ? "This week" : "That week", icon: "ri-calendar-line" },
        // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
        { id: "hours", label: "Hours & time off", icon: "ri-time-line" }]} />
      {open.tab === "slots" ? <AvailabilityTimeline key={current.id} kind="trainer" id={current.id} onBook={() => setBooking(true)} />
        : open.tab === "week" ? <WeekPlanner monday={week.monday} classes={byTrainer.get(current.id) ?? []} hours={avail[current.id]?.hours ?? []} timeOff={avail[current.id]?.off ?? []} show="trainer" />
        : <ResourceAvailability key={current.id} single kind={TRAINER_KIND} canEdit={canEdit} initial={current.id}
          options={[{ id: current.id, name: current.name, group: "Trainers", detail: "" }]}
          onSaved={(m) => { setNotice(m); void load(); }} onError={(e) => setError(e instanceof Error ? e.message : "Not saved.")} />}
    </Modal> : null}
    {booking ? <Modal open title="Book a class: catch-up batches" width="max-w-6xl" onClose={() => setBooking(false)}><LmsUnitBatchesPage type="catchup" /></Modal> : null}
  </div></SidePopups>;
}

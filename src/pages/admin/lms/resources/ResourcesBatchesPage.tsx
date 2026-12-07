// RESOURCES-GROUP (owner, 2026-12-04): Resources › Batches. Every batch of every course in one list (CoE, VoE, PreReq, Catch-up; running,
// upcoming, finished) with its dates, progress, seats and classes; a batch opens a side popup with its weekly timetable (edited there),
// its sessions delivered, its students and its name and seats. New batches are made from their cohort, opened in a popup too.
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): batches from cohorts_overview and the existing batch actions; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Modal, SidePopups } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import SearchableSelect from "@/components/ui/SearchableSelect";
import BatchWeekPanel from "@/pages/admin/lms/BatchWeekPanel";
import BatchDelivery from "@/pages/admin/lms/BatchDelivery";
import BatchStudentsDialog from "@/pages/admin/lms/BatchStudentsDialog";
import CohortsPage from "@/pages/admin/lms/CohortsPage";
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, daysBetween, rto, shortDate, todayIso } from "@/pages/admin/lib/rto";
import { HoldBadge, loadRcClasses } from "@/pages/admin/lib/tentative";
import { Banner, Chips, Empty, Meter, PopupTabs, ResourceHeader, SearchBox, Toolbar, field, ghostBtn, label, primaryBtn, surface } from "./kit";

interface Batch {
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  id: string; code: string; name: string; type: "regular" | "prerequisite" | "catch_up"; calendar: "coe" | "voe" | null; status: string;
  courseId: string | null; courseCode: string | null; courseName: string | null; start: string | null; end: string | null; capacity: number | null;
  members: number; units: number; classes?: number; unitCode?: string | null; currentUnit: { index: number; code: string } | null;
}
type Kind = "coe" | "voe" | "prereq" | "catch_up";
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
type When = "all" | "running" | "upcoming" | "finished";
const KIND: Record<Kind, { label: string; bar: string; chip: string }> = {
  coe: { label: "Regular · CoE", bar: "bg-sky-500", chip: "bg-sky-50 text-sky-800 ring-sky-200" },
  voe: { label: "Regular · VoE", bar: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  prereq: { label: "PreReq", bar: "bg-violet-500", chip: "bg-violet-50 text-violet-800 ring-violet-200" },
  catch_up: { label: "Catch-up", bar: "bg-amber-500", chip: "bg-amber-50 text-amber-900 ring-amber-200" },
};
const kindOf = (b: Batch): Kind => b.type === "catch_up" ? "catch_up" : b.type === "prerequisite" ? "prereq" : b.calendar === "voe" ? "voe" : "coe";

export default function ResourcesBatchesPage() {
  const [rows, setRows] = useState<Batch[]>([]);
  const [seats, setSeats] = useState<Record<string, { allowed: number | null; filled: number; seats: number | null; room: number | null }>>({});
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<"all" | Kind>("all");
  const [when, setWhen] = useState<When>("running");
  const [course, setCourse] = useState("");
  const [open, setOpen] = useState<{ id: string; tab: "week" | "delivered" | "settings" } | null>(null);
  const [students, setStudents] = useState<Batch | null>(null);
  const [cohorts, setCohorts] = useState(false);
  // SOFT-HOLD-UI (owner, 2026-12-07): Tentative while every coming class of the batch is soft (no students: room and trainer not held), Booked once
  // confirmed; read from the classes of the next 93 days (resource_calendar). Batches with no coming class show neither.
  // rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): the batch badge follows the database's soft flag; no configurable value.
  const [hold, setHold] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const from = todayIso();
    void loadRcClasses(from, addDays(from, 92)).then((list) => {
      const m: Record<string, boolean> = {};
      for (const c of list) if (c.cohortId) m[c.cohortId] = (m[c.cohortId] ?? true) && !!c.tentative;
      setHold(m);
    }).catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("cohorts_overview");
    if (e) throw new Error(e.message);
    const list = (data ?? []) as Batch[];
    setRows(list);
    if (list.length) { const s = await supabase.rpc("batch_seats", { p_batches: list.map((b) => b.id) }); if (s.data) setSeats(s.data as typeof seats); }
  }, []);
  useEffect(() => {
    Promise.all([load(), rto<{ rtoManager: boolean; admin: boolean }>("me").then((me) => setCanManage(me.rtoManager || me.admin)).catch(() => undefined)])
      .catch((e) => setError(e instanceof Error ? e.message : "The batches could not be loaded."))
      .finally(() => setLoading(false));
  }, [load]);

  const today = todayIso();
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const whenOf = (b: Batch): Exclude<When, "all"> => b.start && b.start > today ? "upcoming" : b.end && b.end < today ? "finished" : "running";
  const courses = useMemo(() => [...new Map(rows.filter((b) => b.courseId).map((b) => [b.courseId as string, `${b.courseCode ?? ""} ${b.courseName ?? ""}`.trim()])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [rows]);
  const q = search.trim().toLowerCase();
  const base = rows.filter((b) => (!course || b.courseId === course) && (!q || [b.name, b.code, b.courseCode, b.courseName, b.unitCode].some((x) => (x ?? "").toLowerCase().includes(q))));
  const shown = base.filter((b) => (kind === "all" || kindOf(b) === kind) && (when === "all" || whenOf(b) === when));
  const kindCount = (k: Kind) => base.filter((b) => kindOf(b) === k && (when === "all" || whenOf(b) === when)).length;
  const whenCount = (w: Exclude<When, "all">) => base.filter((b) => whenOf(b) === w && (kind === "all" || kindOf(b) === kind)).length;
  const current = rows.find((b) => b.id === open?.id) ?? null;
  const running = rows.filter((b) => whenOf(b) === "running");
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const seatText = (b: Batch) => { const s = seats[b.id]; const f = s?.filled ?? b.members; return s?.allowed ? `${f} / ${s.allowed}` : `${f}`; };

  const row = (b: Batch) => {
    const k = kindOf(b), w = whenOf(b), s = seats[b.id];
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    const total = b.start && b.end ? Math.max(1, daysBetween(b.start, b.end)) : 0;
    const done = b.start && total ? Math.min(total, Math.max(0, daysBetween(b.start, today))) : 0;
    const full = s?.allowed && s.filled >= s.allowed;
    return <button key={b.id} type="button" onClick={() => setOpen({ id: b.id, tab: "week" })} data-testid="batch-row"
      /* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */
      className={`${surface} group relative flex w-full flex-wrap items-center gap-x-5 gap-y-2 overflow-hidden py-3.5 pl-5 pr-4 text-left transition hover:border-primary-300 hover:shadow-md`}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${KIND[k].bar}`} aria-hidden="true" />
      <span className="min-w-[14rem] flex-1">
        <span className="flex items-center gap-2"><b className="truncate text-foreground-950">{b.name}</b>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${KIND[k].chip}`}>{KIND[k].label}</span>
          {b.id in hold ? <HoldBadge tentative={hold[b.id]} /> : null}</span>
        <span className="block truncate text-xs text-foreground-500">{b.courseCode ?? "No course"} · {b.courseName ?? ""}</span>
      </span>
      <span className="w-56 space-y-1">
        <span className="flex justify-between text-xs text-foreground-600"><span>{shortDate(b.start)}</span><span>{shortDate(b.end)}</span></span>
        {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
        <Meter value={w === "finished" ? 1 : w === "upcoming" ? 0 : done} max={w === "running" ? total : 1} />
        <span className="block text-[11px] text-foreground-500">{w === "upcoming" ? `Starts in ${daysBetween(today, b.start ?? today)} days` : w === "finished" ? "Finished"
          : b.currentUnit ? `Unit ${b.currentUnit.index} of ${b.units} · ${b.currentUnit.code}` : `${b.units} unit${b.units === 1 ? "" : "s"}`}</span>
      </span>
      <span className="w-20 text-center"><b className={`block text-base ${full ? "text-red-700" : "text-foreground-950"}`}>{seatText(b)}</b><span className="text-[11px] text-foreground-500">students</span></span>
      <span className="w-16 text-center"><b className="block text-base text-foreground-950">{b.classes ?? 0}</b><span className="text-[11px] text-foreground-500">classes</span></span>
      <i className="ri-arrow-right-s-line text-xl text-foreground-300 group-hover:text-primary-600" aria-hidden="true" />
    </button>;
  };

  return <SidePopups><div className="mx-auto max-w-7xl space-y-5 pb-12" data-testid="resources-batches">
    <ResourceHeader icon="ri-stack-line" title="Batches"
      /* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */
      subtitle={loading ? "Loading…" : `${running.length} running · ${rows.filter((b) => whenOf(b) === "upcoming").length} upcoming · ${running.reduce((s, b) => s + b.members, 0)} students in running batches`}
      actions={canManage ? <button type="button" className={primaryBtn} onClick={() => setCohorts(true)}><i className="ri-add-line" aria-hidden="true" />New batch</button> : null} />

    <Toolbar>
      <SearchBox value={search} onChange={setSearch} placeholder="Search batches, courses or units" />
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <Chips label="When" value={when} onChange={setWhen} options={[{ id: "running", label: "Running", count: whenCount("running") }, { id: "upcoming", label: "Upcoming", count: whenCount("upcoming") },
        { id: "finished", label: "Finished", count: whenCount("finished") }, { id: "all", label: "All" }]} />
      <SearchableSelect aria-label="Course" value={course} onChange={(e) => setCourse(e.target.value)} className="max-w-[16rem] rounded-xl border-0 bg-background-100 px-3 py-2 text-sm">
        <option value="">All courses</option>{courses.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </SearchableSelect>
    </Toolbar>
    <div className="flex flex-wrap gap-1.5 px-1">
      {(["all", "coe", "voe", "prereq", "catch_up"] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ${kind === k ? "bg-foreground-900 text-white ring-foreground-900" : "bg-white text-foreground-700 ring-background-300 hover:bg-background-100"}`}>
        {k !== "all" ? <span className={`h-2 w-2 rounded-full ${KIND[k].bar}`} aria-hidden="true" /> : null}{k === "all" ? "All kinds" : KIND[k].label}
        {k !== "all" ? <span className="opacity-70">{kindCount(k)}</span> : null}</button>)}
    </div>

    {error ? <Banner tone="error" onClose={() => setError("")}>{error}</Banner> : null}
    {notice ? <Banner tone="ok" onClose={() => setNotice("")}>{notice}</Banner> : null}

    {loading ? <LoadingState variant="list" rows={8} label="Loading batches" />
      : !rows.length ? <Empty icon="ri-stack-line" title="No batches yet" text="Batches are made from a course's cohort (intake). Use New batch to start one." />
      : !shown.length ? <Empty icon="ri-search-line" title="No batches match" text="Try another search, kind or time." />
      : <div className="space-y-2">{shown.map(row)}</div>}

    {current && open ? <Modal open title={current.name} width="max-w-5xl" onClose={() => { setOpen(null); void load(); }}>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${KIND[kindOf(current)].chip}`}>{KIND[kindOf(current)].label}</span>
        <span className="text-foreground-700">{current.courseCode} · {shortDate(current.start)} – {shortDate(current.end)}</span>
        <button type="button" onClick={() => setStudents(current)} className={`${ghostBtn} ml-auto !py-1.5`}><i className="ri-team-line" aria-hidden="true" />Students · {seatText(current)}</button>
      </div>
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <PopupTabs value={open.tab} onChange={(tab) => setOpen({ ...open, tab })} tabs={[{ id: "week", label: "Weekly timetable", icon: "ri-calendar-schedule-line" },
        { id: "delivered", label: "Sessions delivered", icon: "ri-checkbox-circle-line" }, { id: "settings", label: "Name & seats", icon: "ri-settings-3-line" }]} />
      {open.tab === "week" ? <BatchWeekPanel key={current.id} batchId={current.id} canManage={canManage} end={current.end} onSaved={load} />
        : open.tab === "delivered" ? <BatchDelivery key={current.id} batchId={current.id} />
        : <BatchSettings key={current.id} batch={current} seats={seats[current.id]?.seats ?? null} room={seats[current.id]?.room ?? null} canManage={canManage}
          onDone={async (m) => { setNotice(m); await load(); }} onError={setError} />}
    </Modal> : null}

    {students ? <BatchStudentsDialog batchId={students.id} title={students.name} onClose={() => { setStudents(null); void load(); }} /> : null}
    {cohorts ? <Modal open title="Cohorts · new batches" width="max-w-7xl" onClose={() => { setCohorts(false); void load(); }}><CohortsPage /></Modal> : null}
  </div></SidePopups>;
}

function BatchSettings({ batch, seats, room, canManage, onDone, onError }: {
  batch: Batch; seats: number | null; room: number | null; canManage: boolean; onDone: (m: string) => Promise<void>; onError: (m: string) => void;
}) {
  const [name, setName] = useState(batch.name);
  const [seat, setSeat] = useState(seats ? String(seats) : "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); onError("");
    try {
      if (name.trim() && name.trim() !== batch.name) { const { error: e } = await supabase.rpc("batch_rename", { p_batch: batch.id, p_name: name.trim() }); if (e) throw new Error(e.message); }
      if ((seat.trim() || null) !== (seats ? String(seats) : null)) { const { error: e } = await supabase.rpc("batch_set_seats", { p_batch: batch.id, p_seats: seat.trim() ? Number(seat) : null }); if (e) throw new Error(e.message); }
      await onDone(`${name.trim() || batch.name} saved.`);
    } catch (e) { onError(e instanceof Error ? e.message : "Not saved."); } finally { setBusy(false); }
  };
  return <div className="max-w-md space-y-3">
    {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
    <label className={label}>Batch name<input disabled={!canManage} maxLength={80} className={field} value={name} onChange={(e) => setName(e.target.value)} /></label>
    <label className={label}>Seats<input disabled={!canManage} type="number" min={1} max={1000} className={field} value={seat} onChange={(e) => setSeat(e.target.value)}
      /* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */
      placeholder={room ? `Room's ${room} seats` : "No limit"} />
      <span className="mt-1 block font-normal text-foreground-500">Empty = the room's capacity. Students are not placed past it.</span></label>
    {canManage ? <button type="button" className={primaryBtn} disabled={busy || !name.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
      : <p className="text-sm text-foreground-600">Only an Admin or RTO Manager can change a batch.</p>}
  </div>;
}

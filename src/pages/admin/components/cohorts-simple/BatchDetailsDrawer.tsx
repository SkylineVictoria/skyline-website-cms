// BATCH-SCREENS (owner 2026-12-17): one batch in a drawer over the Batches home: header (name, status, seats, trainer, room, Move students,
// Edit) and the tabs Students · Timetable · Resources · History. The rest of the batch tools stay behind "More details" (the full batch drawer).
// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): layout and wording only; batch_drawer, batch_history and the existing
// rename / seats / activate / delete calls; the database checks every rule; no configurable value.
// STUDENT-TIMETABLE-FROM-BATCH (owner 2026-12-17: "On click of student we should open student timetable allow change to prereq and regular
// batch from here too"): a student's row opens their timetable (StudentTimetable: their batches with trainer, room and Move; their week of classes; their units). "Unit n of N"
// counts each unit once (a PreReq batch runs its unit before every master unit start).
// rule-policy: technical student-timetable-from-batch 2026-12-17 owner (STUDENT-TIMETABLE-FROM-BATCH): layout only; student_timeline and the Move drawer; no configurable value.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import type { BatchView, BatchClass } from "@/pages/admin/lms/BatchDrawer";
import { BatchDrawerBody } from "@/pages/admin/lms/BatchDrawer";
import BatchResourcesDialog from "@/pages/admin/lms/BatchResourcesDialog";
import { Avatar, KindTag, People, RefusalBanner, ResultCard, SeatsBar, Skeleton, StatusPill } from "./batchKit";
import { addDays, btnGhost, btnPrimary, btnSoft, day, dayName, dayShort, field, hm, melbourneToday, refusal, statusOf, type Kind } from "./batchUtil";
import MoveStudentDrawer from "./MoveStudentDrawer";
import StudentTimetable from "./StudentTimetable";

export type Tab = "students" | "timetable" | "resources" | "history";
/** Where the drawer opens: a tab, or the Edit drawer (only for staff who may manage the batch; otherwise Students). */
export type OpenAt = Tab | "edit";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "students", label: "Students", icon: "ri-team-line" }, { id: "timetable", label: "Timetable", icon: "ri-calendar-2-line" },
  { id: "resources", label: "Resources", icon: "ri-door-open-line" }, { id: "history", label: "History", icon: "ri-history-line" },
];
type History = { id: number; at: string; action: string; reason: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null; who: string | null };

export default function BatchDetailsDrawer(props: { batchId: string; openAt?: OpenAt; onClose: () => void; onChanged: (message?: string) => void; onDeleted: (message: string) => void }) {
  return <BatchDetailsBody {...props} />;
}

/** The batch details; inline (in the record drawer, which has its own frame) or in its own drawer. */
export function BatchDetailsBody({ batchId, openAt, onClose, onChanged = () => undefined, onDeleted = () => undefined, inline = false }: { batchId: string; openAt?: OpenAt; onClose?: () => void;
  onChanged?: (message?: string) => void; onDeleted?: (message: string) => void; inline?: boolean }) {
  const [b, setB] = useState<BatchView | null>(null);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  const [tab, setTab] = useState<Tab>(openAt && openAt !== "edit" ? openAt : "students");
  const [editing, setEditing] = useState(false);
  const [more, setMore] = useState(false);
  const [moving, setMoving] = useState<{ enrolmentId: string; name: string } | null>(null);
  const [pickMove, setPickMove] = useState(false);
  const [timeline, setTimeline] = useState<{ enrolmentId: string; name: string } | null>(null);
  const [openBatch, setOpenBatch] = useState<string | null>(null);
  const [result, setResult] = useState<{ title: string; lines: string[] } | null>(null);
  // seats allowed as the cards show them (the batch's own seats, else its room's size: batch_seats)
  const [allowed, setAllowed] = useState<number | null>(null);
  const load = useCallback(async () => {
    const [{ data, error: e }, seats] = await Promise.all([supabase.rpc("batch_drawer", { p_batch: batchId }), supabase.rpc("batch_seats", { p_batches: [batchId] })]);
    if (e) { setError(refusal(e)); return; }
    setB(data as BatchView);
    setAllowed(((seats.data ?? {}) as Record<string, { allowed: number | null }>)[batchId]?.allowed ?? null);
  }, [batchId]);
  useEffect(() => { setB(null); void load(); }, [load]);
  useDataChanged(load);
  // opened from the Status column: Edit, once the batch is loaded and only when it may be managed
  const [editAsked, setEditAsked] = useState(openAt === "edit");
  useEffect(() => { if (editAsked && b) { setEditAsked(false); if (b.canManage) setEditing(true); } }, [editAsked, b]);
  const kind = (b?.type === "prerequisite" ? "prerequisite" : "regular") as Kind;
  const firstClass = b?.classes.find((c) => !c.past && c.status !== "cancelled") ?? null;

  const titleNode = b ? <span className="flex flex-wrap items-center gap-2"><KindTag kind={kind} />{b.name}<StatusPill status={statusOf(b.active, b.filled)} /></span> : "Batch";
  const actionsNode = b?.canManage ? <button type="button" className={btnGhost} onClick={() => setMore(true)} data-testid="batch-more-details">More details</button> : null;
  const wrap = (children: ReactNode) => inline
    ? <div className="space-y-4" data-testid="batch-details"><div className="flex flex-wrap items-center justify-between gap-2 text-lg font-semibold text-foreground-900">{titleNode}{actionsNode}</div>{children}</div>
    : <Drawer width="wide" testId="batch-details" onClose={onClose ?? (() => undefined)} title={titleNode} actions={actionsNode}>{children}</Drawer>;
  return wrap(<>
    <div className="space-y-5">
      <RefusalBanner error={error} onClose={() => setError(null)} />
      {!b ? <div className="space-y-3"><Skeleton className="h-16 w-full" /><Skeleton className="h-8 w-2/3" /><Skeleton className="h-40 w-full" /></div> : <>
        <section className="grid gap-4 rounded-2xl border border-background-200 bg-gradient-to-br from-white to-background-50 p-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-3">
            <p className="text-sm text-foreground-600">{b.courseCode} · {(b.calendar ?? "").toUpperCase()} · {b.start ? `${dayShort(b.start)} – ${day(b.end)}` : "Dates come from the master calendar"}</p>
            <div className="max-w-sm"><SeatsBar filled={b.filled} allowed={b.capacity ?? allowed} /></div>
            <People trainer={firstClass?.trainer ?? b.trainer} room={firstClass?.room ?? b.room} />
            <div className="max-w-xl border-t border-background-200 pt-3"><WeekCalendar b={b} trainer={firstClass?.trainer ?? b.trainer} room={firstClass?.room ?? b.room} /></div>
          </div>
          {b.canManage ? <div className="flex flex-wrap items-start gap-2 sm:flex-col sm:items-stretch">
            <button type="button" className={btnPrimary} disabled={!b.students.length} onClick={() => setPickMove(true)} data-testid="batch-move-students"
              title={b.students.length ? undefined : "No student in this batch yet"}><i className="ri-arrow-left-right-line" aria-hidden="true" />Move students</button>
            <button type="button" className={btnSoft} onClick={() => setEditing(true)} data-testid="batch-edit"><i className="ri-pencil-line" aria-hidden="true" />Edit</button>
          </div> : null}
        </section>
        {result ? <ResultCard title={result.title} lines={result.lines} /> : null}
        <nav className="-mx-1 flex gap-1 overflow-x-auto border-b border-background-200 px-1" role="tablist">
          {TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={`batch-tab-${t.id}`}
            className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition ${tab === t.id ? "border-primary-600 font-semibold text-primary-700" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>
            <i className={t.icon} aria-hidden="true" />{t.label}{t.id === "students" ? <span className="rounded-full bg-background-100 px-1.5 text-xs">{b.students.length}</span> : null}</button>)}
        </nav>
        <div key={tab} className="fade-in">
          {tab === "students" ? <StudentsTab b={b} kind={kind} onMove={(s) => setMoving(s)} onOpen={(s) => setTimeline(s)} onBatch={(id) => setOpenBatch(id)} /> : null}
          {tab === "timetable" ? <TimetableTab b={b} /> : null}
          {tab === "resources" ? <ResourcesTab b={b} onDone={(m) => { setResult({ title: "Resources changed", lines: [m] }); void load(); onChanged(); }} /> : null}
          {tab === "history" ? <HistoryTab b={b} /> : null}
        </div>
      </>}
    </div>
    {b && pickMove ? <Drawer title="Move students" width="narrow" onClose={() => setPickMove(false)} testId="batch-move-pick">
      <p className="mb-3 text-sm text-foreground-600">Who is moving?</p>
      <ul className="space-y-2">{b.students.map((s) => <li key={s.enrolmentId}>
        <button type="button" onClick={() => { setPickMove(false); setMoving({ enrolmentId: s.enrolmentId, name: s.name }); }}
          className="flex w-full items-center gap-3 rounded-xl border border-background-200 bg-white p-3 text-left hover:border-primary-300 hover:bg-primary-50/40">
          <Avatar name={s.name} /><span className="min-w-0 flex-1 truncate font-medium">{s.name}</span><i className="ri-arrow-right-s-line text-foreground-400" aria-hidden="true" /></button></li>)}</ul>
    </Drawer> : null}
    {b && timeline ? <StudentTimetable enrolmentId={timeline.enrolmentId} name={timeline.name} canMove={b.canManage} onClose={() => setTimeline(null)} onBatch={(id) => setOpenBatch(id)}
      onChanged={(title) => { void load(); onChanged(title); }} /> : null}
    {openBatch ? <BatchDetailsDrawer batchId={openBatch} onClose={() => setOpenBatch(null)} onChanged={(m) => { void load(); onChanged(m); }} onDeleted={(m) => { setOpenBatch(null); onChanged(m); }} /> : null}
    {b && moving ? <MoveStudentDrawer from={{ id: b.id, name: b.name, kind, side: b.calendar === "voe" ? "voe" : "coe" }} student={moving} onClose={() => setMoving(null)}
      onMoved={(title, lines) => { setMoving(null); setResult({ title, lines }); void load(); onChanged(title); }} /> : null}
    {b && editing ? <EditBatch b={b} onClose={() => setEditing(false)} onSaved={(m) => { setEditing(false); setResult({ title: m, lines: [] }); void load(); onChanged(m); }} onDeleted={onDeleted} /> : null}
    {more ? <Drawer title={b?.name ?? "Batch"} width="full" onClose={() => { setMore(false); void load(); }} testId="batch-more"><BatchDrawerBody batchId={batchId} /></Drawer> : null}
  </>);
}

function StudentsTab({ b, kind, onMove, onOpen, onBatch }: { b: BatchView; kind: Kind; onMove: (s: { enrolmentId: string; name: string }) => void;
  onOpen: (s: { enrolmentId: string; name: string }) => void; onBatch: (id: string) => void }) {
  // each student's batch of the other kind as a small chip (a PreReq batch: their Regular; a Regular batch: their PreReq); a click opens it
  const [regular, setRegular] = useState<Record<string, { id: string; name: string }>>({});
  const other = kind === "prerequisite" ? "regular" : "prerequisite";
  const ids = b.students.map((s) => s.enrolmentId).join(",");
  useEffect(() => {
    if (!ids) { setRegular({}); return; }
    let live = true;
    void (async () => {
      const { data } = await supabase.from("batch_students").select("enrolment_id,batch_id").in("enrolment_id", ids.split(",")).is("archived_at", null).is("unit_id", null);
      const rows = (data ?? []) as { enrolment_id: string; batch_id: string }[];
      const bids = [...new Set(rows.map((r) => r.batch_id))];
      const { data: bs } = bids.length ? await supabase.from("intake_batches").select("id,name,code,cohort_type").in("id", bids).eq("cohort_type", other) : { data: [] };
      const names = new Map(((bs ?? []) as { id: string; name: string | null; code: string | null }[]).map((x) => [x.id, x.name || x.code || "Batch"]));
      const out: Record<string, { id: string; name: string }> = {};
      for (const r of rows) { const n = names.get(r.batch_id); if (n) out[r.enrolment_id] = { id: r.batch_id, name: n }; }
      if (live) setRegular(out);
    })();
    return () => { live = false; };
  }, [other, ids]);
  if (!b.students.length) return <div className="rounded-2xl border border-dashed border-background-300 p-6 text-center text-sm text-foreground-600" data-testid="students-empty">
    <i className="ri-user-add-line mb-2 block text-2xl text-foreground-400" aria-hidden="true" />No student yet. Place a student from their Qualification; this batch then becomes Active.</div>;
  const total = new Set(b.units.map((u) => u.unitId)).size;
  return <ul className="divide-y divide-background-100 overflow-hidden rounded-2xl border border-background-200 bg-white" data-testid="students-list">
    {b.students.map((s) => <li key={s.enrolmentId} className="flex flex-wrap items-center gap-3 px-4 py-3">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left hover:bg-background-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-400"
        onClick={() => onOpen({ enrolmentId: s.enrolmentId, name: s.name })} title="Open their timetable" data-testid="student-open-timetable">
      <Avatar name={s.name} />
      <span className="block min-w-0 flex-1">
        <span className="block truncate font-medium text-foreground-900 underline-offset-2 hover:underline">{s.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground-600">
          <span>{s.waitingPrereq ? "Waiting for PreReq" : s.status === "active" ? "Studying" : s.status.charAt(0).toUpperCase() + s.status.slice(1)}</span>
          {total ? <span>· Unit {Math.max(1, Math.min(s.unitNo || 1, total))} of {total}</span> : null}
          {s.now ? <span className="text-foreground-500">· {s.now.code} until {dayShort(s.now.end)}</span> : null}
          
        </span>
      </span>
      </button>
      {regular[s.enrolmentId] ? <button type="button" onClick={() => onBatch(regular[s.enrolmentId].id)} title={`Open ${regular[s.enrolmentId].name}`} data-testid="student-other-batch"
        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold hover:ring-2 ${other === "regular" ? "bg-primary-50 text-primary-800 hover:ring-primary-200" : "bg-violet-50 text-violet-800 hover:ring-violet-200"}`}>
        <i className={other === "regular" ? "ri-arrow-right-line" : "ri-arrow-left-line"} aria-hidden="true" />{regular[s.enrolmentId].name}</button> : null}
      {b.canManage ? <button type="button" className={btnSoft} onClick={() => onMove({ enrolmentId: s.enrolmentId, name: s.name })} data-testid="student-move">Move</button> : null}
    </li>)}
  </ul>;
}

const mondayOf = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return addDays(d, -((x.getUTCDay() + 6) % 7)); };
function TimetableTab({ b }: { b: BatchView }) {
  const today = melbourneToday();
  const live = b.classes.filter((c) => c.status !== "cancelled");
  const startWeek = mondayOf(live.find((c) => c.date >= today)?.date ?? today);
  const [week, setWeek] = useState(startWeek);
  useEffect(() => setWeek(startWeek), [startWeek]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const inWeek = (d: string) => live.filter((c) => c.date === d).sort((x, y) => x.start.localeCompare(y.start));
  const shownDays = days.filter((d, i) => i < 5 || inWeek(d).length);
  return <div className="space-y-6">
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-foreground-900">Week of {dayShort(week)}</h3>
        <div className="flex gap-1">
          <button type="button" className={btnSoft} onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
          <button type="button" className={btnSoft} onClick={() => setWeek(mondayOf(today))}>Today</button>
          <button type="button" className={btnSoft} onClick={() => setWeek(addDays(week, 7))} aria-label="Next week"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
        </div>
      </div>
      <div className={`grid gap-2 grid-cols-1 sm:grid-cols-3 ${shownDays.length > 5 ? "lg:grid-cols-7" : "lg:grid-cols-5"}`} data-testid="timetable-week">
        {shownDays.map((d) => <div key={d} className={`min-h-[6rem] rounded-xl border p-2 ${d === today ? "border-primary-300 bg-primary-50/40" : "border-background-200 bg-white"}`}>
          <p className={`mb-2 text-xs font-semibold ${d === today ? "text-primary-700" : "text-foreground-500"}`}>{dayName(d)}</p>
          {inWeek(d).length ? inWeek(d).map((c) => <ClassChip key={c.id} c={c} />) : <p className="text-xs text-foreground-400">No class</p>}
        </div>)}
      </div>
    </section>
    <section className="space-y-2">
      <h3 className="font-semibold text-foreground-900">Units</h3>
      {!b.units.length ? <p className="text-sm text-foreground-600">Units are laid on the master calendar with the first student.</p>
        : <ol className="relative space-y-1.5 border-l-2 border-background-200 pl-4" data-testid="timetable-units">
          {b.units.map((u) => { const past = u.end < today, now = u.start <= today && u.end >= today;
            return <li key={u.id} className="relative">
              <span className={`absolute -left-[1.4rem] top-3 h-3 w-3 rounded-full border-2 ${now ? "border-primary-600 bg-primary-600 ring-4 ring-primary-100" : past ? "border-background-300 bg-background-200" : "border-primary-400 bg-white"}`} aria-hidden="true" />
              <div className={`flex flex-wrap items-center gap-x-3 rounded-xl px-3 py-2 ${now ? "bg-primary-50 ring-1 ring-primary-200" : past ? "text-foreground-400" : "bg-white"}`}>
                <span className={`font-semibold ${past ? "" : "text-foreground-900"}`}>{u.code}</span>
                <span className="min-w-0 flex-1 truncate text-sm">{u.name}</span>
                <span className="text-xs tabular-nums">{dayShort(u.start)} – {dayShort(u.end)}</span>
                {now ? <span className="rounded-full bg-primary-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">Now</span> : null}
              </div></li>; })}
        </ol>}
    </section>
  </div>;
}
function ClassChip({ c }: { c: BatchClass }) {
  return <div className={`mb-1.5 rounded-lg border-l-4 px-2 py-1.5 text-xs ${c.past ? "border-background-300 bg-background-50 text-foreground-500" : "border-primary-500 bg-primary-50/60 text-foreground-800"}`}>
    <p className="font-semibold tabular-nums">{hm(c.start)}–{hm(c.end)}</p>
    {c.unit ? <p className="truncate">{c.unit}</p> : null}
    <p className="truncate text-foreground-500">{[c.trainer, c.room].filter(Boolean).join(" · ") || "No trainer or room"}</p>
  </div>;
}

function ResourcesTab({ b, onDone }: { b: BatchView; onDone: (m: string) => void }) {
  const [dialog, setDialog] = useState<{ sessionId?: string; date?: string; title: string } | null>(null);
  const upcoming = b.classes.filter((c) => !c.past && c.status !== "cancelled").slice(0, 30);
  return <div className="space-y-4">
    {b.canManage ? <div className="grid gap-2 sm:grid-cols-2">
      <button type="button" className={`${btnSoft} justify-start`} onClick={() => setDialog({ title: `Change trainer or room · ${b.name}` })} data-testid="resources-whole">
        <i className="ri-stack-line text-lg text-primary-600" aria-hidden="true" /><span className="text-left"><b className="block">Whole batch or from a date</b><span className="text-xs font-normal text-foreground-500">Pick in the next step</span></span></button>
      <div className="rounded-xl border border-background-200 bg-background-50 px-3 py-2 text-xs text-foreground-600">For one class, use <b>Change</b> on that class below.</div>
    </div> : null}
    {!upcoming.length ? <p className="text-sm text-foreground-600">No class booked yet.</p> : <ul className="divide-y divide-background-100 overflow-hidden rounded-2xl border border-background-200 bg-white" data-testid="resources-classes">
      {upcoming.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
        <span className="w-28 shrink-0 font-medium">{dayName(c.date)}</span>
        <span className="w-24 shrink-0 tabular-nums text-foreground-600">{hm(c.start)}–{hm(c.end)}</span>
        <span className="min-w-0 flex-1"><People trainer={c.trainer} room={c.room} /></span>
        {b.canManage ? <button type="button" className={btnGhost} onClick={() => setDialog({ sessionId: c.id, date: c.date, title: `Change trainer or room · ${dayName(c.date)}` })}>Change</button> : null}
      </li>)}
    </ul>}
    {dialog ? <BatchResourcesDialog batchId={b.id} sessionId={dialog.sessionId ?? null} sessionDate={dialog.date ?? null} title={dialog.title} onClose={() => setDialog(null)} onDone={(m) => { setDialog(null); onDone(m); }} /> : null}
  </div>;
}

// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): how history entries read; display only; no configurable value.
const SYSTEM = new Set(["batch_resources_confirmed", "batch_logic_morning", "batch_logic_morning_kept_held", "resources_released_no_student", "batch_classes_made_soft", "batch_week_followed", "batch_classes_kept_while_off", "room_clash_override"]);
function HistoryTab({ b }: { b: BatchView }) {
  const [rows, setRows] = useState<History[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { void supabase.rpc("batch_history", { p_batch: b.id }).then(({ data }) => setRows((data as History[] | null) ?? [])); }, [b.id]);
  const names = useMemo(() => new Map(b.students.map((s) => [s.enrolmentId, s.name])), [b.students]);
  const [batchNames, setBatchNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const ids = [...new Set((rows ?? []).flatMap((r) => [r.after?.to, r.after?.from]).filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/.test(x)))];
    if (!ids.length) return;
    void supabase.from("intake_batches").select("id,name,code").in("id", ids).then(({ data }) => setBatchNames(Object.fromEntries(((data ?? []) as { id: string; name: string | null; code: string | null }[]).map((x) => [x.id, x.name || x.code || "a batch"]))));
  }, [rows]);
  if (!rows) return <div className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>;
  const who = (e: unknown) => (typeof e === "string" ? names.get(e) ?? "A student" : "A student");
  const bn = (x: unknown) => (typeof x === "string" ? batchNames[x] ?? "another batch" : "another batch");
  const text = (r: History): string => {
    const a = r.after ?? {};
    switch (r.action) {
      case "batch_student_changed": return `${who(a.enrolment)} moved from ${bn(a.from)} to ${bn(a.to)}`;
      case "cohort_member_added": return `${who(a.enrolment)} joined`;
      case "cohort_member_removed": return `${who(a.enrolment)} left`;
      case "batch_made_for_student": return "Batch made with its first student";
      case "batch_made_manually": case "parallel_batch_added": case "cohort_created": return "Batch made";
      case "batch_activated": return "Batch made active";
      case "batch_deactivated": return "Batch made inactive";
      case "batch_seats_set": return `Seats changed to ${a.to ?? "no limit"}`;
      case "batch_resources_set": return `Trainer or room changed for ${a.classes ?? "some"} class${a.classes === 1 ? "" : "es"}`;
      case "placement_resources_booked": return `Trainer and room booked for ${a.classes ?? ""} classes`;
      case "batch_week_saved": return "Class times saved";
      case "prereq_run_made": return `PreReq classes laid ${typeof a.start === "string" ? dayShort(a.start) : ""}${typeof a.end === "string" ? ` – ${dayShort(a.end)}` : ""}`;
      case "batch_first_student": return "First student joined";
      case "batch_no_students": return "Last student left";
      default: { const t = r.action.replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); }
    }
  };
  const list = rows.filter((r) => all || !SYSTEM.has(r.action));
  return <div className="space-y-3">
    {!list.length ? <p className="text-sm text-foreground-600">Nothing has changed yet.</p> : <ol className="space-y-2" data-testid="history-list">
      {list.map((r) => <li key={r.id} className="flex gap-3 rounded-xl border border-background-200 bg-white px-3 py-2 text-sm">
        <span className="w-16 shrink-0 text-xs font-semibold text-foreground-500">{dayShort(r.at.slice(0, 10))}</span>
        <span className="min-w-0 flex-1"><span className="text-foreground-900">{text(r)}</span>{r.reason ? <span className="text-foreground-600"> — reason: {r.reason}</span> : null}
          {r.who ? <span className="block text-xs text-foreground-500">by {r.who}</span> : null}</span></li>)}
    </ol>}
    {rows.some((r) => SYSTEM.has(r.action)) ? <button type="button" className={btnGhost} onClick={() => setAll((v) => !v)}>{all ? "Hide automatic entries" : "Show automatic entries too"}</button> : null}
  </div>;
}

function EditBatch({ b, onClose, onSaved, onDeleted }: { b: BatchView; onClose: () => void; onSaved: (m: string) => void; onDeleted: (m: string) => void }) {
  const [name, setName] = useState(b.name);
  const [seats, setSeats] = useState(b.capacity === null ? "" : String(b.capacity));
  const [active, setActive] = useState(b.active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const empty = b.students.length === 0 && b.filled === 0;
  const save = async () => {
    setBusy(true); setError(null);
    if (name.trim() && name.trim() !== b.name) { const r = await supabase.rpc("batch_rename", { p_batch: b.id, p_name: name.trim() }); if (r.error) { setBusy(false); setError(refusal(r.error)); return; } }
    const want = seats.trim() ? Number(seats) : null;
    if (want !== b.capacity) { const r = await supabase.rpc("batch_set_seats", { p_batch: b.id, p_seats: want }); if (r.error) { setBusy(false); setError(refusal(r.error)); return; } }
    if (active !== b.active) { const r = await supabase.rpc("batch_set_active", { p_batch: b.id, p_active: active }); if (r.error) { setBusy(false); setError(refusal(r.error)); return; } }
    setBusy(false); onSaved(`${name.trim() || b.name} saved`);
  };
  const remove = async () => {
    setBusy(true); setError(null);
    const r = await supabase.rpc("cohort_delete", { p_cohort: b.id });
    setBusy(false);
    if (r.error) { setError(refusal(r.error)); setConfirmDelete(false); return; }
    onDeleted(`${b.name} deleted`);
  };
  return <Drawer title={`Edit ${b.name}`} width="narrow" onClose={() => { if (!busy) onClose(); }} testId="batch-edit-drawer">
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="block text-sm font-medium">Name<input className={`${field} mt-1`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="edit-name" /></label>
      <label className="block text-sm font-medium">Seats<input className={`${field} mt-1`} type="number" min={1} max={1000} value={seats} placeholder="No limit" onChange={(e) => setSeats(e.target.value)} data-testid="edit-seats" /></label>
      <label className="flex items-center justify-between gap-3 rounded-xl border border-background-200 bg-white px-3 py-2.5 text-sm">
        <span><b className="block">Active</b><span className="text-xs text-foreground-500">{b.filled > 0 ? "A batch with students stays active; move them out to switch it off."
          : b.active ? "An inactive batch holds no room or trainer." : "A batch is switched on by moving a student into it: use Active in the Status drop-down on Cohorts."}</span></span>
        {/* BATCH-STATUS-DROPDOWN: an empty batch is not switched on here (it needs a student); one with students is not switched off */}
        <input type="checkbox" className="h-5 w-5 accent-primary-600 disabled:opacity-40" checked={active} disabled={b.filled > 0 || (!b.active && !active)}
          onChange={(e) => setActive(e.target.checked)} data-testid="edit-active" /></label>
      <RefusalBanner error={error} />
      <div className="flex justify-end gap-2"><button type="button" className={btnSoft} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={btnPrimary} disabled={busy || !name.trim()} data-testid="edit-save">{busy ? "Saving…" : "Save"}</button></div>
    </form>
    <section className="mt-8 border-t border-background-200 pt-4">
      {!empty ? <div className="flex flex-wrap items-center gap-2"><button type="button" disabled className="inline-flex cursor-not-allowed items-center gap-1.5 text-sm font-semibold text-rose-700 opacity-40" data-testid="batch-delete-locked"><i className="ri-delete-bin-line" aria-hidden="true" />Delete batch</button>
        <span className="text-xs text-foreground-500">Move its students to another batch first: only an empty batch can be deleted.</span></div>
        : confirmDelete ? <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" role="alert">
          <span className="flex-1">Delete {b.name}? This can&rsquo;t be undone.</span>
          <button type="button" className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50" disabled={busy} onClick={() => void remove()} data-testid="delete-confirm">{busy ? "Deleting…" : "Delete"}</button>
          <button type="button" className={btnSoft} disabled={busy} onClick={() => setConfirmDelete(false)}>Keep it</button></div>
        : <button type="button" className="inline-flex items-center gap-1.5 text-sm font-semibold text-rose-700 hover:underline" onClick={() => setConfirmDelete(true)} data-testid="batch-delete"><i className="ri-delete-bin-line" aria-hidden="true" />Delete this batch</button>}
    </section>
  </Drawer>;
}

// BATCH-WEEK-CALENDAR (owner 2026-12-17, on the batch drawer header: "no show weely calender here", "this shoulw comeup as weekly schedule
// ... weekly calender not showing", then "seems clutter plz fix it properly"): a compact weekly schedule from the batch's booked classes
// (four weeks from its next class): a row per class time it uses, Mon to Fri (Sat / Sun only when used), a filled block where it has a class;
// a block names its trainer or room only when it differs from the batch's own (shown in the header). Read-only; PreReq and Regular.
// rule-policy: technical batch-week-calendar 2026-12-17 owner (BATCH-WEEK-CALENDAR): layout only; batch_drawer's classes; no configurable value.
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function WeekCalendar({ b, trainer, room }: { b: BatchView; trainer: string | null; room: string | null }) {
  const today = melbourneToday();
  const isoDow = (d: string) => { const x = new Date(`${d}T00:00:00Z`).getUTCDay(); return x === 0 ? 7 : x; };
  const ahead = b.classes.filter((c) => c.status !== "cancelled" && c.date >= today).sort((x, y) => x.date.localeCompare(y.date) || x.start.localeCompare(y.start));
  const until = ahead.length ? addDays(ahead[0].date, 27) : today;
  const span = ahead.filter((c) => c.date <= until);
  const times = [...new Set(span.map((c) => `${hm(c.start)}–${hm(c.end)}`))].sort();
  const days = WEEKDAYS.map((_, i) => i + 1).filter((wd) => wd <= 5 || span.some((c) => isoDow(c.date) === wd));
  const at = (t: string, wd: number) => span.find((c) => isoDow(c.date) === wd && `${hm(c.start)}–${hm(c.end)}` === t) ?? null;
  const hours = times.reduce((h, t) => h + days.filter((wd) => at(t, wd)).length * ((Number(t.slice(6, 8)) * 60 + Number(t.slice(9, 11)) - Number(t.slice(0, 2)) * 60 - Number(t.slice(3, 5))) / 60), 0);
  const block = b.type === "prerequisite" ? "bg-violet-100 text-violet-900" : "bg-primary-100 text-primary-900";
  return <section className="space-y-2" data-testid="batch-week-calendar">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-sm font-semibold text-foreground-900">Weekly schedule</h3>
      {span.length ? <span className="text-xs text-foreground-500">{Math.round(hours * 10) / 10} h a week</span> : null}
    </div>
    {!span.length ? <p className="text-sm text-foreground-600">No class ahead. Class times, trainer and room are set when the first student joins (or in Move).</p>
      : <div className="grid gap-1 text-xs" style={{ gridTemplateColumns: `6.5rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <span />
        {days.map((wd) => <span key={wd} className="text-center font-semibold text-foreground-500">{WEEKDAYS[wd - 1]}</span>)}
        {times.map((t) => [
          <span key={`${t}-l`} className="self-center font-semibold tabular-nums text-foreground-700">{t}</span>,
          ...days.map((wd) => { const c = at(t, wd);
            const extra = c ? [c.trainer && c.trainer !== trainer ? c.trainer : null, c.room && c.room !== room ? c.room : null].filter(Boolean).join(" · ") : "";
            const missing = c && (!c.trainerId || !c.roomId);
            return <span key={`${t}-${wd}`} title={c ? [c.trainer, c.room].filter(Boolean).join(" · ") || "No trainer or room" : undefined}
              className={`flex h-8 items-center justify-center truncate rounded-md px-1 ${!c ? "bg-background-50" : missing ? "bg-amber-100 text-amber-900" : block}`}>
              {c ? (missing ? "No trainer / room" : extra || <i className="ri-check-line" aria-hidden="true" />) : null}</span>; }),
        ])}
      </div>}
  </section>;
}

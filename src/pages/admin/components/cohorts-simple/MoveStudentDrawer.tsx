// BATCH-SCREENS · Move student (owner 2026-12-17): one focused drawer in 3 steps. 1 Where to: the other batches of the same course, kind and
// side (batch_change_options, plus inactive ones, which become active), best matches first, full ones greyed with the reason. 2 Check: the
// student's units before and after (PreReq then Regular); finished units stay "Done"; Regular units that would start before the student's
// own PreReq ends are shown as moved after it. 3 Confirm: a reason, then batch_change_student. The database lays the real dates.
// MOVE-BOTH-PARTS (owner 2026-12-17: "if u r in prereq batch moving prereq batch it should give option for Current regular batch and in case
// admin want to change it too allow it"): a next step (after Where to; owner: "dont put on same screen on next give this option") shows the student's current batch of the other kind (PreReq / Regular), kept by default,
// with the other batches of that kind to pick; Check shows both, and Move moves PreReq first, then Regular, each with the same reason.
// rule-policy: technical move-both-parts 2026-12-17 owner (MOVE-BOTH-PARTS): which batches the drawer offers; batch_change_student checks every rule; no configurable value.
// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): layout and wording only; batch_change_options / batch_change_student and the
// student's own timeline; the database checks every rule; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { useRoomsStaff } from "@/pages/admin/lib/roomsStaff";
import type { ProgressCourse } from "@/pages/admin/components/StudyProgress";
import { UNIT_STATUS } from "@/pages/admin/components/unitStatus";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import { People, RefusalBanner, ResultCard, SeatsBar, Skeleton, Steps } from "./batchKit";
import { btnPrimary, btnSoft, dayShort, field, KIND_LABEL, melbourneToday, refusal, weekText, type Kind, type Side } from "./batchUtil";

export interface TimelineUnit { kind: "prereq" | "regular" | "catch_up" | "waiting"; code?: string; name?: string; start: string | null; end: string | null; done?: boolean; unitId?: string; batch?: string; batchId?: string; status?: string }
interface Option { id: string; name: string; filled: number; allowed: number | null; week: string | null; start: string | null; waiting?: boolean; staffReady?: boolean; inactive?: boolean; noStaff?: boolean;
  trainer: string | null; room: string | null; nextAt: string | null; dates: Map<string, { start: string; end: string }[]> }
type Row = { code: string; name: string; kind: "prereq" | "regular"; before: { start: string | null; end: string | null }; after: { start: string | null; end: string | null } | null; done: boolean; moved: boolean; redated: boolean };

const isFull = (o: Option) => o.allowed !== null && o.filled >= o.allowed;

export default function MoveStudentDrawer({ from, student, onClose, onMoved, preferTo }: { from: { id: string; name: string; kind: Kind; side: Side }; student: { enrolmentId: string; name: string };
  onClose: () => void; onMoved: (title: string, lines: string[]) => void; /** the batch to move to, picked already (Activate from Cohorts) */ preferTo?: string }) {
  const { rooms, staff } = useRoomsStaff();
  const [step, setStep] = useState(0);
  const [opts, setOpts] = useState<Option[] | null>(null);
  const [units, setUnits] = useState<TimelineUnit[] | null>(null);
  const [pick, setPick] = useState(preferTo ?? "");
  const [otherOpts, setOtherOpts] = useState<Option[] | null>(null);
  const [otherPick, setOtherPick] = useState(""); // "" = keep the current batch of the other kind
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  const [courseId, setCourseId] = useState<string | undefined>();
  const [reload, setReload] = useState(0);
  const [done, setDone] = useState<{ title: string; lines: string[] } | null>(null);
  const today = melbourneToday();
  const tlKind = from.kind === "prerequisite" ? "prereq" : "regular";
  const otherKind: Kind = from.kind === "prerequisite" ? "regular" : "prerequisite";
  const otherTl = otherKind === "prerequisite" ? "prereq" : "regular";

  // UNIT-STATUS-IN-MOVE (owner 2026-12-17: "show status of each unit"): each unit's status as the student page shows it (admin_student_progress)
  // rule-policy: technical unit-status-in-move 2026-12-17 owner (UNIT-STATUS-IN-MOVE): display only; no configurable value.
  const [unitStatus, setUnitStatus] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data: en } = await supabase.from("intake_enrolments").select("student_id,course_id").eq("id", student.enrolmentId).maybeSingle();
      const row = en as { student_id: string; course_id: string } | null;
      if (!row) return;
      const { data } = await supabase.rpc("admin_student_progress", { p_student: row.student_id });
      const course = ((data ?? []) as ProgressCourse[]).find((c) => c.courseId === row.course_id);
      if (live && course) setUnitStatus(new Map(course.units.map((u) => [u.code, u.status])));
    })();
    return () => { live = false; };
  }, [student.enrolmentId]);
  // the recorded status, else from the unit's own dates (finished / studying now / coming up / waiting for result)
  const statusOf = (r: { code: string; done: boolean; before: { start: string | null; end: string | null } }) => {
    const known = unitStatus.get(r.code); if (known) return known;
    const today = melbourneToday();
    return r.done ? "competent" : r.before.start && r.before.start > today ? "upcoming" : r.before.end && r.before.end < today ? "awaiting_result" : "in_progress";
  };
  useEffect(() => {
    void supabase.rpc("student_timeline", { p_enrolment: student.enrolmentId }).then(({ data, error: e }) => {
      if (e) { setError(refusal(e)); setUnits([]); return; }
      setUnits(((data as { units?: TimelineUnit[]; items?: TimelineUnit[] } | null)?.units ?? (data as { items?: TimelineUnit[] } | null)?.items ?? []).filter((u) => u.kind === "prereq" || u.kind === "regular"));
    });
  }, [student.enrolmentId]);

  const loadOptions = useCallback(async (batchId: string, kind: Kind): Promise<{ opts: Option[]; course: string | undefined }> => {
    const [{ data, error: e }, { data: me }] = await Promise.all([
      supabase.rpc("batch_change_options", { p_batch: batchId }),
      supabase.from("intake_batches").select("course_id").eq("id", batchId).maybeSingle(),
    ]);
    if (e) { setError(refusal(e)); return { opts: [] as Option[], course: undefined }; }
    const course = (me as { course_id: string | null } | null)?.course_id ?? undefined;
    const actives = ((data ?? []) as { id: string; name: string; type: string; filled: number; allowed: number | null; week: string | null; start: string | null; waiting?: boolean; staffReady?: boolean; active?: boolean }[]);
    const { data: off } = course ? await supabase.from("intake_batches").select("id,name,code").eq("course_id", course).eq("calendar", from.side).eq("cohort_type", kind)
      .eq("is_active", false).is("archived_at", null).neq("id", batchId) : { data: [] };
    // MOVE-LIST-INACTIVE (20261217141726): batch_change_options lists inactive batches itself now; only the ones it leaves out are added here (no duplicates)
    const listed = new Set(actives.map((a) => a.id));
    const offRows = ((off ?? []) as { id: string; name: string | null; code: string | null }[]).filter((o) => !listed.has(o.id));
    const ids = [...actives.map((a) => a.id), ...offRows.map((o) => o.id)];
    const [wk, un] = ids.length ? await Promise.all([
      supabase.from("batch_week_times").select("batch_id,weekday,start_time,end_time,room_id,trainer_id").in("batch_id", ids),
      supabase.from("intake_batch_units").select("batch_id,unit_id,start_date,end_date").in("batch_id", ids),
    ]) : [{ data: [] }, { data: [] }];
    const weeks = (wk.data ?? []) as { batch_id: string; weekday: number; start_time: string; end_time: string; room_id: string | null; trainer_id: string | null }[];
    const unitRows = (un.data ?? []) as { batch_id: string; unit_id: string; start_date: string | null; end_date: string | null }[];
    const seats = offRows.length ? ((await supabase.rpc("batch_seats", { p_batches: offRows.map((o) => o.id) })).data ?? {}) as Record<string, { filled: number; allowed: number | null }> : {};
    const roomName = new Map(rooms.map((r) => [r.id, r.name.split(" · ")[0]])); const staffName = new Map(staff.map((s) => [s.id, s.name]));
    const decorate = (id: string) => {
      const w = weeks.filter((x) => x.batch_id === id);
      const t = w.find((x) => x.trainer_id)?.trainer_id ?? null; const r = w.find((x) => x.room_id)?.room_id ?? null;
      // every run of a unit in the batch (a PreReq batch runs its unit before each master unit start)
      const dates = new Map<string, { start: string; end: string }[]>();
      for (const u of unitRows.filter((x) => x.batch_id === id && x.start_date && x.end_date && x.end_date >= today).sort((a, b) => a.start_date!.localeCompare(b.start_date!)))
        dates.set(u.unit_id, [...(dates.get(u.unit_id) ?? []), { start: u.start_date!, end: u.end_date! }]);
      return { trainer: t ? staffName.get(t) ?? null : null, room: r ? roomName.get(r) ?? null : null, dates, noStaff: w.length > 0 && w.some((x) => !x.room_id || !x.trainer_id),
        weekRows: w.map((x) => ({ weekday: x.weekday, start: x.start_time, end: x.end_time })) };
    };
    return { course, opts: [
      ...actives.map((a) => ({ ...a, ...decorate(a.id), inactive: a.active === false || undefined, nextAt: null })),
      ...offRows.map((o) => { const d = decorate(o.id); return { id: o.id, name: o.name || o.code || "Batch", filled: seats[o.id]?.filled ?? 0, allowed: seats[o.id]?.allowed ?? null,
        week: d.weekRows.length ? weekText(d.weekRows) : null, start: null, inactive: true, nextAt: null, ...d }; }),
    ] as Option[] };
  }, [from.side, rooms, staff, today]);

  useEffect(() => {
    let live = true;
    void loadOptions(from.id, from.kind).then((r) => { if (live) { setCourseId(r.course); setOpts(r.opts); } });
    return () => { live = false; };
  }, [from.id, from.kind, loadOptions, reload]);

  // the student's current batch of the other kind (the batch of their next unfinished unit of that kind)
  const otherFrom = useMemo(() => {
    const list = (units ?? []).filter((u) => u.kind === otherTl && u.batchId);
    const u = list.find((x) => !x.done && (x.end ?? "") >= today) ?? null;
    return u ? { id: u.batchId!, name: u.batch ?? KIND_LABEL[otherKind] } : null;
  }, [units, otherTl, otherKind, today]);
  useEffect(() => {
    if (!otherFrom) { setOtherOpts([]); return; }
    let live = true;
    void loadOptions(otherFrom.id, otherKind).then((r) => { if (live) setOtherOpts(r.opts); });
    return () => { live = false; };
  }, [otherFrom, otherKind, loadOptions, reload]);

  // the student's next unit of this kind still to do, and where it would start in each batch
  const nextUnit = useMemo(() => (units ?? []).find((u) => u.kind === tlKind && !u.done && (u.end ?? "") >= today) ?? null, [units, tlKind, today]);
  // the run a unit would have in a batch: the same dates when it runs then; for a PreReq unit the last run ending before the student's next
  // Regular unit; else the first run ahead
  const regFrom = useMemo(() => (units ?? []).find((u) => u.kind === "regular" && !u.done && (u.end ?? "") >= today)?.start ?? null, [units, today]);
  const runOf = useCallback((o: { dates: Map<string, { start: string; end: string }[]> }, u: TimelineUnit | null) => {
    const list = u?.unitId ? o.dates.get(u.unitId) ?? [] : [];
    if (!list.length || !u) return null;
    const same = list.find((x) => x.start === u.start);
    if (same) return same;
    if (u.kind === "prereq" && regFrom) { const before = list.filter((x) => x.end < regFrom); if (before.length) return before[before.length - 1]; }
    return list[0];
  }, [regFrom]);
  const rank = useCallback((list: Option[] | null, u: TimelineUnit | null) => (list ?? []).map((o) => ({ ...o, nextAt: runOf(o, u)?.start ?? null }))
    .sort((a, b) => Number(isFull(a)) - Number(isFull(b)) || Number(!!a.inactive) - Number(!!b.inactive) || (a.nextAt ?? "9999").localeCompare(b.nextAt ?? "9999") || a.name.localeCompare(b.name, undefined, { numeric: true })), [runOf]);
  const ranked = useMemo(() => rank(opts, nextUnit), [rank, opts, nextUnit]);
  const picked = ranked.find((o) => o.id === pick) ?? null;
  const otherNext = useMemo(() => (units ?? []).find((u) => u.kind === otherTl && !u.done && (u.end ?? "") >= today) ?? null, [units, otherTl, today]);
  const otherRanked = useMemo(() => rank(otherOpts, otherNext), [rank, otherOpts, otherNext]);
  const otherPicked = otherRanked.find((o) => o.id === otherPick) ?? null;
  const blockedWhy = (o: Option) => isFull(o) ? `Full: ${o.filled} of ${o.allowed} seats taken.` : "";
  // NO-STUDENT-NO-RESOURCES (owner 2026-12-17: "allow it to active by assigning resources same with regular batch too"): a batch without its
  // class times, trainer and room is set up here first: an inactive one is switched on, then its week is set (the New batch grid), then the move
  const unset = (o: Option | null) => !!o && (o.noStaff || !o.week);
  // MOVE-SETUP-IN-MOVE (owner 2026-12-17: "still resources i see booked for places which are not active so plz dont allocate any resources"):
  // a batch without class times (switched off or empty) gets them here, on the New batch grid; they are sent with the move itself
  // (batch_change_student p_week), so nothing is booked before the student is in, and a cancelled or failed move books nothing
  const needsWeek = (o: Option | null) => !!o && (unset(o) || (!!o.waiting && !o.staffReady));
  const [drafts, setDrafts] = useState<Record<string, WeekRow[]>>({});
  const draftOk = (o: Option | null) => !!o && (drafts[o.id] ?? []).length > 0 && (drafts[o.id] ?? []).every((r) => r.roomId && r.trainerId);
  const timesFor = (o: Option | null) => needsWeek(o) && !draftOk(o);
  const weekOf = (o: Option) => needsWeek(o) && draftOk(o) ? (drafts[o.id] ?? []).map((r) => ({ weekday: r.weekday, startTime: r.start, endTime: r.end, type: r.type, roomId: r.roomId, trainerId: r.trainerId })) : null;
  // WEEK-HOLDS (owner 2026-12-17: "i already book time for prereq still showing available"): the times picked for the other batch in this
  // move (saved with it) hold their trainer and room here too, as a saved active batch's week does
  // rule-policy: technical week-holds 2026-12-17 owner (WEEK-HOLDS): the other batch's picked times are taken here; the database checks the save; no configurable value.
  const heldFor = (o: Option) => { const other = [picked, otherPicked].find((x) => x && x.id !== o.id && needsWeek(x));
    return other ? { week: drafts[other.id] ?? [], by: other.name } : { week: [] as WeekRow[], by: "" }; };
  const setupBox = (o: (Option & { nextAt?: string | null }) | null, testId: string) => !o || !needsWeek(o) ? null
    : <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/50 p-3" data-testid={testId}>
        <p className="text-sm font-semibold text-amber-950">Set {o.name}&rsquo;s class times</p>
        <p className="text-xs text-amber-900">{o.inactive ? "It is switched off and holds nothing. " : "It has no class times yet. "}Pick the days and times; each gets a free trainer and room.
          Nothing is booked until you press <b>Move student</b>: the batch is then switched on, gets these times and takes the student in one step.</p>
        {courseId ? <NewBatchSlotGrid key={o.id} courseId={courseId} side={`${from.side}${(o.id === picked?.id ? from.kind : otherKind) === "prerequisite" ? "_prereq" : ""}` as "coe" | "voe" | "coe_prereq" | "voe_prereq"}
          week={drafts[o.id] ?? []} onChange={(w) => setDrafts((d) => ({ ...d, [o.id]: w }))} onStaff={() => undefined} disabled={busy}
          held={heldFor(o).week} heldBy={heldFor(o).by}
          from={o.nextAt ?? o.start ?? ""} testId={`${testId}-grid`} masterDays /> : null}
        {draftOk(o) ? <p className="text-xs font-semibold text-emerald-800" data-testid={`${testId}-ready`}><i className="ri-check-line mr-1" aria-hidden="true" />Times picked; they are saved with the move.</p> : null}
      </div>;
  // the steps: Where to, then the other kind's batch (when the student has one), Check, Confirm
  const ids = otherFrom ? ["where", "other", "check", "confirm"] as const : ["where", "check", "confirm"] as const;
  const stepNames = ids.map((x) => x === "where" ? "Where to" : x === "other" ? `${KIND_LABEL[otherKind]} batch` : x === "check" ? "Check" : "Confirm");
  const cur = ids[Math.min(step, ids.length - 1)];
  const notReady = (o: Option | null) => !!o && (!!blockedWhy(o) || timesFor(o));
  const nextOff = cur === "where" ? !picked || notReady(picked) || !units
    : cur === "other" ? notReady(otherPicked) || !otherOpts : !picked;

  // before / after, PreReq first
  const rows = useMemo<Row[]>(() => {
    if (!units || !picked) return [];
    const moving = (u: TimelineUnit) => !u.done && (u.end ?? "") >= today && ((u.kind === tlKind && u.batchId === from.id)
      || (!!otherPicked && !!otherFrom && u.kind === otherTl && u.batchId === otherFrom.id));
    const newDates = (u: TimelineUnit) => runOf(u.kind === tlKind ? picked : otherPicked ?? picked, u);
    const pre = units.filter((u) => u.kind === "prereq");
    const preEndAfter = pre.reduce<string>((m, u) => { const d = moving(u) ? newDates(u)?.end ?? u.end : u.end; return d && d > m ? d : m; }, "");
    return units.map((u) => {
      const k = u.kind as "prereq" | "regular";
      const mv = moving(u);
      let after = mv ? newDates(u) ?? { start: u.start, end: u.end } : { start: u.start, end: u.end };
      const redated = k === "regular" && !u.done && !!preEndAfter && !!after.start && after.start <= preEndAfter;
      if (redated) after = { start: null, end: null };
      return { code: u.code ?? "", name: u.name ?? "", kind: k, before: { start: u.start, end: u.end }, after: u.done ? null : after, done: !!u.done, moved: mv, redated };
    }).sort((a, b) => Number(a.kind === "regular") - Number(b.kind === "regular") || (a.before.start ?? "").localeCompare(b.before.start ?? ""));
  }, [units, picked, otherPicked, otherFrom, otherTl, tlKind, from.id, today, runOf]);
  const movedCount = rows.filter((r) => r.moved).length;
  const redatedCount = rows.filter((r) => r.redated).length;

  const save = async () => {
    if (!picked || !reason.trim()) return;
    setBusy(true); setError(null);
    // PreReq first, then Regular, so the Regular dates follow the student's new PreReq
    const moves = [{ kind: from.kind, from: from.id, to: picked }, ...(otherPicked && otherFrom ? [{ kind: otherKind, from: otherFrom.id, to: otherPicked }] : [])]
      .sort((x, y) => Number(x.kind === "regular") - Number(y.kind === "regular"));
    const lines: string[] = []; let moved = 0;
    for (const m of moves) {
      const fail = (e: unknown) => {
        const r = refusal(e);
        setBusy(false);
        setError(moved ? { ...r, message: `${lines.join(" · ")} done. The ${KIND_LABEL[m.kind]} move did not go through: ${r.message}` } : r);
        if (moved) onMoved(`${student.name}: ${lines.join(" · ")}`, [`Reason: ${reason.trim()}`]);
      };
      // MOVE-FAST: an inactive batch is switched on by the move itself, in the same transaction (a failed move leaves it off)
      const week = weekOf(m.to);
      const { data, error: e } = await supabase.rpc("batch_change_student", { p_enrolment: student.enrolmentId, p_from: m.from, p_to: m.to.id, p_reason: reason.trim(), ...(week ? { p_week: week } : {}) });
      if (e) { fail(e); return; }
      const r = data as { to: string; units: number };
      moved += 1;
      lines.push(`${KIND_LABEL[m.kind]}: ${r.to ?? m.to.name}, ${r.units} unit${r.units === 1 ? "" : "s"} moved`);
    }
    // what really changed: Regular units now later than the batch's own dates were re-dated after the student's PreReq
    const { data: tl } = await supabase.rpc("student_timeline", { p_enrolment: student.enrolmentId });
    const now = (tl as { units?: TimelineUnit[]; items?: TimelineUnit[] } | null)?.units ?? (tl as { items?: TimelineUnit[] } | null)?.items ?? [];
    const regTo = from.kind === "regular" ? picked : otherPicked;
    const before = new Map((units ?? []).map((u) => [`${u.kind}|${u.unitId}`, u.start]));
    const re = now.filter((u) => u.kind === "regular" && !u.done && u.unitId && before.has(`regular|${u.unitId}`) && before.get(`regular|${u.unitId}`) !== u.start
      && (!regTo || (runOf(regTo, u)?.start ?? u.start) !== u.start)).length;
    setBusy(false);
    const title = moves.length > 1 ? `${student.name} moved to ${moves.map((m) => m.to.name).join(" and ")}` : `${student.name} moved to ${picked.name}`;
    const out = [...lines.map((l, i) => i === lines.length - 1 && re ? `${l} · ${re} re-dated after PreReq` : l), `Reason: ${reason.trim()}`];
    setDone({ title, lines: out });
    onMoved(title, out);
  };

  const optionCard = (o: Option & { nextAt: string | null }, i: number, group: string, next: TimelineUnit | null, on: boolean, onPick: () => void) => { const why = blockedWhy(o);
    return <label key={o.id} className={`block rounded-2xl border p-3 transition ${on ? "border-primary-400 bg-primary-50/60 ring-4 ring-primary-100" : "border-background-200 bg-white"} ${why ? "cursor-not-allowed opacity-55" : "cursor-pointer hover:border-primary-300"}`} data-testid={`${group}-option-${o.id}`}>
              <span className="flex items-start gap-3">
                <input type="radio" name={group} className="mt-1 accent-primary-600" disabled={!!why || busy} checked={on} onChange={onPick} />
                <span className="min-w-0 flex-1 space-y-2">
                  <span className="flex flex-wrap items-center gap-2"><b className="text-foreground-900">{o.name}</b>
                    {i === 0 && !why ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">Best match</span> : null}
                    {o.inactive ? <span className="rounded-full bg-background-100 px-2 py-0.5 text-[11px] font-semibold text-foreground-600">Inactive · becomes active</span> : null}
</span>
                  <span className="block text-sm text-foreground-700">{o.week ?? "Class times set when the first student joins"}</span>
                  {next ? <span className="block text-xs text-foreground-600"><i className="ri-calendar-event-line mr-1" aria-hidden="true" />{next.code} starts here {o.nextAt ? dayShort(o.nextAt) : "on its next run"}</span> : null}
                  <SeatsBar filled={o.filled} allowed={o.allowed} />
                  <People trainer={o.trainer} room={o.room} />
                  {why ? <span className="block text-xs font-semibold text-rose-700">{why}</span> : null}
                </span>
              </span>
            </label>; };

  return <Drawer title={`Move ${student.name}`} width="narrow" onClose={() => { if (!busy) onClose(); }} testId="move-student">
    <div className="space-y-5">
      <p className="text-sm text-foreground-600">Now in <b className="text-foreground-900">{from.name}</b> · {KIND_LABEL[from.kind]}</p>
      {done ? <ResultCard title={done.title} lines={done.lines}><button type="button" className={btnSoft} onClick={onClose}>Done</button></ResultCard> : <>
      <Steps steps={stepNames} at={step} onPick={(n) => { if (n <= step || (picked && !blockedWhy(picked))) setStep(n); }} />
      <RefusalBanner error={error} onClose={() => setError(null)} />

      {cur === "where" ? <section className="step-in-forward space-y-2" data-testid="move-step-where">
        {!opts || !units ? <><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></>
          : !ranked.length ? <p className="rounded-xl border border-dashed border-background-300 p-4 text-sm text-foreground-600">There is no other {KIND_LABEL[from.kind]} batch for this course and calendar yet. Make one with <b>New batch</b> on the Batches screen.</p>
          : ranked.map((o, i) => optionCard(o, i, "move", nextUnit, pick === o.id, () => setPick(o.id)))}
        {setupBox(picked, "move-times")}
      </section> : null}

      {cur === "other" && otherFrom ? <section className="step-in-forward space-y-2" data-testid="move-other">
          <p className="text-sm font-semibold text-foreground-900">{KIND_LABEL[otherKind]} batch <span className="font-normal text-foreground-600">· {student.name} is in {otherFrom.name}. Keep it, or change it too.</span></p>
          <label className={`block cursor-pointer rounded-2xl border p-3 transition ${!otherPick ? "border-primary-400 bg-primary-50/60 ring-4 ring-primary-100" : "border-background-200 bg-white hover:border-primary-300"}`} data-testid="move-other-keep">
            <span className="flex items-start gap-3">
              <input type="radio" name="move-other" className="mt-1 accent-primary-600" disabled={busy} checked={!otherPick} onChange={() => setOtherPick("")} />
              <span className="min-w-0 flex-1"><b className="text-foreground-900">Keep {otherFrom.name}</b>
                <span className="block text-xs text-foreground-600">Current {KIND_LABEL[otherKind]} batch{otherNext ? ` · ${otherNext.code} ${dayShort(otherNext.start)} – ${dayShort(otherNext.end)}` : ""}</span></span>
            </span>
          </label>
          {!otherOpts ? <Skeleton className="h-20 w-full" /> : otherRanked.map((o) => optionCard(o, 1, "move-other", otherNext, otherPick === o.id, () => setOtherPick(o.id)))}
        {setupBox(otherPicked, "move-other-times")}
      </section> : null}
      {cur === "check" && picked ? <section className="step-in-forward space-y-3" data-testid="move-step-check">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat n={movedCount} label="units move" /><Stat n={redatedCount} label="re-dated after PreReq" tone={redatedCount ? "amber" : undefined} /><Stat n={rows.filter((r) => r.done).length} label="done, stay put" tone="green" />
        </div>
        {(["prereq", "regular"] as const).map((k) => { const list = rows.filter((r) => r.kind === k); if (!list.length) return null;
          return <div key={k} className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{k === "prereq" ? "PreReq" : "Regular"}</p>
            <ul className="space-y-1">{list.map((r) => <li key={`${k}-${r.code}`} className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl px-3 py-2 text-sm ${r.redated ? "bg-amber-50 ring-1 ring-amber-200" : r.moved ? "bg-primary-50/60" : r.done ? "bg-background-50 text-foreground-500" : "bg-white ring-1 ring-background-100"}`}>
              <b className="w-24 shrink-0">{r.code}</b>
              {(() => { const st = statusOf(r); const look = UNIT_STATUS[st] ?? { label: st, tone: "bg-background-200 text-foreground-800" };
                return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${look.tone}`} data-testid="move-unit-status">{look.label}</span>; })()}
              {r.done ? <span className="font-semibold text-emerald-700">Done ✓</span>
                : <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 tabular-nums">
                  {r.moved && !r.redated && r.after?.start === r.before.start && r.after?.end === r.before.end
                    ? <><span>{dayShort(r.before.start)} – {dayShort(r.before.end)}</span><span className="text-xs font-semibold text-primary-800">same dates, new batch</span></>
                    : <span className={r.moved || r.redated ? "text-foreground-400 line-through" : ""}>{dayShort(r.before.start)} – {dayShort(r.before.end)}</span>}
                  {(r.moved && !(r.after?.start === r.before.start && r.after?.end === r.before.end)) || r.redated ? <><i className="ri-arrow-right-line text-foreground-400" aria-hidden="true" />
                    {r.redated ? <span className="font-semibold text-amber-900">after the PreReq ends</span> : <span className="font-semibold text-primary-800">{dayShort(r.after?.start)} – {dayShort(r.after?.end)}</span>}</> : null}
                </span>}
            </li>)}</ul></div>; })}
        <p className="text-xs text-foreground-500">This is a preview. The exact dates are laid on the master calendar when you move the student.</p>
      </section> : null}

      {cur === "confirm" && picked ? <section className="step-in-forward space-y-3" data-testid="move-step-confirm">
        <div className="rounded-2xl border border-background-200 bg-background-50 p-3 text-sm">
          <p><b>{student.name}</b>: {from.name} <i className="ri-arrow-right-line text-foreground-400" aria-hidden="true" /> <b>{picked.name}</b></p>
          {otherFrom ? <p><span className="text-foreground-600">{KIND_LABEL[otherKind]}:</span> {otherPicked ? <>{otherFrom.name} <i className="ri-arrow-right-line text-foreground-400" aria-hidden="true" /> <b>{otherPicked.name}</b></> : <>stays in <b>{otherFrom.name}</b></>}</p> : null}
          <p className="text-foreground-600">{movedCount} unit{movedCount === 1 ? "" : "s"} move{redatedCount ? ` · ${redatedCount} re-dated after PreReq` : ""} · finished units stay.</p>
        </div>
        <label className="block text-sm font-medium" htmlFor="move-reason">Reason <span className="text-rose-600">*</span></label>
        <textarea id="move-reason" rows={3} maxLength={500} className={field} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="For example: the student asked for evening classes" data-testid="move-reason" />
        {busy ? <p role="status" className="flex items-center gap-2 rounded-xl bg-primary-50 px-3 py-2 text-sm text-primary-900"><span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-300 border-t-primary-700" aria-hidden="true" />Moving the student and laying their classes…</p> : null}
      </section> : null}

      <div className="flex items-center justify-between gap-2 border-t border-background-200 pt-4">
        <button type="button" className={btnSoft} disabled={busy} onClick={() => (step ? setStep(step - 1) : onClose())}>{step ? "Back" : "Cancel"}</button>
        {cur !== "confirm" ? <button type="button" className={btnPrimary} disabled={nextOff} onClick={() => setStep(step + 1)} data-testid="move-next">Next</button>
          : <button type="button" className={btnPrimary} disabled={busy || !reason.trim()} onClick={() => void save()} data-testid="move-save">{busy ? "Moving…" : "Move student"}</button>}
      </div>
      </>}
    </div>
  </Drawer>;
}
function Stat({ n, label, tone }: { n: number; label: string; tone?: "amber" | "green" }) {
  return <div className={`rounded-xl px-2 py-2 ${tone === "amber" ? "bg-amber-50 text-amber-900" : tone === "green" ? "bg-emerald-50 text-emerald-900" : "bg-primary-50 text-primary-900"}`}>
    <p className="text-xl font-semibold tabular-nums">{n}</p><p className="text-[11px] leading-tight">{label}</p></div>;
}

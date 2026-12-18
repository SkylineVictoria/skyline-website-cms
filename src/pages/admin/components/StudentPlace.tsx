// STUDENT-PLACE screens (owner 2026-12-16: "everything follows the master"; simplification: one placement step for every screen).
// One form for Add to batch and Change start / batch: the start dates come from student_start_options (the PreReq run before a master
// unit start, or the unit start when no PreReq is left), the save is student_place, the result is student_timeline.
// rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): layout and wording only; the database checks every rule; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { pausedRefusal } from "@/pages/admin/lib/enrolmentPause";
import EnrolAnyway from "@/pages/admin/components/EnrolAnyway";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";
import { useSideHours, weekJsonWithStaff, weekShort } from "@/pages/admin/lib/batchWeek";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import { StudentTimelineList } from "@/components/qualification/StudentTimeline";
import { useDataVersion } from "@/lib/liveData";
import { institutionToday } from "@/lib/timeZone";
import PriorUnitsStep from "@/pages/admin/components/priorUnits/PriorUnitsStep";
import { priorSummary } from "@/pages/admin/components/priorUnits/priorUnits";
import SearchableSelect from "@/components/ui/SearchableSelect";

export interface StartOption { side: "coe" | "voe"; date: string; prereq: boolean; prereqEnd?: string | null; prereqUnits?: string | null; classesFrom: string; unit?: string | null; label: string }
interface RegBatch { id: string; name: string; code: string; active: boolean; room?: string | null; filled: number; allowed: number | null; week: { weekday: number; startTime: string; endTime: string }[] }
export interface PlaceResult { enrolmentId: string; start: string; classesFrom: string; moved: boolean; released: number; batchesMade: string[]; unchanged?: boolean }

const fmt = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const WD = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekLine = (w: RegBatch["week"]) => [...new Set(w.map((x) => x.weekday))].sort((a, b) => a - b)
  .map((d) => `${WD[d] ?? d} ${[...new Set(w.filter((x) => x.weekday === d).map((x) => `${x.startTime.slice(0, 5)}–${x.endTime.slice(0, 5)}`))].join(", ")}`).join(" · ");
const isFull = (b: RegBatch) => b.allowed !== null && b.filled >= b.allowed;
// OFF-BATCH-PICKS-STAFF (owner 2026-12-18: "Prereq batch doesn't have no resources so how can u assign"): a batch that was switched off
// keeps no weekly time, trainer or room; placing a student into it asks for them (as for a new batch) and it comes back on with them.
// rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value.
const isOff = (b: RegBatch | null | undefined) => !!b && !b.active && (b.week.length === 0 || !b.room);

export default function StudentPlace({ studentId, courseId, side, groupId, enrolmentId, moving, initialBatch, initialNew, initialStart, fixedStart, studyReason, onSaved, onBusy }: {
  studentId: string; courseId: string; side: "coe" | "voe"; groupId: string | null; enrolmentId?: string | null;
  /** the student is already placed: a reason is asked and the old places still to do are released */
  moving?: boolean; initialBatch?: string | null; initialNew?: boolean; initialStart?: string | null; studyReason?: string | null;
  /** ENROLMENT-START-LOCKED: the Regular start the student chose on their enrolment (application); shown read-only when it is ahead */
  fixedStart?: string | null;
  onSaved: (r: PlaceResult, message: string) => void; onBusy?: (busy: boolean) => void }) {
  const version = useDataVersion();
  const [batches, setBatches] = useState<RegBatch[] | null>(null);
  const [hasPrereqBatch, setHasPrereqBatch] = useState(true);
  const [preName, setPreName] = useState("");
  const [preBatches, setPreBatches] = useState<RegBatch[]>([]);
  const [preIdOf, setPreIdOf] = useState<Record<string, string>>({});
  // OWN-PREREQ (owner 2026-12-16: "If student is changing batch allow to change to prereqs which r running on same schedule don't show all
  // because he has to pickup regular batch also"): the PreReq page names only the PreReq batch the picked Regular batch follows (R1 -> P1,
  // R2 -> P2); a new Regular batch follows the side's first. A student with the PreReq done gets no PreReq start and no PreReq page.
  // rule-policy: technical own-prereq 2026-12-16 owner (OWN-PREREQ): display only; student_place joins the Regular batch's own PreReq batch; no configurable value.
  const [preOf, setPreOf] = useState<Record<string, string>>({});
  // REGULAR-PREREQ-PAGES (owner 2026-12-16: "regular and prereq batch should be on separate page"): page 1 is the Regular batch (batch, start,
  // its weekly time), page 2 the PreReq batch (shown only when the student has a PreReq to do), then Save.
  // rule-policy: technical regular-prereq-pages 2026-12-16 owner (REGULAR-PREREQ-PAGES): layout only; the same checks and the same save; no configurable value.
  // PREREQ-HOLDS-REGULAR-PICKS (owner 2026-12-16: "8.1 has already taken why its still showing"): the rooms and trainers picked for the new
  // Regular batch on page 1 show as taken in the new PreReq batch's grid on page 2 (and the other way round), as the PreReq batch runs all year.
  const [pg, setPg] = useState<1 | 2>(1);
  const [pick, setPick] = useState<string>(initialNew ? "new" : initialBatch ?? "");
  const [starts, setStarts] = useState<StartOption[] | null>(null);
  // ENROLMENT-START-LOCKED (owner 2026-12-16: "we already have start date from enrollment so we cant change it by asking admin"): a first
  // placement with a start on the enrolment that is still ahead uses that start, read-only; a passed start offers the next starts as before.
  // rule-policy: technical enrolment-start-locked 2026-12-16 owner (ENROLMENT-START-LOCKED): the enrolment's start is not changed in Add to batch; no configurable value.
  const lockAt = !moving && fixedStart && fixedStart > institutionToday() ? fixedStart : null;
  const [start, setStart] = useState<string>(initialStart ?? "");
  const [regWeek, setRegWeek] = useState<WeekRow[]>([]);
  const [preWeek, setPreWeek] = useState<WeekRow[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusyRaw] = useState(false);
  const [error, setError] = useState("");
  const [paused, setPaused] = useState("");
  const [saved, setSaved] = useState<PlaceResult | null>(null);
  const setBusy = useCallback((b: boolean) => { setBusyRaw(b); onBusy?.(b); }, [onBusy]);
  // PRIOR-UNITS (owner 2026-12-18): first step of a placement: units the student already finished are recorded (Credit transfer / RPL, with
  // proof) and never placed; the start dates below then leave out a PreReq that is already done.
  // rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): the step order only; the database checks every rule; no configurable value.
  const [askPrior, setAskPrior] = useState(!moving);
  const [priorLine, setPriorLine] = useState("");

  // the side's Regular batches (to join one) and whether the side has its PreReq batch yet
  useEffect(() => {
    let live = true;
    if (!groupId) { setBatches([]); return; }
    void supabase.rpc("intake_enrol_batches", { p_group: groupId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(friendlyDbError(e)); setBatches([]); return; }
      const d = data as { regular: RegBatch[]; prerequisite: RegBatch[] };
      const regs = (d.regular ?? []).filter((b) => b.week.length > 0 || !b.active);
      setBatches(regs);
      setHasPrereqBatch((d.prerequisite ?? []).length > 0);
      setPreBatches(d.prerequisite ?? []);
      setPreName(((d.prerequisite ?? [])[0]?.name || (d.prerequisite ?? [])[0]?.code) ?? "");
      const preNames = new Map((d.prerequisite ?? []).map((x) => [x.id, x.name || x.code]));
      if (regs.length) void supabase.from("intake_batches").select("id,prereq_batch_id").in("id", regs.map((x) => x.id)).then(({ data: links }) => {
        if (!live) return;
        const m: Record<string, string> = {}; const ids: Record<string, string> = {};
        for (const x of (links ?? []) as { id: string; prereq_batch_id: string | null }[]) { const n = x.prereq_batch_id ? preNames.get(x.prereq_batch_id) : undefined; if (n && x.prereq_batch_id) { m[x.id] = n; ids[x.id] = x.prereq_batch_id; } }
        setPreOf(m); setPreIdOf(ids);
      });
      setPick((cur) => (cur === "new" ? cur : regs.find((b) => b.id === cur)?.id ?? regs.find((b) => !isFull(b))?.id ?? (regs.length ? regs[0].id : "new")));
    });
    return () => { live = false; };
  }, [groupId, version]);

  // the start dates for this student, this side and the batch picked
  useEffect(() => {
    let live = true;
    setStarts(null);
    void supabase.rpc("student_start_options", { p_course: courseId, p_side: side, p_enrolment: enrolmentId ?? null, p_regular_batch: pick && pick !== "new" ? pick : null, p_student: studentId })
      .then(({ data, error: e }) => {
        if (!live) return;
        if (e) { setError(friendlyDbError(e)); setStarts([]); return; }
        const list = (data ?? []) as StartOption[];
        setStarts(list);
        // ENROLMENT-START-LOCKED: the enrolment's start is kept when it is offered
        const own = lockAt ? list.find((x) => x.classesFrom === lockAt) ?? list.find((x) => x.date === lockAt) : undefined;
        setStart((cur) => (own ? own.date : lockAt ? "" : list.some((x) => x.date === cur) ? cur : list[0]?.date ?? ""));
      });
    return () => { live = false; };
  }, [courseId, side, enrolmentId, pick, version, lockAt, studentId]);

  const chosen = starts?.find((x) => x.date === start) ?? null;
  const makesRegular = pick === "new";
  const picked = batches?.find((b) => b.id === pick) ?? null;
  const ownPreBatch = (pick && pick !== "new" && preIdOf[pick] ? preBatches.find((x) => x.id === preIdOf[pick]) : undefined) ?? preBatches[0] ?? null;
  const preOff = hasPrereqBatch && isOff(ownPreBatch);
  const regOff = !makesRegular && isOff(picked);
  const asksRegWeek = makesRegular || regOff;
  const makesPrereq = !!chosen?.prereq && (!hasPrereqBatch || preOff);
  const regHours = useSideHours(courseId, asksRegWeek ? side : null);
  const preHours = useSideHours(courseId, makesPrereq ? (`${side}_prereq` as const) : null);
  const regShort = asksRegWeek ? weekShort(regWeek, regHours) : "";
  const preShort = makesPrereq ? weekShort(preWeek, preHours) : "";
  // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): what Save still needs; the database checks it again; no configurable value.
  const why1 = useMemo(() => {
    if (!batches || !starts) return "Loading…";
    if (!starts.length) return "No start ahead: add the next cycle on the course's master calendar.";
    if (lockAt && !chosen) return `The enrolment's start (${fmt(lockAt)}) is not on this course's master calendar: fix the master calendar or the application.`;
    if (!chosen) return "Choose the start date.";
    if (picked && isFull(picked) && !moving) return `${picked.name || picked.code} is full: choose another batch or Create a new batch.`;
    if (asksRegWeek && (!regWeek.length || regShort)) return regShort || (regOff ? `${picked?.name || picked?.code} is not active: pick its class time, trainer and room.` : "Pick the new batch's class time, trainer and room.");
    return "";
  }, [lockAt, batches, starts, chosen, picked, moving, asksRegWeek, regOff, regWeek, regShort]);
  const hasPrereqPage = !!chosen?.prereq;
  const ownPre = (pick && pick !== "new" ? preOf[pick] : "") || preName;
  const why = useMemo(() => {
    if (why1) return why1;
    if (makesPrereq && (!preWeek.length || preShort)) return preShort || (preOff ? `${ownPre || "The PreReq batch"} is not active: pick its class time, trainer and room.` : "Pick the PreReq batch's class time, trainer and room.");
    if (moving && !reason.trim()) return "Give a reason for the change.";
    return "";
  }, [why1, makesPrereq, preOff, ownPre, preWeek, preShort, moving, reason]);
  const onPage1 = hasPrereqPage && pg === 1;

  const save = async (overrideReason?: string) => {
    if (why || !chosen) return;
    setBusy(true); setError(""); setPaused("");
    const first = regWeek.find((w) => w.trainerId && w.roomId);
    const pfirst = preWeek.find((w) => w.trainerId && w.roomId);
    const { data, error: e } = await supabase.rpc("student_place", {
      p_enrolment: enrolmentId ?? null, p_start: chosen.date, p_regular_batch: makesRegular ? null : pick || null, p_room: null, p_trainer: null,
      p_reason: reason.trim() || null,
      p_options: { studentId, groupId, newBatch: makesRegular, overrideReason: overrideReason ?? null, studyReason: studyReason ?? null,
        regularWeek: asksRegWeek ? weekJsonWithStaff(regWeek) : null, prereqWeek: makesPrereq ? weekJsonWithStaff(preWeek) : null,
        regularRoom: asksRegWeek ? first?.roomId ?? null : null, regularTrainer: asksRegWeek ? first?.trainerId ?? null : null,
        prereqRoom: makesPrereq ? pfirst?.roomId ?? null : null, prereqTrainer: makesPrereq ? pfirst?.trainerId ?? null : null },
    });
    setBusy(false);
    if (e) {
      const p = pausedRefusal(e);
      if (p) { setPaused(p); return; }
      setError(friendlyDbError(e)); return;
    }
    const r = data as PlaceResult;
    setSaved(r);
    const made = r.batchesMade?.length ? ` New ${r.batchesMade.join(" and ")} batch made.` : "";
    onSaved(r, r.unchanged ? "Nothing changed: same batch and same start." : `${moving ? "Placement changed" : "Placed"}: ${chosen.prereq ? `PreReq from ${fmt(chosen.date)}, ` : ""}classes from ${fmt(r.classesFrom)}.${made}`);
  };

  if (askPrior) return <div className="space-y-3" data-testid="student-place-prior">
    <PriorUnitsStep studentId={studentId} courseId={courseId} onBusy={onBusy}
      onDone={(c, n) => { setPriorLine(c && (c.done || n) ? priorSummary(c) : ""); setAskPrior(false); }} />
  </div>;
  if (saved) return <section className="space-y-3" data-testid="student-place-done">
    <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
      {saved.unchanged ? "Nothing changed: same batch and same start." : `${moving ? "Placement changed" : "Placed"}. The student's timeline:`}</p>
    <StudentTimelineList staff enrolmentId={saved.enrolmentId} />
  </section>;

  const tab = (n: 1 | 2, label: string) => <button type="button" onClick={() => { if (n === 1 || !why1) setPg(n); }} disabled={busy || (n === 2 && !!why1)} aria-current={pg === n ? "step" : undefined}
    className={`flex flex-1 items-center gap-2 rounded-lg border px-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${pg === n ? (n === 1 ? "border-primary-400 bg-primary-50" : "border-violet-400 bg-violet-50") : "border-background-200 bg-white"}`} data-testid={`place-page-${n}`}>
    <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold text-white ${n === 1 ? "bg-primary-600" : "bg-violet-600"}`}>{n}</span>
    <span className="min-w-0"><b className="block text-sm">{label}</b><span className="block truncate text-xs text-foreground-500">{n === 1 ? (picked ? picked.name || picked.code : makesRegular ? "New Regular batch" : "Pick a batch") : makesPrereq && !preOff ? "New PreReq batch" : `${ownPre || "PreReq batch"}${preOff ? " · not active" : ""}`}</span></span></button>;

  return <div className="space-y-4 text-sm" data-testid="student-place">
    {priorLine ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" data-testid="place-prior-summary">{priorLine}</p> : null}
    {hasPrereqPage ? <div className="flex gap-2" role="navigation" aria-label="Pages">{tab(1, "Regular batch")}{tab(2, "PreReq batch")}</div> : null}
    {!hasPrereqPage || pg === 1 ? <>
    <section className="rounded-xl border border-background-200 bg-white p-3" data-testid="place-batch">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-foreground-500">1 · Regular batch</p>
      {!batches ? <LoadingState variant="spinner" label="Loading batches" /> : <div className="grid gap-1.5">
        {batches.map((b) => { const off = isFull(b) && !moving && b.id !== initialBatch;
          return <label key={b.id} className={`flex items-start gap-2 rounded-md border px-2.5 py-2 ${pick === b.id ? "border-primary-400 bg-primary-50" : "border-background-200"} ${off ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
            <input type="radio" name="place-batch" checked={pick === b.id} disabled={busy || off} onChange={() => setPick(b.id)} className="mt-0.5" data-testid={`place-batch-${b.id}`} />
            {/* // rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value. */}
            <span><b>{b.name || b.code}</b> <span className="text-xs text-foreground-600">{b.filled}/{b.allowed ?? "∞"} seats{off ? " · Full" : ""}{b.active ? "" : isOff(b) ? " · not active: you pick its class time, trainer and room" : " · becomes Active with this student"}</span>
              <span className="block text-xs text-foreground-600">{b.week.length ? weekLine(b.week) : "No class time yet"}</span></span></label>; })}
        <label className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 ${makesRegular ? "border-primary-400 bg-primary-50" : "border-background-200"}`}>
          <input type="radio" name="place-batch" checked={makesRegular} disabled={busy} onChange={() => setPick("new")} className="mt-0.5" data-testid="place-batch-new" />
          <span><b>Create a new Regular batch</b><span className="block text-xs text-foreground-600">Made with this student; it follows the master calendar. You pick its class time, trainer and room.</span></span></label>
      </div>}
    </section>

    <section className="rounded-xl border border-background-200 bg-white p-3" data-testid="place-start">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-foreground-500">2 · Start</p>
      {!starts ? <LoadingState variant="spinner" label="Loading start dates" /> : !starts.length
        ? <p className="text-xs text-amber-800">No start ahead: add the next cycle on the course&rsquo;s master calendar.</p>
        : lockAt ? (chosen ? <div className="flex items-center gap-2 rounded-lg border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-800" data-testid="place-start-locked">
            <i className="ri-lock-line text-foreground-500" aria-hidden="true" /><span className="min-w-0 flex-1">{chosen.label}</span>
            <span className="shrink-0 text-xs text-foreground-500">From the enrolment</span></div>
          : <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-testid="place-start-locked-missing">The start on the student&rsquo;s enrolment is {fmt(lockAt)}, but this course&rsquo;s master calendar has no start then. Fix the master calendar or the application; the start is not changed here.</p>)
        : <SearchableSelect aria-label="Start" value={start} disabled={busy} onChange={(e) => setStart(e.target.value)} className="w-full rounded-lg border border-background-300 bg-white px-3 py-2" data-testid="place-start-select">
          {starts.map((x) => <option key={`${x.date}|${x.classesFrom}`} value={x.date}>{x.label}</option>)}</SearchableSelect>}
      {chosen ? <p className="mt-1.5 text-xs text-foreground-600" data-testid="place-start-note">{chosen.prereq
        ? <>PreReq {fmt(chosen.date)} – {fmt(chosen.prereqEnd)}{chosen.prereqUnits ? ` (${chosen.prereqUnits})` : ""}, then Regular classes from {fmt(chosen.classesFrom)}{chosen.unit ? ` (${chosen.unit})` : ""}. Every date follows the master calendar.</>
        : <>Regular classes from {fmt(chosen.classesFrom)}{chosen.unit ? ` (${chosen.unit})` : ""}. No PreReq left to do.</>}</p> : null}
    </section>

    {asksRegWeek && chosen ? <section className="space-y-2 rounded-xl border border-primary-200 bg-primary-50/40 p-3" data-testid="place-new-regular">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-primary-900">{regOff ? `${picked?.name || picked?.code} · not active · weekly time, trainer and room` : "New Regular batch · weekly time"}</p>
      {/* // rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value. */}
      <NewBatchSlotGrid courseId={courseId} side={side} week={regWeek} onChange={setRegWeek} onStaff={() => undefined} disabled={busy} from={chosen.classesFrom} held={makesPrereq ? preWeek : []} heldBy={preOff ? ownPre || "the PreReq batch" : "the new PreReq batch"} heldAll testId="place-new-regular-week" masterDays />
    </section> : null}
    </> : null}

    {hasPrereqPage && pg === 2 && chosen ? <section className="rounded-xl border border-violet-200 bg-white p-3" data-testid="place-prereq-page">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-violet-900">PreReq batch</p>
      <p className="text-xs text-foreground-700">PreReq {fmt(chosen.date)} – {fmt(chosen.prereqEnd)}{chosen.prereqUnits ? ` (${chosen.prereqUnits})` : ""}, before Regular classes from {fmt(chosen.classesFrom)}.</p>
      {!makesPrereq ? <p className="mt-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-950" data-testid="place-prereq-joins">The student joins <b>{ownPre || `the course's ${side === "coe" ? "CoE" : "VoE"} PreReq batch`}</b>; its classes for this run come with the student.</p> : null}
    </section> : null}
    {makesPrereq && chosen && (!hasPrereqPage || pg === 2) ? <section className="space-y-2 rounded-xl border border-violet-200 bg-violet-50/40 p-3" data-testid="place-new-prereq">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-violet-900">{preOff ? `${ownPre || "PreReq batch"} · not active · weekly time, trainer and room` : <>The course&rsquo;s {side === "coe" ? "CoE" : "VoE"} PreReq batch · weekly time (first student)</>}</p>
      {preOff ? <p className="text-xs text-violet-950" data-testid="place-prereq-off">Nobody is in {ownPre || "this PreReq batch"} now, so it holds no trainer or room. Pick them with its class time; it comes back on with this student.</p> : null}
      <NewBatchSlotGrid courseId={courseId} side={`${side}_prereq`} week={preWeek} onChange={setPreWeek} onStaff={() => undefined} disabled={busy} from={chosen.date}
        /* // rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value. */
        held={asksRegWeek ? regWeek : []} heldBy={regOff ? `${picked?.name || picked?.code} (page 1)` : "the new Regular batch (page 1)"} heldAll testId="place-new-prereq-week" masterDays />
    </section> : null}

    {moving && !onPage1 ? <section className="rounded-xl border border-background-200 bg-white p-3" data-testid="place-reason">
      <label className="block text-[11px] font-semibold uppercase tracking-wide text-foreground-500" htmlFor="place-reason">3 · Reason for the change</label>
      <textarea id="place-reason" rows={2} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-lg border border-background-300 px-3 py-2" />
      <p className="mt-1 text-xs text-foreground-600">Finished units stay. A unit in progress is left unfinished and starts again in full in the new place.</p>
    </section> : null}

    {/* PLACE-LOADER (owner 2026-12-16: "it must have loader run for wait time and no error"): the save can take up to a minute */}
    {busy ? <div role="status" className="flex items-center gap-3 rounded-lg border border-primary-200 bg-primary-50 p-3" data-testid="place-saving">
      <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-primary-300 border-t-primary-700" aria-hidden="true" />
      <span className="text-sm text-primary-900"><b className="block">{moving ? "Changing the placement…" : "Placing the student…"}</b>Laying their classes on the master calendar. This can take up to a minute; keep this window open.</span>
    </div> : null}
    {paused ? <EnrolAnyway message={paused} busy={busy} onOverride={(r) => void save(r)} /> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700" data-testid="place-error">{error}</p> : null}
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-background-200 pt-3">
      {(onPage1 ? why1 : why) ? <span className="mr-auto text-xs text-amber-800" data-testid="place-why">{onPage1 ? why1 : why}</span> : null}
      {hasPrereqPage && pg === 2 ? <button type="button" disabled={busy} onClick={() => setPg(1)} className="rounded-lg border border-background-300 px-4 py-2 text-sm font-medium text-foreground-700 hover:bg-background-100" data-testid="place-back">Back</button> : null}
      {onPage1 ? <button type="button" disabled={busy || !!why1} onClick={() => setPg(2)} data-testid="place-next"
        className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-40">Next: PreReq batch</button>
      : <button type="button" disabled={busy || !!why} onClick={() => void save()} data-testid="place-save"
        className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-40">
        {busy ? "Saving…" : moving ? "Save change" : makesRegular ? "Create batch and place" : "Place student"}</button>}
    </div>
  </div>;
}

/** Change start / batch for a placed student (Enrolments, the batch drawer): the current timeline, then the same form with a reason. */
export function ChangePlacementDrawer({ enrolmentId, title, onClose, onDone }: { enrolmentId: string; title?: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [ctx, setCtx] = useState<{ studentId: string; courseId: string; side: "coe" | "voe"; groupId: string | null; batch: string | null; course: string } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data: e, error: ee } = await supabase.from("intake_enrolments").select("student_id, course_id, home_cohort_id, intake:course_intakes(study_load)").eq("id", enrolmentId).maybeSingle();
      if (!live) return;
      if (ee || !e) { setErr(ee ? friendlyDbError(ee) : "Qualification not found."); return; }
      const row = e as unknown as { student_id: string; course_id: string; home_cohort_id: string | null; intake: { study_load: string | null } | null };
      let group: string | null = null;
      if (row.home_cohort_id) {
        const { data: b } = await supabase.from("intake_batches").select("group_id, parallel_of").eq("id", row.home_cohort_id).maybeSingle();
        const bb = b as { group_id: string | null; parallel_of: string | null } | null;
        group = bb?.group_id ?? (bb?.parallel_of ? ((await supabase.from("intake_batches").select("group_id").eq("id", bb.parallel_of).maybeSingle()).data as { group_id: string | null } | null)?.group_id ?? null : null);
      }
      const { data: c } = await supabase.from("cms_courses").select("code, name").eq("id", row.course_id).maybeSingle();
      if (!live) return;
      const cc = c as { code: string; name: string } | null;
      setCtx({ studentId: row.student_id, courseId: row.course_id, side: (row.intake?.study_load ?? "coe").toLowerCase() === "voe" ? "voe" : "coe", groupId: group, batch: row.home_cohort_id,
        course: cc?.code ? `${cc.code} · ${cc.name ?? ""}` : row.course_id });
    })();
    return () => { live = false; };
  }, [enrolmentId]);
  return <Drawer title={title ?? "Change start / batch"} onClose={() => { if (busy) return; if (msg) onDone(msg); else onClose(); }} width="narrow" testId="change-placement-drawer">
    <div className="space-y-4">
      {err ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{err}</p> : null}
      {!ctx && !err ? <LoadingState variant="spinner" label="Loading the placement" /> : null}
      {ctx ? <>
        <p className="text-sm font-semibold text-foreground-900">{ctx.course} <span className={`ml-1 rounded-md px-2 py-0.5 text-xs font-bold text-white ${ctx.side === "coe" ? "bg-primary-600" : "bg-sky-700"}`}>{ctx.side === "coe" ? "CoE" : "VoE"}</span></p>
        {!msg ? <details className="rounded-xl border border-background-200 bg-background-50 p-3" data-testid="change-placement-now">
          <summary className="cursor-pointer text-sm font-semibold">Timeline now</summary>
          <div className="mt-2"><StudentTimelineList staff enrolmentId={enrolmentId} /></div></details> : null}
        <StudentPlace studentId={ctx.studentId} courseId={ctx.courseId} side={ctx.side} groupId={ctx.groupId} enrolmentId={enrolmentId} moving initialBatch={ctx.batch}
          onBusy={setBusy} onSaved={(_r, m) => setMsg(m)} />
      </> : null}
    </div>
  </Drawer>;
}

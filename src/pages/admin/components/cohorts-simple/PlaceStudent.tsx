// COHORTS-SIMPLE · Place a student (owner 2026-12-17: "clean, simple and wow"; PreReq and Regular batches are independent; a new view, the
// existing StudentPlace form stays as it is): the same student_start_options / student_place / student_timeline in one 3-step form. 1 Start: the start dates from student_start_options as cards (the enrolment's own start, read-only, when it is ahead). 2 Batches:
// the Regular batch (or a new one) and, while PreReq units remain, any PreReq batch of the course and side (the Regular batch's usual one is
// only the default), sent as options.prereqBatch; the PreReq -> Regular timeline shows live. 3 Confirm: class time, trainer and room only
// for a batch made now, the reason for a change, then student_place; the result is student_timeline.
// rule-policy: technical student-place-screens 2026-12-17 owner (BATCH-SCREENS): layout and wording only; the database checks every rule; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { pausedRefusal } from "@/pages/admin/lib/enrolmentPause";
import EnrolAnyway from "@/pages/admin/components/EnrolAnyway";
import LoadingState from "@/components/ui/LoadingState";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";
import { useSideHours, weekJsonWithStaff, weekShort } from "@/pages/admin/lib/batchWeek";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import { StudentTimelineList } from "@/components/qualification/StudentTimeline";
import { useDataVersion } from "@/lib/liveData";
import { institutionToday } from "@/lib/timeZone";
import PriorUnitsStep from "@/pages/admin/components/priorUnits/PriorUnitsStep";
import { priorSummary } from "@/pages/admin/components/priorUnits/priorUnits";
import { RefusalBanner, ResultCard, SeatsBar, Skeleton, Steps } from "./batchKit";
import { btnPrimary, btnSoft, dayShort, field, refusal, weekText } from "./batchUtil";

interface StartOption { side: "coe" | "voe"; date: string; prereq: boolean; prereqEnd?: string | null; prereqUnits?: string | null; classesFrom: string; unit?: string | null; label: string }
interface RegBatch { id: string; name: string; code: string; active: boolean; room?: string | null; filled: number; allowed: number | null; week: { weekday: number; startTime: string; endTime: string }[] }
interface PreBatch { id: string; name: string; active: boolean; room: string | null; filled: number; allowed: number | null; week: { weekday: number; start: string; end: string }[] }
interface PlaceResult { enrolmentId: string; start: string; classesFrom: string; moved: boolean; released: number; batchesMade: string[]; unchanged?: boolean }

const fmt = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const regWeekText = (w: RegBatch["week"]) => weekText(w.map((x) => ({ weekday: x.weekday, start: x.startTime, end: x.endTime })));
const isFull = (b: { filled: number; allowed: number | null }) => b.allowed !== null && b.filled >= b.allowed;
const STEPS = ["Start", "Batches", "Confirm"];
// OFF-BATCH-PICKS-STAFF (owner 2026-12-18: "Prereq batch doesn't have no resources so how can u assign"): a batch switched off (nobody in
// it) keeps no weekly time, trainer or room; it can still be picked, and the next step asks for them (as for a new batch).
// rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value.
const regOffOf = (b: RegBatch | null | undefined) => !!b && !b.active && (b.week.length === 0 || !b.room);
const preOffOf = (b: PreBatch | null | undefined) => !!b && !b.active && (b.week.length === 0 || !b.room);

export default function PlaceStudent({ studentId, courseId, side, groupId, enrolmentId, moving, initialBatch, initialNew, initialStart, fixedStart, studyReason, onSaved, onBusy }: {
  studentId: string; courseId: string; side: "coe" | "voe"; groupId: string | null; enrolmentId?: string | null;
  /** the student is already placed: a reason is asked and the old places still to do are released */
  moving?: boolean; initialBatch?: string | null; initialNew?: boolean; initialStart?: string | null; studyReason?: string | null;
  /** ENROLMENT-START-LOCKED: the Regular start the student chose on their enrolment (application); shown read-only when it is ahead */
  fixedStart?: string | null;
  onSaved: (r: PlaceResult, message: string) => void; onBusy?: (busy: boolean) => void }) {
  const version = useDataVersion();
  const [step, setStep] = useState(0);
  const [batches, setBatches] = useState<RegBatch[] | null>(null);
  const [preBatches, setPreBatches] = useState<PreBatch[] | null>(null);
  const [usualPre, setUsualPre] = useState<Record<string, string>>({});
  const [pick, setPick] = useState<string>(initialNew ? "new" : initialBatch ?? "");
  const [prePick, setPrePick] = useState<string>("");
  const [preTouched, setPreTouched] = useState(false);
  const [starts, setStarts] = useState<StartOption[] | null>(null);
  // ENROLMENT-START-LOCKED (owner 2026-12-16): a first placement with a start on the enrolment that is still ahead uses that start, read-only.
  // rule-policy: technical enrolment-start-locked 2026-12-16 owner (ENROLMENT-START-LOCKED): the enrolment's start is not changed in Add to batch; no configurable value.
  const lockAt = !moving && fixedStart && fixedStart > institutionToday() ? fixedStart : null;
  const [start, setStart] = useState<string>(initialStart ?? "");
  const [regWeek, setRegWeek] = useState<WeekRow[]>([]);
  const [preWeek, setPreWeek] = useState<WeekRow[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusyRaw] = useState(false);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  const [paused, setPaused] = useState("");
  const [saved, setSaved] = useState<{ r: PlaceResult; message: string } | null>(null);
  const setBusy = useCallback((b: boolean) => { setBusyRaw(b); onBusy?.(b); }, [onBusy]);
  // PRIOR-UNITS (owner 2026-12-18): first step of a placement: units the student already finished are recorded (Credit transfer / RPL, with
  // proof) and never placed; the start dates below then leave out a PreReq that is already done.
  // rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): the step order only; the database checks every rule; no configurable value.
  const [askPrior, setAskPrior] = useState(!moving);
  const [priorLine, setPriorLine] = useState("");

  // the side's Regular batches (to join one), and every PreReq batch of the course and side (any one may be picked)
  useEffect(() => {
    let live = true;
    void (async () => {
      const reg = groupId ? await supabase.rpc("intake_enrol_batches", { p_group: groupId }) : { data: { regular: [], prerequisite: [] }, error: null };
      if (!live) return;
      if (reg.error) { setError(refusal(reg.error)); setBatches([]); return; }
      const regs = (((reg.data as { regular: RegBatch[] }).regular) ?? []).filter((b) => b.week.length > 0 || !b.active);
      setBatches(regs);
      setPick((cur) => (cur === "new" ? cur : regs.find((b) => b.id === cur)?.id ?? regs.find((b) => !isFull(b))?.id ?? (regs.length ? regs[0].id : "new")));
      const [{ data: pres }, { data: links }] = await Promise.all([
        supabase.from("intake_batches").select("id,name,code,is_active,room_id").eq("course_id", courseId).eq("calendar", side).eq("cohort_type", "prerequisite").is("archived_at", null),
        regs.length ? supabase.from("intake_batches").select("id,prereq_batch_id").in("id", regs.map((x) => x.id)) : Promise.resolve({ data: [] }),
      ]);
      const rows = (pres ?? []) as { id: string; name: string | null; code: string | null; is_active: boolean | null; room_id: string | null }[];
      const ids = rows.map((r) => r.id);
      const [seats, wk] = ids.length ? await Promise.all([supabase.rpc("batch_seats", { p_batches: ids }), supabase.from("batch_week_times").select("batch_id,weekday,start_time,end_time").in("batch_id", ids)])
        : [{ data: {} }, { data: [] }];
      if (!live) return;
      const sm = (seats.data ?? {}) as Record<string, { filled: number; allowed: number | null }>;
      const weeks = (wk.data ?? []) as { batch_id: string; weekday: number; start_time: string; end_time: string }[];
      // rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value.
      setPreBatches(rows.map((r) => ({ id: r.id, name: r.name || r.code || "PreReq batch", active: r.is_active !== false, room: r.room_id, filled: Number(sm[r.id]?.filled ?? 0), allowed: sm[r.id]?.allowed ?? null,
        week: weeks.filter((w) => w.batch_id === r.id).map((w) => ({ weekday: w.weekday, start: w.start_time, end: w.end_time })) }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
      setUsualPre(Object.fromEntries(((links ?? []) as { id: string; prereq_batch_id: string | null }[]).filter((x) => x.prereq_batch_id).map((x) => [x.id, x.prereq_batch_id as string])));
    })();
    return () => { live = false; };
  }, [groupId, courseId, side, version]);

  // the start dates for this student and side
  useEffect(() => {
    let live = true;
    setStarts(null);
    void supabase.rpc("student_start_options", { p_course: courseId, p_side: side, p_enrolment: enrolmentId ?? null, p_regular_batch: pick && pick !== "new" ? pick : null, p_student: studentId })
      .then(({ data, error: e }) => {
        if (!live) return;
        if (e) { setError(refusal(e)); setStarts([]); return; }
        const list = (data ?? []) as StartOption[];
        setStarts(list);
        const own = lockAt ? list.find((x) => x.classesFrom === lockAt) ?? list.find((x) => x.date === lockAt) : undefined;
        setStart((cur) => (own ? own.date : lockAt ? "" : list.some((x) => x.date === cur) ? cur : list[0]?.date ?? ""));
      });
    return () => { live = false; };
  }, [courseId, side, enrolmentId, pick, version, lockAt, studentId]);

  // the PreReq batch: the admin's pick, else the Regular batch's usual one (a default only), else the first with a seat
  useEffect(() => {
    if (preTouched || !preBatches) return;
    const usual = pick && pick !== "new" ? usualPre[pick] : undefined;
    // ACTIVE-NEEDS-TIMES: a PreReq batch without class times is never the default
    const open = preBatches.filter((p) => p.week.length > 0 || preOffOf(p));
    setPrePick((usual && open.some((p) => p.id === usual) ? usual : open.find((p) => !isFull(p))?.id ?? open[0]?.id) ?? "");
  }, [pick, usualPre, preBatches, preTouched]);

  const chosen = starts?.find((x) => x.date === start) ?? null;
  const needsPre = !!chosen?.prereq;
  const makesRegular = pick === "new";
  const pre = preBatches?.find((p) => p.id === prePick) ?? null;
  const picked = batches?.find((b) => b.id === pick) ?? null;
  const preOff = needsPre && preOffOf(pre);
  const regOff = !makesRegular && regOffOf(picked);
  const asksRegWeek = makesRegular || regOff;
  const makesPrereq = needsPre && !!preBatches && (preBatches.length === 0 || preOff);
  const regHours = useSideHours(courseId, asksRegWeek ? side : null);
  const preHours = useSideHours(courseId, makesPrereq ? (`${side}_prereq` as const) : null);
  const regShort = asksRegWeek ? weekShort(regWeek, regHours) : "";
  const preShort = makesPrereq ? weekShort(preWeek, preHours) : "";
  const needsGrid = asksRegWeek || makesPrereq;
  // rule-policy: technical student-place-screens 2026-12-17 owner (BATCH-SCREENS): what Next / Save still need; the database checks it again; no configurable value.
  const why0 = useMemo(() => {
    if (!starts) return "Loading…";
    if (!starts.length) return "No start ahead: add the next cycle on the course's master calendar.";
    if (lockAt && !chosen) return `The enrolment's start (${fmt(lockAt)}) is not on this course's master calendar: fix the master calendar or the application.`;
    return chosen ? "" : "Choose the start date.";
  }, [starts, lockAt, chosen]);
  const why1 = useMemo(() => {
    if (!batches || !preBatches) return "Loading…";
    if (picked && isFull(picked) && !moving && picked.id !== initialBatch) return `${picked.name || picked.code} is full: choose another batch or a new one.`;
    if (!pick) return "Choose the Regular batch.";
    if (needsPre && preBatches.length && !pre) return "Choose the PreReq batch.";
    if (needsPre && pre && isFull(pre) && !moving) return `${pre.name} is full: choose another PreReq batch.`;
    // rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value.
    if (needsPre && pre && !pre.week.length && !preOff) return `${pre.name} has no class times: choose another PreReq batch, or switch it on from its Status (it asks for its times).`;
    return "";
  }, [batches, preBatches, picked, moving, initialBatch, pick, needsPre, pre, preOff]);
  const why2 = useMemo(() => {
    if (asksRegWeek && (!regWeek.length || regShort)) return regShort || (regOff ? `${picked?.name || picked?.code} is not active: pick its class time, trainer and room.` : "Pick the new Regular batch's class time, trainer and room.");
    if (makesPrereq && (!preWeek.length || preShort)) return preShort || (preOff ? `${pre?.name} is not active: pick its class time, trainer and room.` : "Pick the new PreReq batch's class time, trainer and room.");
    if (moving && !reason.trim()) return "Give a reason for the change.";
    return "";
  }, [asksRegWeek, regOff, picked, regWeek, regShort, makesPrereq, preOff, pre, preWeek, preShort, moving, reason]);
  const why = step === 0 ? why0 : step === 1 ? why1 : why2;

  const save = async (overrideReason?: string) => {
    if (why0 || why1 || why2 || !chosen) return;
    setBusy(true); setError(null); setPaused("");
    const first = regWeek.find((w) => w.trainerId && w.roomId);
    const pfirst = preWeek.find((w) => w.trainerId && w.roomId);
    const { data, error: e } = await supabase.rpc("student_place", {
      p_enrolment: enrolmentId ?? null, p_start: chosen.date, p_regular_batch: makesRegular ? null : pick || null, p_room: null, p_trainer: null,
      p_reason: reason.trim() || null,
      p_options: { studentId, groupId, newBatch: makesRegular, overrideReason: overrideReason ?? null, studyReason: studyReason ?? null,
        prereqBatch: needsPre && pre ? pre.id : null,
        regularWeek: asksRegWeek ? weekJsonWithStaff(regWeek) : null, prereqWeek: makesPrereq ? weekJsonWithStaff(preWeek) : null,
        regularRoom: asksRegWeek ? first?.roomId ?? null : null, regularTrainer: asksRegWeek ? first?.trainerId ?? null : null,
        prereqRoom: makesPrereq ? pfirst?.roomId ?? null : null, prereqTrainer: makesPrereq ? pfirst?.trainerId ?? null : null },
    });
    setBusy(false);
    if (e) {
      const p = pausedRefusal(e);
      if (p) { setPaused(p); return; }
      setError({ ...refusal(e), message: friendlyDbError(e) }); return;
    }
    const r = data as PlaceResult;
    const made = r.batchesMade?.length ? ` New ${r.batchesMade.join(" and ")} batch made.` : "";
    const message = r.unchanged ? "Nothing changed: same batch and same start." : `${moving ? "Placement changed" : "Placed"}: ${needsPre ? `PreReq${pre ? ` in ${pre.name}` : ""} from ${fmt(chosen.date)}, ` : ""}classes from ${fmt(r.classesFrom)}.${made}`;
    setSaved({ r, message });
    onSaved(r, message);
  };

  if (askPrior) return <div className="space-y-3" data-testid="student-place-prior">
    <PriorUnitsStep studentId={studentId} courseId={courseId} onBusy={onBusy}
      onDone={(c, n) => { setPriorLine(c && (c.done || n) ? priorSummary(c) : ""); setAskPrior(false); }} />
  </div>;
  if (saved) return <section className="space-y-3" data-testid="student-place-done">
    <ResultCard title={saved.r.unchanged ? "Nothing changed" : moving ? "Placement changed" : "Student placed"} lines={[saved.message.replace(/^(Placed|Placement changed): /, "")]} />
    <StudentTimelineList staff enrolmentId={saved.r.enrolmentId} />
  </section>;

  // the PreReq -> Regular timeline as two bars
  const timeline = chosen ? <div className="rounded-2xl border border-background-200 bg-white p-3" data-testid="place-timeline">
    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">Study timeline</p>
    <div className="flex items-stretch gap-1.5 text-xs">
      {needsPre ? <div className="flex-[1] rounded-lg bg-violet-100 px-2 py-1.5 text-violet-900"><b className="block">PreReq{pre ? ` · ${pre.name}` : makesPrereq ? " · new batch" : ""}</b>{dayShort(chosen.date)} – {dayShort(chosen.prereqEnd)}</div> : null}
      <div className="flex-[3] rounded-lg bg-primary-100 px-2 py-1.5 text-primary-900"><b className="block">Regular · {makesRegular ? "new batch" : picked ? picked.name || picked.code : "—"}</b>from {dayShort(chosen.classesFrom)}</div>
    </div>
    {needsPre ? <p className="mt-1.5 text-[11px] text-foreground-500">Regular units start after this student&rsquo;s PreReq ends. Finished units are never placed again.</p> : null}
  </div> : null;

  const card = (on: boolean, off: boolean) => `block rounded-2xl border p-3 transition ${on ? "border-primary-400 bg-primary-50/60 ring-4 ring-primary-100" : "border-background-200 bg-white"} ${off ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:border-primary-300"}`;
  return <div className="space-y-5 text-sm" data-testid="student-place">
    {priorLine ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" data-testid="place-prior-summary">{priorLine}</p> : null}
    <Steps steps={STEPS} at={step} onPick={(n) => setStep(n)} />

    {step === 0 ? <section className="step-in-forward space-y-2" data-testid="place-start">
      {!starts ? <div className="grid gap-2 sm:grid-cols-2"><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
        : !starts.length ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">No start ahead: add the next cycle on the course&rsquo;s master calendar.</p>
        : lockAt ? (chosen ? <div className="flex items-center gap-3 rounded-2xl border border-background-300 bg-background-50 p-3" data-testid="place-start-locked">
            <i className="ri-lock-line text-lg text-foreground-500" aria-hidden="true" /><span className="min-w-0 flex-1"><b className="block">{fmt(chosen.date)}</b><span className="text-xs text-foreground-600">{chosen.label}</span></span>
            <span className="shrink-0 text-xs text-foreground-500">From the enrolment</span></div>
          : <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid="place-start-locked-missing">The start on the student&rsquo;s enrolment is {fmt(lockAt)}, but this course&rsquo;s master calendar has no start then. Fix the master calendar or the application; the start is not changed here.</p>)
        : <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Start date">
          {/* START-THREE (owner 2026-12-17: "dont show all prereq start dates plz student has already selected date in erollment form if not give only 3
              upcoming"): the enrolment form's start is used as it is (above); otherwise only the next 3 starts */}
          {/* // rule-policy: technical start-three 2026-12-17 owner (START-THREE): how many start dates are offered; the database checks the start; no configurable value. */}
          {starts.slice(0, 3).map((x) => <label key={`${x.date}|${x.classesFrom}`} className={card(start === x.date, busy)} data-testid={`place-start-${x.date}`}>
            <input type="radio" name="place-start" className="sr-only" checked={start === x.date} disabled={busy} onChange={() => setStart(x.date)} />
            <span className="flex items-baseline justify-between gap-2"><b className="text-base text-foreground-900">{fmt(x.date)}</b>{x.prereq ? <span className="rounded-md bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-violet-800">PreReq first</span> : null}</span>
            <span className="mt-1 block text-xs text-foreground-600">{x.prereq ? <>PreReq until {dayShort(x.prereqEnd)}, then Regular from {dayShort(x.classesFrom)}</> : <>Regular classes from {dayShort(x.classesFrom)}</>}</span>
            {x.unit ? <span className="block text-xs text-foreground-500">{x.unit}</span> : null}
          </label>)}</div>}
    </section> : null}

    {step === 1 ? <section className="step-in-forward space-y-4" data-testid="place-batch">
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Regular batch</p>
        {!batches ? <LoadingState variant="spinner" label="Loading batches" /> : <div className="grid gap-2 sm:grid-cols-2">
          {batches.map((b) => { const off = isFull(b) && !moving && b.id !== initialBatch;
            return <label key={b.id} className={card(pick === b.id, off)}>
              <input type="radio" name="place-batch" className="sr-only" checked={pick === b.id} disabled={busy || off} onChange={() => setPick(b.id)} data-testid={`place-batch-${b.id}`} />
              <span className="flex items-center justify-between gap-2"><b className="text-foreground-900">{b.name || b.code}</b>{b.active ? null : <span className="text-[11px] text-foreground-500">{regOffOf(b) ? "Not active" : "Becomes active"}</span>}</span>
              <span className="mb-2 mt-0.5 block text-xs text-foreground-600">{b.week.length ? regWeekText(b.week) : "No class time yet"}{regOffOf(b) ? " · you pick its class time, trainer and room next" : ""}</span>
              <SeatsBar filled={b.filled} allowed={b.allowed} />
              {off ? <span className="mt-1 block text-xs font-semibold text-rose-700">Full</span> : null}</label>; })}
          <label className={card(makesRegular, false)}>
            <input type="radio" name="place-batch" className="sr-only" checked={makesRegular} disabled={busy} onChange={() => setPick("new")} data-testid="place-batch-new" />
            <span className="flex items-center gap-2"><i className="ri-add-circle-line text-lg text-primary-600" aria-hidden="true" /><b className="text-foreground-900">New Regular batch</b></span>
            <span className="mt-1 block text-xs text-foreground-600">Made with this student; you pick its class time, trainer and room next.</span></label>
        </div>}
      </div>
      {needsPre ? <div className="space-y-2" data-testid="place-prereq">
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">PreReq batch</p>
        {!preBatches ? <LoadingState variant="spinner" label="Loading PreReq batches" />
          : !preBatches.length ? <p className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-xs text-violet-950" data-testid="place-prereq-new">There is no PreReq batch for this calendar yet: one is made with this student. You pick its class time, trainer and room next.</p>
          : <div className="grid gap-2 sm:grid-cols-2">{preBatches.map((p) => {
            // ACTIVE-NEEDS-TIMES (owner 2026-12-18): a PreReq batch without class times is greyed; the database refuses switching it on without them
            // rule-policy: technical active-needs-times 2026-12-18 owner (ACTIVE-NEEDS-TIMES): a batch switched on must have its class times; no configurable value.
            const pOff = preOffOf(p); const bare = !p.week.length && !pOff; const off = (isFull(p) && !moving) || bare;
            return <label key={p.id} className={card(prePick === p.id, off)} data-testid={`place-prereq-${p.id}`}>
              <input type="radio" name="place-prereq" className="sr-only" checked={prePick === p.id} disabled={busy || off} onChange={() => { setPreTouched(true); setPrePick(p.id); }} />
              <span className="flex items-center justify-between gap-2"><b className="text-foreground-900">{p.name}</b>
                {pick && pick !== "new" && usualPre[pick] === p.id ? <span className="rounded-full bg-background-100 px-2 py-0.5 text-[10px] font-semibold text-foreground-600">Usual choice</span> : null}</span>
              <span className="mb-2 mt-0.5 block text-xs text-foreground-600">{p.week.length ? weekText(p.week) : "No class times yet"}{pOff ? " · not active: you pick its class time, trainer and room next" : p.active || bare ? "" : " · becomes active"}</span>
              <SeatsBar filled={p.filled} allowed={p.allowed} />
              {bare ? <span className="mt-1 block text-xs font-semibold text-foreground-500" data-testid={`place-prereq-bare-${p.id}`}>Set its times first: Status › Active asks for them</span>
                : off ? <span className="mt-1 block text-xs font-semibold text-rose-700">Full</span> : null}</label>; })}</div>}
      </div> : null}
      {timeline}
    </section> : null}

    {step === 2 && chosen ? <section className="step-in-forward space-y-4" data-testid="place-confirm">
      {asksRegWeek ? <div className="space-y-2 rounded-2xl border border-primary-200 bg-primary-50/40 p-3" data-testid="place-new-regular">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary-900">{regOff ? `${picked?.name || picked?.code} · not active · class time, trainer and room` : "New Regular batch · class time, trainer and room"}</p>
        {/* // rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value. */}
        <NewBatchSlotGrid courseId={courseId} side={side} week={regWeek} onChange={setRegWeek} onStaff={() => undefined} disabled={busy} from={chosen.classesFrom} held={makesPrereq ? preWeek : []} heldBy={preOff ? pre?.name ?? "the PreReq batch" : "the new PreReq batch"} heldAll testId="place-new-regular-week" masterDays />
      </div> : null}
      {makesPrereq ? <div className="space-y-2 rounded-2xl border border-violet-200 bg-violet-50/40 p-3" data-testid="place-new-prereq">
        <p className="text-xs font-semibold uppercase tracking-wide text-violet-900">{preOff ? `${pre?.name} · not active · class time, trainer and room` : "New PreReq batch · class time, trainer and room"}</p>
        {preOff ? <p className="text-xs text-violet-950" data-testid="place-prereq-off">Nobody is in {pre?.name} now, so it holds no trainer or room. Pick them with its class time; it comes back on with this student.</p> : null}
        <NewBatchSlotGrid courseId={courseId} side={`${side}_prereq`} week={preWeek} onChange={setPreWeek} onStaff={() => undefined} disabled={busy} from={chosen.date}
          /* // rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): display only; the database checks the week again; no configurable value. */
          held={asksRegWeek ? regWeek : []} heldBy={regOff ? picked?.name || picked?.code || "the Regular batch" : "the new Regular batch"} heldAll testId="place-new-prereq-week" masterDays />
      </div> : null}
      {timeline}
      {moving ? <div data-testid="place-reason">
        <label className="block text-sm font-medium" htmlFor="place-reason">Reason for the change <span className="text-rose-600">*</span></label>
        <textarea id="place-reason" rows={2} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} className={`${field} mt-1`} />
        <p className="mt-1 text-xs text-foreground-600">Finished units stay. A unit in progress starts again in full in the new place.</p>
      </div> : null}
      {!needsGrid && !moving ? <p className="rounded-xl bg-background-50 px-3 py-2 text-xs text-foreground-600">The batches already have their class times, trainer and room.</p> : null}
    </section> : null}

    {/* PLACE-LOADER (owner 2026-12-16: "it must have loader run for wait time and no error"): the save can take up to a minute */}
    {busy ? <div role="status" className="flex items-center gap-3 rounded-xl border border-primary-200 bg-primary-50 p-3" data-testid="place-saving">
      <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-primary-300 border-t-primary-700" aria-hidden="true" />
      <span className="text-sm text-primary-900"><b className="block">{moving ? "Changing the placement…" : "Placing the student…"}</b>Laying their classes on the master calendar. This can take up to a minute; keep this window open.</span>
    </div> : null}
    {paused ? <EnrolAnyway message={paused} busy={busy} onOverride={(r) => void save(r)} /> : null}
    <RefusalBanner error={error} onClose={() => setError(null)} />
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-background-200 pt-3">
      {why && why !== "Loading…" ? <span className="mr-auto text-xs text-amber-800" data-testid="place-why">{why}</span> : null}
      {step > 0 ? <button type="button" disabled={busy} onClick={() => setStep(step - 1)} className={btnSoft} data-testid="place-back">Back</button> : null}
      {step < 2 ? <button type="button" disabled={busy || !!why} onClick={() => setStep(step + 1)} className={btnPrimary} data-testid="place-next">Next</button>
        : <button type="button" disabled={busy || !!why} onClick={() => void save()} className={btnPrimary} data-testid="place-save">
          {busy ? "Saving…" : moving ? "Save change" : makesRegular ? "Make batch and place" : "Place student"}</button>}
    </div>
  </div>;
}


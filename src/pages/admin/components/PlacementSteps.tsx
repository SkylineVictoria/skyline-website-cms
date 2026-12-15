// PLACEMENT-DIALOG (owner 2026-12-09): the steps of the student "Add to batch" placement (course, PreReq, units, room and trainer, confirm),
// shared by Enrol in batch / Add to batch (a new placement) and Change placement (reopened from the student's Qualification). Phone-friendly:
// every row wraps, nothing is cut off.
import { useEffect, useState } from "react";
import { Modal, Button } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError, rto } from "@/pages/admin/lib/rto";
import { announceDataChanged } from "@/lib/liveData";
import { dayLabel, pickOf, prereqLine, resourcesMissing, rangeLabel, stepsFor, usePlacement, weekLabel, type DayOpt, type Plan, type PrereqRunHours, type ResBlock, type StepKey } from "@/pages/admin/lib/placement";

export function StepPills({ steps, at, plan, onPick, idle }: { steps: { key: StepKey; label: string }[]; at: StepKey; plan: Plan | null; onPick: (k: StepKey) => void;
  /** PREREQ-BACKUP-HOURS (owner 2026-12-14): steps shown greyed with a note and not clickable (Backup hours: "None needed"). */
  idle?: Partial<Record<StepKey, string>> }) {
  const idx = steps.findIndex((s) => s.key === at);
  return <ol className="flex flex-wrap items-center gap-1.5" data-testid="placement-steps">
    {steps.map((s, i) => <li key={s.key}>
      <button type="button" onClick={() => i <= idx && !idle?.[s.key] && onPick(s.key)} disabled={i > idx || !!idle?.[s.key]} data-testid={`placement-step-${s.key}`}
        title={idle?.[s.key] ? `${s.label}: ${idle[s.key]}` : undefined}
        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${idle?.[s.key] && s.key !== at ? "border-dashed border-background-300 bg-background-50 text-foreground-400" : s.key === at ? "border-primary-500 bg-primary-600 text-white" : i < idx ? "border-primary-200 bg-primary-50 text-primary-800" : "border-background-300 bg-white text-foreground-500"}`}>
        <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${s.key === at ? "bg-white text-primary-700" : "bg-background-200 text-foreground-700"}`}>{i + 1}</span>{s.label}
        {idle?.[s.key] && s.key !== at ? <span className="font-normal">· {idle[s.key]}</span> : null}</button>
    </li>)}
    {plan && !plan.prereq.needed && plan.prereq.units.length ? <li><span className="flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800" data-testid="placement-prereq-done">
      <i className="ri-check-line" aria-hidden="true" />{plan.prereq.units.some((u) => u.state === "pending") ? "PreReq result pending" : "PreReq done"}</span></li> : null}
  </ol>;
}

const Card = ({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "info" | "warn" | "ok" }) =>
  <div className={`rounded-xl border p-3 ${tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-950" : tone === "ok" ? "border-green-200 bg-green-50 text-green-900" : tone === "info" ? "border-primary-200 bg-primary-50" : "border-background-200 bg-background-50"}`}>{children}</div>;
export const Warnings = ({ list }: { list: string[] }) => list.length ? <div className="space-y-1" role="status">{list.map((w, i) =>
  <p key={i} className="break-words rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"><i className="ri-error-warning-line mr-1 text-amber-600" aria-hidden="true" />{w}</p>)}</div> : null;

/** Step: PreReq. SIMPLE-PREREQ (owner 2026-12-13: "it's for all prereq so don't give user prereq dates and make it complicated"): the PreReq run
 * is the same for every PreReq student, worked out by the system (the run right before the next unit start); no dates to pick here, only
 * the run and its schedule. */
// rule-policy: technical simple-prereq 2026-12-13 owner (SIMPLE-PREREQ): the system's PreReq run only; no date choice; layout only, no configurable value.
export function PrereqStep({ plan, week, schedule, studentId }: { plan: Plan; studentId?: string;
  /** PREREQ-LIKE-REGULAR: a new PreReq batch's week picked on its grid (shown instead of the plan's nominal week). */
  week?: { weekday: number; start: string; end: string }[];
  /** SCHEDULE-VIEW: the run's week and every class date (PlacementSchedule). */
  schedule?: React.ReactNode }) {
  const p = plan.prereq;
  // PREREQ-WHOLE-WEEKS (owner 2026-12-14: "if long week end comes we need add hours or block for that one week"; picked "Extra block, I
  // pick"): the run's weeks that lose class hours to a holiday are listed; staff add a block that week (Batch > Add class).
  // rule-policy: technical prereq-whole-weeks 2026-12-14 owner (PREREQ-WHOLE-WEEKS): short weeks shown, the block is added by staff; no configurable value.
  const [short, setShort] = useState<{ week: string; hours: number; days: string[]; units?: string[] }[]>([]);
  useEffect(() => {
    if (!p.target || !plan.courseId) { setShort([]); return; }
    let live = true;
    void supabase.rpc("prereq_run_short_weeks", { p_course: plan.courseId, p_calendar: plan.calendar, p_before: p.target })
      .then(({ data, error }) => { if (live) setShort(error ? [] : ((data ?? []) as { week: string; hours: number; days: string[]; units?: string[] }[])); });
    return () => { live = false; };
  }, [plan.courseId, plan.calendar, p.target]);
  return <section className="space-y-2" data-testid="placement-prereq">
    <Card tone="info">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">PreReq run · <span className="normal-case tracking-normal">{p.current ? "the student's run" : "for every PreReq student"}</span></p>
      <p className="mt-1 break-words text-sm font-semibold text-foreground-950" data-testid="placement-prereq-line">{prereqLine(week?.length ? { ...p, week } : p)}</p>
      {p.existing ? <p className="mt-1 text-xs text-green-800" data-testid="placement-prereq-join">
        {/* // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): a run with the same dates is joined; wording only, no configurable value. */}
        <i className="ri-group-line mr-1" aria-hidden="true" />{p.existing.students ? `Joins the run · ${p.existing.students} other student${p.existing.students === 1 ? "" : "s"}` : "Joins the run"}</p> : null}
    </Card>
    {short.length ? <Card tone="warn"><p className="text-xs font-semibold text-amber-950" data-testid="placement-prereq-short">
      {short.map((w) => `Week of ${dayLabel(w.week)}: ${w.units?.length ? `${w.units.join(", ")} ` : ""}${w.hours} h short (holiday ${w.days.map((d) => dayLabel(d)).join(", ")})`).join(" · ")}</p>
      <p className="mt-0.5 text-xs text-amber-900">Add a block in that week once the batch is made (Batch › Add class), so the PreReq ends on its Sunday.</p></Card> : null}
    {/* MASTER-WEEK (owner 2026-12-13: "don't show errors"): the run is the master calendar's, so no date warnings here. */}
    {schedule}
    {p.units.some((u) => (u.state ?? (u.done ? "done" : "needed")) !== "needed") ? <PrereqUnitStates plan={plan} studentId={studentId} /> : null}
  </section>;
}

/** PREREQ-ONCE (owner 2026-12-14, 20261214230000): per PreReq unit "Done (C / RPL / CT)", "In <run> – result pending" or "Needed". A student
 * in a run keeps it and waits for the result; an Admin / RTO Manager can allow another run for a pending unit, with a reason (logged). */
// rule-policy: technical prereq-once 2026-12-14 owner (PREREQ-ONCE): states from student_prereq_state; the override is prereq_rerun_allow; no configurable value.
export function PrereqUnitStates({ plan, studentId }: { plan: Plan; studentId?: string }) {
  const units = plan.prereq.units;
  const [admin, setAdmin] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { void rto<{ rtoManager: boolean; admin: boolean }>("me").then((me) => setAdmin(me.rtoManager || me.admin)).catch(() => undefined); }, []);
  if (!units.length) return null;
  const allow = async (unitId: string) => {
    if (!studentId) return;
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("prereq_rerun_allow", { p_student: studentId, p_course: plan.courseId, p_unit: unitId, p_reason: why.trim() });
    setBusy(false);
    if (error) { setErr(friendlyDbError(error)); return; }
    setOpen(null); setWhy(""); announceDataChanged();
  };
  const tone = (s?: string) => s === "done" ? "bg-green-100 text-green-800" : s === "pending" ? "bg-amber-100 text-amber-900" : "bg-primary-100 text-primary-900";
  return <ul className="space-y-1.5" data-testid="placement-prereq-units">
    {units.map((u) => { const st = u.state ?? (u.done ? "done" : "needed"); return <li key={u.unitId} className="rounded-lg border border-background-200 bg-white px-3 py-2" data-testid="placement-prereq-unit" data-state={st}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-foreground-950">{u.code}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-foreground-600">{u.name}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone(st)}`}>{u.label ?? (st === "done" ? "Done" : "Needed")}</span>
        {st === "pending" && studentId ? <button type="button" disabled={!admin || busy} onClick={() => { setOpen(open === u.unitId ? null : u.unitId); setWhy(""); setErr(""); }}
          title={admin ? undefined : "Only an Admin or RTO Manager can allow another PreReq run"} data-testid="placement-prereq-rerun"
          className="text-xs font-semibold text-primary-700 hover:underline disabled:cursor-not-allowed disabled:text-foreground-400 disabled:no-underline">Allow another run</button> : null}
      </div>
      {st === "pending" ? <p className="mt-0.5 text-xs text-foreground-600">Kept in this run; the student waits for the result{u.pendingEnd ? ` (run ends ${dayLabel(u.pendingEnd)})` : ""}. Another PreReq only after Not Yet Competent{admin ? " or with your reason below" : " or an Admin override"}.</p> : null}
      {open === u.unitId ? <div className="mt-2 space-y-1">
        <label className="block text-xs font-semibold text-foreground-700">Reason, kept in the log
          <input value={why} onChange={(e) => setWhy(e.target.value)} maxLength={500} className="mt-1 block w-full rounded-lg border border-background-300 px-3 py-2 text-sm font-normal" data-testid="placement-prereq-rerun-reason" /></label>
        {err ? <p role="alert" className="text-xs text-red-700">{err}</p> : null}
        <div className="flex gap-2"><Button size="sm" disabled={busy || why.trim().length < 3} onClick={() => void allow(u.unitId)}>Allow another PreReq run</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen(null)}>Cancel</Button></div>
        {why.trim().length < 3 ? <p className="text-xs text-foreground-500">Type a reason (at least 3 characters) to allow it.</p> : null}
      </div> : null}
    </li>; })}
  </ul>;
}

/** The date the student picked on the application: shown first, marked when it is in use, else one Use it button. */
function StudentPick({ label, date, inUse, usable, busy, onUse }: { label: string; date?: string; inUse: boolean; usable: boolean; busy: boolean; onUse: () => void }) {
  if (!date) return <p className="text-xs text-foreground-500" data-testid="student-pick-none"><i className="ri-user-line mr-1" aria-hidden="true" />The student did not pick a {label.toLowerCase()} date.</p>;
  return <div className="flex flex-wrap items-center gap-2 rounded-lg border border-background-200 bg-white px-3 py-2" data-testid="student-pick">
    <i className="ri-user-line text-foreground-500" aria-hidden="true" />
    <span className="text-sm text-foreground-700">Student picked <b className="text-foreground-950">{dayLabel(date)}</b> <span className="text-xs text-foreground-500">({label})</span></span>
    {inUse ? <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800"><i className="ri-check-line" aria-hidden="true" />In use</span>
      : usable ? <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={onUse}>Use it</Button>
      : <span className="ml-auto text-xs text-amber-800">Not offered (in the past or not a unit start)</span>}
  </div>;
}

const KIND: Record<string, { label: string; cls: string }> = {
  prereq: { label: "PreReq", cls: "bg-sky-100 text-sky-900" }, waiting: { label: "Waiting", cls: "bg-amber-100 text-amber-900" }, regular: { label: "Regular", cls: "bg-primary-100 text-primary-900" },
};
export function Timeline({ plan }: { plan: Plan }) {
  return <ol className="space-y-1" data-testid="placement-timeline">
    {plan.timeline.map((t, i) => <li key={i} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-lg border border-background-200 px-2.5 py-1.5 text-xs">
      <span className={`rounded px-1.5 py-px text-[10px] font-bold uppercase ${KIND[t.kind]?.cls ?? ""}`}>{KIND[t.kind]?.label ?? t.kind}</span>
      <b className="text-foreground-900">{t.kind === "waiting" ? "Waiting for the PreReq result" : t.code}</b>
      <span className="text-foreground-600">{rangeLabel(t.start, t.end)}</span>
      {t.name ? <span className="basis-full break-words text-foreground-500">{t.name}</span> : null}
      {t.note ? <span className="basis-full break-words text-foreground-600">{t.note}</span> : null}
    </li>)}
  </ol>;
}

/** Step: Units. The first Regular unit start after the PreReq; a later start only. */
export function UnitsStep({ plan, busy, onStart, batchPicker, studentReg, schedule }: { plan: Plan; busy: boolean; onStart: (d: string) => void; batchPicker?: React.ReactNode; studentReg?: string;
  /** SCHEDULE-VIEW: the Regular batch's week and the upcoming units with every class date. */
  schedule?: React.ReactNode }) {
  const r = plan.regular;
  const offered = !!studentReg && r.starts.some((x) => x.date === studentReg);
  return <section className="space-y-2" data-testid="placement-units">
    {batchPicker}
    {/* FIXED-REG-START (owner 2026-12-13: "Still I can see selection of unit which is no good"): no start picker; the first Regular unit is the
        first unit start after the PreReq (or the next unit start), or the student's own pick when it is one of those starts (set by the dialog). */}
    {/* // rule-policy: technical fixed-reg-start 2026-12-13 owner (FIXED-REG-START): the Regular start is shown, not picked; no configurable value. */}
    {r.locked ? <Card tone="warn"><p className="text-xs">The Regular units have already started ({dayLabel(r.current)}): the start unit can&rsquo;t change here. Move single units from the student&rsquo;s timeline.</p></Card>
      : (() => { const at = r.chosen ?? r.first; const s = r.starts.find((x) => x.date === at);
        return <p className="rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-800" data-testid="placement-reg-start">
          First Regular unit: <b className="text-foreground-950">{at ? dayLabel(at) : "no unit start found"}</b>{s?.units ? ` · ${s.units}` : ""}{at && at === studentReg ? " (student's pick)" : ""}</p>; })()}
    {plan.prereq.needed ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-testid="placement-join-note">
      <i className="ri-time-line mr-1" aria-hidden="true" />Joins Regular only after the PreReq result and office use; if late, moves to the next unit start.</p> : null}
    {schedule}
    <details className="rounded-lg border border-background-200 px-2.5 py-1.5" data-testid="placement-timeline-box">
      <summary className="cursor-pointer text-xs font-semibold text-foreground-700">Whole timeline (PreReq, waiting, units)</summary>
      <div className="mt-1.5"><Timeline plan={plan} /></div></details>
  </section>;
}

// ROOM-TRAINER-TIDY (owner 2026-12-13: "assign trainer and room look clutter"): one line per pick (label, the free choices only, a Free tag);
// busy ones and why fold under "Show busy ones" on the card.
// rule-policy: technical room-trainer-tidy 2026-12-13 owner (ROOM-TRAINER-TIDY): layout only; the same picks and checks; no configurable value.
function ResPick({ label, kind, block, value, onPick, busy, testid, showBusy }: { label: string; kind: "room" | "trainer"; block: ResBlock; value: string | null; onPick: (v: string | null) => void; busy: boolean; testid: string; showBusy: boolean }) {
  const list = kind === "room" ? block.rooms : block.trainers;
  const free = (o: ResBlock["rooms"][number]) => o.busy === 0 || o.current;
  const shown = list.filter((o) => free(o) || showBusy || o.id === value);
  const none = kind === "room" ? "No room free" : "No trainer free";
  return <div className="min-w-0">
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2">
      <span className="text-xs font-semibold text-foreground-600">{label}</span>
      <select value={value ?? ""} aria-label={label} disabled={busy || !block.classes} onChange={(e) => onPick(e.target.value || null)} data-testid={testid}
        className="block w-full min-w-0 rounded-lg border border-background-300 bg-white px-2.5 py-2 text-sm font-semibold">
        {!value ? <option value="" disabled>{block.classes ? none : "Chosen when the first class is set"}</option> : null}
        {shown.map((o) => <option key={o.id} value={o.id} disabled={!free(o)}>
          {o.name}{o.current ? " · current" : ""}{kind === "trainer" && !o.courseTrainer ? " · not a course trainer" : kind === "room" && o.seats ? ` · ${o.seats} seats` : ""}{!free(o) ? ` — busy: ${o.reason ?? `${o.busy} classes`}` : ""}</option>)}
      </select>
      {value ? <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-bold text-emerald-800">Free</span>
        : block.classes ? <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">None</span> : <span />}
    </div>
    {!value && block.classes ? <p className="mt-1 pl-[5rem] text-[11px] font-semibold text-amber-800">{none} at these times: pick another start or free one (Bookings, Availability).</p> : null}
    {kind === "trainer" && block.noCourseTrainer ? <p className="mt-1 pl-[5rem] text-[11px] text-amber-800">This course has no trainer yet (Courses › Trainers).</p> : null}
  </div>;
}

// WEEK-VIEW-HERE (owner 2026-12-13: "add weekly view like we did yesterday monday... Vs morning ...."): each batch card shows its week as the
// Mon-Sun x Morning / Afternoon / Evening grid; a box with a class shows its time and the trainer and room picked for it.
// rule-policy: technical week-view-here 2026-12-13 owner (WEEK-VIEW-HERE): display only; no configurable value.
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PARTS = ["Morning", "Afternoon", "Evening"];
const clock12 = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const partOf = (t: string) => { const [h] = t.split(":").map(Number); return h < 12 ? 0 : h < 17 ? 1 : 2; };
type WeekSlot = { weekday: number; start: string; end: string; roomId?: string; trainerId?: string };
function WeekView({ week, trainer, room, testid, block }: { week: WeekSlot[] | undefined; trainer: string | null; room: string | null; testid: string; block?: ResBlock | null }) {
  if (!week?.length) return <p className="text-xs text-foreground-500">Class times are set with the batch.</p>;
  return <div className="overflow-x-auto" data-testid={testid}><table className="w-full min-w-[520px] table-fixed border-separate border-spacing-0.5 text-[11px]">
    <thead><tr><th className="w-16" />{WD.map((d) => <th key={d} className="pb-0.5 text-center font-semibold uppercase text-foreground-500">{d}</th>)}</tr></thead>
    <tbody>{PARTS.map((part, p) => <tr key={part}>
      <th className="pr-1 text-left font-semibold text-foreground-600">{part}</th>
      {WD.map((_d, d) => { const c = week.filter((w) => w.weekday === d + 1 && partOf(w.start) === p);
        return <td key={d} className={`h-14 rounded-md align-top ${c.length ? "border border-emerald-500 bg-emerald-50 p-1" : "bg-background-50"}`}>
          {c.map((w, k) => { const tr = w.trainerId ? dayName(block, "trainers", w.trainerId) : trainer, rm = w.roomId ? dayName(block, "rooms", w.roomId) : room;
            return <div key={k} className="leading-tight"><b className="block text-foreground-900">{clock12(w.start)}–{clock12(w.end)}</b>
            {tr ? <span className="block truncate text-foreground-700" title={tr}>{tr}</span> : <span className="block text-amber-800">No trainer</span>}
            {rm ? <span className="block truncate text-foreground-700" title={rm}>{rm}</span> : <span className="block text-amber-800">No room</span>}</div>; })}</td>; })}
    </tr>)}</tbody></table></div>;
}

/** Step: Room and trainer, one card per batch (PreReq run, Regular batch). Only free ones are listed; busy ones fold away with why. */
export function ResourcesStep({ plan, busy, choices, set, weeks, onDay }: { plan: Plan; busy: boolean; choices: ReturnType<typeof usePlacement>["choices"]; set: ReturnType<typeof usePlacement>["set"];
  weeks?: { regular?: WeekSlot[]; prereq?: WeekSlot[] };
  /** DAY-STAFF-EDIT: change one class day's trainer or room of a new batch. */
  onDay?: (side: "regular" | "prereq", weekday: number, start: string, kind: "trainerId" | "roomId", id: string) => void }) {
  const pre = plan.prereq.resources, reg = plan.regular.resources;
  const missing = resourcesMissing(plan, choices);
  const [showBusy, setShowBusy] = useState(false);
  const busyCount = (b: ResBlock | null | undefined) => (b ? [...b.rooms, ...b.trainers].filter((o) => o.busy > 0 && !o.current).length : 0);
  const nBusy = busyCount(plan.prereq.needed ? pre : null) + busyCount(reg);
  const card = "space-y-2.5 rounded-xl border border-background-200 bg-white p-3";
  // DAY-STAFF (owner 2026-12-13): a new batch's trainer and room were picked per day on its week grid; shown above, changed there (Back).
  // rule-policy: technical day-staff 2026-12-13 owner (DAY-STAFF): wording only; no configurable value.
  // DAY-STAFF-EDIT (owner 2026-12-13: "Make the Room and trainer step editable per day too"): one line per class day with its own trainer and
  // room; only the ones free that day are offered (busy ones shown greyed with why under Show busy ones).
  // rule-policy: technical day-staff-edit 2026-12-13 owner (DAY-STAFF-EDIT): free ones only; the database checks the save; no configurable value.
  const dayRows = (side: "regular" | "prereq", block: ResBlock, week: WeekSlot[] | undefined) => {
    const rows = [...(week ?? [])].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
    // DAY-STAFF-READONLY (owner 2026-12-14: "show good looking screen not editable plz"): the trainer and room of each class day were picked
    // on the week grid; here they are shown, not changed (Back to change them).
    // rule-policy: technical day-staff-readonly 2026-12-14 owner (DAY-STAFF-READONLY): display only; no configurable value.
    const pickOne = (r: WeekSlot, kind: "trainerId" | "roomId", list: DayOpt[]) => {
      const v = r[kind] ?? "";
      const nm = list.find((o) => o.id === v)?.name;
      return <span className={`flex min-w-0 items-center gap-1.5 truncate rounded-lg px-2 py-1.5 text-sm font-semibold ${nm ? "bg-background-50 text-foreground-900" : "bg-red-50 text-red-800"}`} data-testid={`placement-day-${kind === "trainerId" ? "trainer" : "room"}`}>
        <i className={`${kind === "trainerId" ? "ri-user-3-line" : "ri-door-line"} text-foreground-500`} aria-hidden="true" />{nm ?? "Not picked"}</span>;
    };
    return <div className="space-y-1.5" data-testid={`placement-${side}-days`}>
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-500"><span>Day</span><span>Trainer</span><span>Room</span></div>
      {rows.map((r) => { const d = block.days?.find((x) => x.weekday === r.weekday && x.start === r.start);
        return <div key={`${r.weekday}${r.start}`} className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5" data-testid="placement-day-row">
          <span className="text-xs leading-tight"><b className="block text-foreground-900">{WD[r.weekday - 1]}</b><span className="text-foreground-500">{clock12(r.start)}–{clock12(r.end)}</span></span>
          {d ? pickOne(r, "trainerId", d.trainers) : <span className="text-xs text-foreground-500">—</span>}
          {d ? pickOne(r, "roomId", d.rooms) : <span className="text-xs text-foreground-500">—</span>}
        </div>; })}
    </div>;
  };
  return <section className="space-y-3" data-testid="placement-resources">
    {missing ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" data-testid="placement-res-missing">{missing}</p> : null}
    {plan.prereq.needed && pre ? <div className={card}>
      <p className="break-words text-sm font-bold text-foreground-950">PreReq{plan.prereq.new ? " · new batch" : ""} · {rangeLabel(plan.prereq.start, plan.prereq.end)}</p>
      <WeekView week={weeks?.prereq?.length ? weeks.prereq : plan.prereq.week} trainer={nameOf(pre, "trainer", pickOf(choices.preTrainer, pre, "trainer"))} room={nameOf(pre, "room", pickOf(choices.preRoom, pre, "room"))} testid="placement-pre-week" block={pre} />
      {plan.prereq.existing?.students ? <p className="text-[11px] text-foreground-600">Shared with {plan.prereq.existing.students} other student{plan.prereq.existing.students === 1 ? "" : "s"}: a change applies to their classes too.</p> : null}
      {pre.perDay ? dayRows("prereq", pre, weeks?.prereq) : <>
      <ResPick label="Trainer" kind="trainer" block={pre} value={pickOf(choices.preTrainer, pre, "trainer")} onPick={(v) => set({ preTrainer: v })} busy={busy} testid="placement-pre-trainer" showBusy={showBusy} />
      <ResPick label="Room" kind="room" block={pre} value={pickOf(choices.preRoom, pre, "room")} onPick={(v) => set({ preRoom: v })} busy={busy} testid="placement-pre-room" showBusy={showBusy} /></>}
    </div> : null}
    <div className={card}>
      <p className="break-words text-sm font-bold text-foreground-950">{plan.calendar === "voe" ? "VoE" : "CoE"} Regular{plan.regular.new ? " · new batch" : ` · ${plan.regular.batch}`} · from {dayLabel(plan.regular.chosen)}</p>
      <WeekView week={weeks?.regular} trainer={nameOf(reg, "trainer", pickOf(choices.regTrainer, reg, "trainer"))} room={nameOf(reg, "room", pickOf(choices.regRoom, reg, "room"))} testid="placement-reg-week" block={reg} />
      {reg.perDay ? dayRows("regular", reg, weeks?.regular) : <>
      <ResPick label="Trainer" kind="trainer" block={reg} value={pickOf(choices.regTrainer, reg, "trainer")} onPick={(v) => set({ regTrainer: v })} busy={busy} testid="placement-reg-trainer" showBusy={showBusy} />
      <ResPick label="Room" kind="room" block={reg} value={pickOf(choices.regRoom, reg, "room")} onPick={(v) => set({ regRoom: v })} busy={busy} testid="placement-reg-room" showBusy={showBusy} /></>}
      {plan.regular.new && !reg.perDay ? <p className="text-[11px] text-foreground-500">{reg.grid ? "Free in every picked box for 12 weeks. " : ""}The batch keeps this trainer and room for all its units; practical classes use the course&rsquo;s practical rooms.</p> : null}
    </div>
    {nBusy ? <button type="button" onClick={() => setShowBusy((v) => !v)} className="text-xs font-semibold text-primary-700 hover:underline" data-testid="placement-show-busy">
      {showBusy ? "Hide busy ones" : `Show busy ones (${nBusy}) and why`}</button> : null}
  </section>;
}

/** DAY-STAFF-EDIT: a day's trainer / room name from the day choices, else the block. */
const dayName = (block: ResBlock | null | undefined, kind: "trainers" | "rooms", id: string) =>
  block?.days?.flatMap((d) => d[kind]).find((o) => o.id === id)?.name ?? nameOf(block, kind === "rooms" ? "room" : "trainer", id);
const nameOf = (block: ResBlock | null | undefined, kind: "room" | "trainer", id: string | null) =>
  !id ? null : ((kind === "room" ? block?.rooms : block?.trainers) ?? []).find((o) => o.id === id)?.name ?? null;

/** PREREQ-BACKUP-HOURS (owner 2026-12-14): the run's scheduled hours (its weekly times, after holidays) and the backup classes that make up the rest. */
// rule-policy: technical prereq-backup-hours 2026-12-14 owner (PREREQ-BACKUP-HOURS): real run hours on Confirm; display only, no configurable value.
function PrereqRunHoursLine({ run }: { run: PrereqRunHours }) {
  const total = Number(run.planned) + Number(run.backup), ok = total >= Number(run.need);
  // rule-policy: technical prereq-backup-hours 2026-12-14 owner (PREREQ-BACKUP-HOURS): amber when the run's classes and backups fall short; display only, no configurable value.
  return <span className={`block text-xs ${ok ? "text-foreground-600" : "font-semibold text-amber-800"}`} data-testid="confirm-prereq-hours">
    {Number(run.planned)} h of classes{Number(run.backup) ? ` + ${Number(run.backup)} h backup = ${total} h` : ""} of {Number(run.need)} h needed
    {run.units.filter((u) => Number(u.backup) || Number(u.planned) < Number(u.need)).map((u) => ` · ${u.code} ${Number(u.planned)} h${Number(u.backup) ? ` + ${Number(u.backup)} h backup` : ""} of ${Number(u.need)} h`).join("")}</span>;
}

/** Step: Confirm. One summary of what Save does. */
export function ConfirmStep({ plan, choices, courseLabel, reason, setReason, needReason, prereqRun, studentId, joinOnly }: { plan: Plan; choices: ReturnType<typeof usePlacement>["choices"]; courseLabel: string; studentId?: string;
  /** JOIN-ONLY (owner 2026-12-15): joining existing batches shows only what is joined (no room / trainer rows). */ joinOnly?: boolean;
  reason: string; setReason: (v: string) => void; needReason?: boolean;
  /** PREREQ-BACKUP-HOURS: the run's real hours from the trial run (classes after holidays + backup classes). */
  prereqRun?: PrereqRunHours | null }) {
  const pre = plan.prereq, reg = plan.regular;
  // PREREQ-RUN-HOURS (owner FIX-PACK 2026-12-14: "Confirm: show the run's real scheduled hours and the backups that make up the total"): a run
  // already laid (the student's own run, or one joined without a trial run) shows its laid class and backup hours.
  // rule-policy: technical prereq-run-hours 2026-12-14 owner (FIX-PACK 2026-12-14): read only; no configurable value.
  const runIds = [...new Set([...(pre.existing?.unitBatchIds ?? []), ...pre.run.map((u) => u.id ?? "")].filter(Boolean))].sort().join(",");
  const [laid, setLaid] = useState<PrereqRunHours | null>(null);
  useEffect(() => {
    if (prereqRun || !runIds) { setLaid(null); return; }
    let live = true;
    void supabase.rpc("prereq_run_hours", { p_unit_batches: runIds.split(",") }).then(({ data, error }) => { if (live) setLaid(error ? null : (data as PrereqRunHours | null)); });
    return () => { live = false; };
  }, [prereqRun, runIds]);
  const runHours = prereqRun ?? laid;
  const preRoom = nameOf(pre.resources, "room", pickOf(choices.preRoom, pre.resources, "room")), preTr = nameOf(pre.resources, "trainer", pickOf(choices.preTrainer, pre.resources, "trainer"));
  // DAY-STAFF: per day, as picked on the week grid
  const perDay = (_b: ResBlock) => "Its own trainer and room on each class day (as set in Room and trainer)";
  const regRoom = nameOf(reg.resources, "room", pickOf(choices.regRoom, reg.resources, "room")), regTr = nameOf(reg.resources, "trainer", pickOf(choices.regTrainer, reg.resources, "trainer"));
  const row = (k: string, v: React.ReactNode) => <div className="flex flex-wrap gap-x-2 border-t border-background-200 py-1.5 first:border-t-0"><dt className="w-28 shrink-0 text-xs font-semibold text-foreground-500">{k}</dt><dd className="min-w-0 flex-1 break-words text-sm text-foreground-900">{v}</dd></div>;
  return <section className="space-y-3" data-testid="placement-confirm">
    <dl className="rounded-xl border border-background-200 px-3 py-1">
      {row("Course", courseLabel)}
      {/* // rule-policy: technical prereq-backup-hours 2026-12-14 owner (PREREQ-BACKUP-HOURS): the run's real hours replace the plan's; display only, no configurable value. */}
      {row("PreReq", pre.needed ? <>{prereqLine(runHours ? { ...pre, hours: runHours.planned } : pre)}{runHours ? <PrereqRunHoursLine run={runHours} /> : null}<span className="block text-xs text-foreground-600">{pre.existing ? `Joins the existing run${pre.existing.students ? ` (${pre.existing.students} other student${pre.existing.students === 1 ? "" : "s"})` : ""}` : "A new run is made"}{pre.current ? " · unchanged" : ""}</span></> : pre.units.length ? (pre.units.some((u) => u.state === "pending") ? <>Result pending (kept in the student's run){runHours ? <PrereqRunHoursLine run={runHours} /> : null}</> : "Done") : "None for this course")}
      {pre.units.length ? <div className="py-1.5"><PrereqUnitStates plan={plan} studentId={studentId} /></div> : null}
      {pre.needed && !joinOnly ? row("PreReq room / trainer", pre.resources?.perDay ? perDay(pre.resources) : `${preRoom ?? "No room free (Needs attention)"} · ${preTr ?? "No trainer free (Needs attention)"}`) : null}
      {row("Regular", <>{reg.new ? "New batch, made with this student" : reg.batch} · first unit {dayLabel(reg.chosen)}{pre.needed ? <span className="block text-xs text-foreground-600">Joins Regular only after the PreReq result and office use; if late, moves to the next unit start.</span> : null}</>)}
      {joinOnly ? null : row("Regular room / trainer", reg.resources?.perDay ? perDay(reg.resources) : `${regRoom ?? "No room free (Needs attention)"} · ${regTr ?? "No trainer free (Needs attention)"}`)}
    </dl>
    <Warnings list={plan.warnings} />
    <label className="block text-xs font-semibold text-foreground-700">Reason / note{needReason ? "" : " (optional)"}, kept in the log
      <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="mt-1 block w-full rounded-lg border border-background-300 px-3 py-2 text-sm font-normal" data-testid="placement-reason" /></label>
  </section>;
}

/** PLACEMENT-DIALOG: reopened from the student's Qualification: change the PreReq dates, the start unit, the room or the trainer (same checks). */
export function PlacementChangeDialog({ enrolmentId, onClose, onDone }: { enrolmentId: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [ctx, setCtx] = useState<{ groupId: string; studentId: string; course: string } | null>(null);
  const [ctxError, setCtxError] = useState("");
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data: e } = await supabase.from("intake_enrolments").select("student_id, course_id, home_cohort_id").eq("id", enrolmentId).maybeSingle();
      const row = e as { student_id: string; course_id: string; home_cohort_id: string | null } | null;
      if (!row?.home_cohort_id) { if (live) setCtxError("This Qualification is not in an intake yet: use Add to batch on the Students list."); return; }
      const { data: b } = await supabase.from("intake_batches").select("group_id, parallel_of").eq("id", row.home_cohort_id).maybeSingle();
      let group = (b as { group_id: string | null; parallel_of: string | null } | null)?.group_id ?? null;
      const par = (b as { parallel_of: string | null } | null)?.parallel_of ?? null;
      if (!group && par) group = ((await supabase.from("intake_batches").select("group_id").eq("id", par).maybeSingle()).data as { group_id: string | null } | null)?.group_id ?? null;
      const { data: c } = await supabase.from("cms_courses").select("code, name").eq("id", row.course_id).maybeSingle();
      if (!live) return;
      if (!group) { setCtxError("The student's batch is not in an intake."); return; }
      const cc = c as { code: string; name: string } | null;
      setCtx({ groupId: group, studentId: row.student_id, course: cc ? `${cc.code} · ${cc.name}` : row.course_id });
    })();
    return () => { live = false; };
  }, [enrolmentId]);
  const pl = usePlacement(ctx?.groupId ?? null, ctx?.studentId ?? "");
  const steps = stepsFor(pl.plan, false);
  const [at, setAt] = useState<StepKey>("prereq");
  useEffect(() => { if (pl.plan && !steps.some((s) => s.key === at)) setAt(steps[0].key); }, [pl.plan, steps, at]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const idx = steps.findIndex((s) => s.key === at);
  const plan = pl.plan;
  const save = async () => {
    if (!reason.trim()) { setError("Give a reason for the change."); return; }
    setBusy(true); setError("");
    const r = await pl.save(reason.trim());
    setBusy(false);
    if ("error" in r) { setError(r.error ?? ""); return; }
    const w = r.data.warnings?.length ? ` ${r.data.warnings.join(" ")}` : "";
    onDone(`Placement changed${r.data.moved ? `: PreReq moved (${r.data.moved} unit${r.data.moved === 1 ? "" : "s"})` : ""}. First Regular unit ${dayLabel(r.data.regularStart)}.${w}`);
  };
  return <Modal open title="Change placement" width="max-w-xl" closable={!busy} onClose={() => { if (!busy) onClose(); }}
    footer={<div className="flex flex-wrap items-center justify-between gap-2">
      <Button variant="outline" disabled={busy} onClick={() => (idx > 0 ? setAt(steps[idx - 1].key) : onClose())}>{idx > 0 ? "Back" : "Cancel"}</Button>
      {at === "confirm" ? <Button disabled={busy || !plan || pl.loading || plan.prereq.clash} onClick={() => void save()} data-testid="placement-save">{busy ? "Saving…" : "Save changes"}</Button>
        : <Button disabled={!plan || pl.loading || (at === "prereq" && !!plan?.prereq.clash)} onClick={() => setAt(steps[idx + 1].key)}>Next</Button>}
    </div>}>
    <div className="space-y-3 text-sm" data-testid="placement-change">
      {ctxError ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{ctxError}</p> : null}
      {ctx ? <p className="break-words text-xs text-foreground-600"><b className="text-foreground-900">{ctx.course}</b>{plan ? ` · ${plan.calendar === "coe" ? "CoE" : "VoE"}` : ""}</p> : null}
      {plan ? <StepPills steps={steps} at={at} plan={plan} onPick={setAt} /> : null}
      {pl.loading && !plan ? <LoadingState variant="spinner" label="Working out the placement" /> : null}
      {pl.error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{pl.error}</p> : null}
      {plan && at === "prereq" ? <PrereqStep plan={plan} studentId={ctx?.studentId} /> : null}
      {plan && at === "units" ? <UnitsStep plan={plan} busy={busy || pl.loading} onStart={(d) => pl.set({ regularStart: d })} /> : null}
      {plan && at === "resources" ? <ResourcesStep plan={plan} busy={busy || pl.loading} choices={pl.choices} set={pl.set} /> : null}
      {plan && at === "confirm" ? <ConfirmStep plan={plan} choices={pl.choices} courseLabel={ctx?.course ?? ""} reason={reason} setReason={setReason} needReason studentId={ctx?.studentId} /> : null}
      {pl.loading && plan ? <p className="text-xs text-foreground-500">Working it out again…</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

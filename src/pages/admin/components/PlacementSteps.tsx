// PLACEMENT-DIALOG (owner 2026-12-09): the steps of the student "Add to batch" placement (course, PreReq, units, room and trainer, confirm),
// shared by Enrol in batch / Add to batch (a new placement) and Change placement (reopened from the student's Qualification). Phone-friendly:
// every row wraps, nothing is cut off.
import { useEffect, useState } from "react";
import { Modal, Button } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { dayLabel, pickOf, prereqLine, resourcesMissing, rangeLabel, stepsFor, usePlacement, weekLabel, type DayOpt, type Plan, type ResBlock, type StepKey } from "@/pages/admin/lib/placement";

export function StepPills({ steps, at, plan, onPick }: { steps: { key: StepKey; label: string }[]; at: StepKey; plan: Plan | null; onPick: (k: StepKey) => void }) {
  const idx = steps.findIndex((s) => s.key === at);
  return <ol className="flex flex-wrap items-center gap-1.5" data-testid="placement-steps">
    {steps.map((s, i) => <li key={s.key}>
      <button type="button" onClick={() => i <= idx && onPick(s.key)} disabled={i > idx}
        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${s.key === at ? "border-primary-500 bg-primary-600 text-white" : i < idx ? "border-primary-200 bg-primary-50 text-primary-800" : "border-background-300 bg-white text-foreground-500"}`}>
        <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${s.key === at ? "bg-white text-primary-700" : "bg-background-200 text-foreground-700"}`}>{i + 1}</span>{s.label}</button>
    </li>)}
    {plan && !plan.prereq.needed && plan.prereq.units.length ? <li><span className="flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800" data-testid="placement-prereq-done">
      <i className="ri-check-line" aria-hidden="true" />PreReq done</span></li> : null}
  </ol>;
}

const Card = ({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "info" | "warn" | "ok" }) =>
  <div className={`rounded-xl border p-3 ${tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-950" : tone === "ok" ? "border-green-200 bg-green-50 text-green-900" : tone === "info" ? "border-primary-200 bg-primary-50" : "border-background-200 bg-background-50"}`}>{children}</div>;
export const Warnings = ({ list }: { list: string[] }) => list.length ? <div className="space-y-1" role="status">{list.map((w, i) =>
  <p key={i} className="break-words rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"><i className="ri-error-warning-line mr-1 text-amber-600" aria-hidden="true" />{w}</p>)}</div> : null;

/** Step: PreReq. One proposed run (or the run the student is in); Change dates picks any start, the end is worked out. */
export function PrereqStep({ plan, busy, onStart, studentPre, runs, week }: { plan: Plan; busy: boolean; onStart: (d: string | null) => void; studentPre?: string;
  /** PREREQ-LIKE-REGULAR: a new PreReq batch's week picked on its grid (shown instead of the plan's nominal week). */
  week?: { weekday: number; start: string; end: string }[];
  /** PREREQ-WEEK-BEFORE (owner 2026-12-09: "only allow the week before a unit start; show the upcoming 3 unit dates"): the planned PreReq runs, each ending before a unit start. */
  runs?: { date: string; end?: string | null; units?: string | null; target?: string | null }[] }) {
  const p = plan.prereq;
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(p.start ?? plan.today);
  useEffect(() => { setDate(p.start ?? plan.today); }, [p.start, plan.today]);
  // PICKED-CLEAR (owner 2026-12-09: "allow admin to see what the student picked and change it; clear UI, no clutter"): the student's date on
  // top (in use, or Use it), the run below with one source tag, Change dates to pick another.
  const usingStudent = !!studentPre && p.start === studentPre;
  // The next 3 planned runs (one per upcoming unit start) from today.
  const choices = (runs ?? []).filter((x) => x.date >= plan.today).slice(0, 3);
  return <section className="space-y-2" data-testid="placement-prereq">
    <StudentPick label="PreReq start" date={studentPre} inUse={usingStudent} usable={!!studentPre && studentPre >= plan.today && (!runs || choices.some((x) => x.date === studentPre))} busy={busy} onUse={() => studentPre && onStart(studentPre)} />
    <Card tone="info">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">PreReq run · <span className="normal-case tracking-normal">{p.current ? "current" : usingStudent ? "the student's date" : p.custom ? "your date" : "proposed"}</span></p>
      <p className="mt-1 break-words text-sm font-semibold text-foreground-950" data-testid="placement-prereq-line">{prereqLine(week?.length ? { ...p, week } : p)}</p>
      {p.run.length > 1 ? <ul className="mt-1 space-y-0.5 text-xs text-foreground-700">{p.run.map((u) => <li key={u.unitId} className="break-words"><b>{u.code}</b> · {rangeLabel(u.start, u.end)}{u.hours ? ` · ${u.hours} h` : ""}{u.days ? ` · ${u.days} class days` : ""}</li>)}</ul> : null}
      <p className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
        {p.existing ? <span className="rounded-full bg-green-100 px-2 py-0.5 font-semibold text-green-800" data-testid="placement-prereq-join">
          {/* // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): a run with the same dates is joined; wording only, no configurable value. */}
          {p.existing.students ? `Joins the existing run · ${p.existing.students} other student${p.existing.students === 1 ? "" : "s"}` : "Joins the existing run"}</span>
          : <span className="rounded-full bg-background-200 px-2 py-0.5 font-semibold text-foreground-800">New run, made on Save</span>}
        {p.target ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-foreground-800">Ends before the unit start of {dayLabel(p.target)}{plan.buffer ? ` (less ${plan.buffer} days)` : ""}</span> : null}
        {p.weekHours ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-foreground-800">{p.weekHours} class hours a week</span> : null}
      </p>
    </Card>
    <Warnings list={plan.warnings} />
    {runs ? <fieldset className="space-y-1.5" data-testid="placement-prereq-choices">
      <legend className="text-xs font-semibold text-foreground-700">Pick the PreReq run: each ends the week before a unit start</legend>
      {choices.map((x) => { const on = p.start === x.date; return <label key={x.date} className={"flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border px-3 py-2 text-sm " + (on ? "border-primary-500 bg-primary-50" : "border-background-200 hover:bg-background-50")}>
        <input type="radio" name="prereq-run" checked={on} disabled={busy} onChange={() => onStart(x.date)} className="accent-primary-600" />
        <b className="text-foreground-950">{rangeLabel(x.date, x.end ?? x.date)}</b>
        {x.target ? <span className="text-xs text-foreground-600">→ unit starts {dayLabel(x.target)}</span> : null}
        {x.date === studentPre ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold text-foreground-700">student&rsquo;s pick</span> : null}
      </label>; })}
      {!choices.length ? <p className="text-xs text-amber-800">No PreReq run is planned before the next unit starts.</p> : null}
      {p.custom && !choices.some((x) => x.date === p.start) ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => onStart(null)}>{p.hasCurrent ? "Keep the current run" : "Use the proposed run"}</Button> : null}
    </fieldset> : editing ? <div className="flex flex-wrap items-end gap-2 rounded-lg border border-background-200 p-2.5">
      <label className="text-xs font-semibold text-foreground-700">PreReq starts on
        <input type="date" min={plan.today} value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} className="mt-1 block rounded-lg border border-background-300 px-2 py-1.5 text-sm" /></label>
      <Button size="sm" disabled={busy || !date || date < plan.today} onClick={() => { onStart(date); setEditing(false); }}>Work out the end</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
    </div> : <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" icon="ri-calendar-event-line" disabled={busy} onClick={() => setEditing(true)} data-testid="placement-change-dates">Change dates</Button>
      {p.custom ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => onStart(null)}>{p.hasCurrent ? "Keep the current run" : "Use the proposed run"}</Button> : null}
    </div>}
    {p.units.some((u) => u.done) ? <p className="text-xs text-foreground-600">Already finished: {p.units.filter((u) => u.done).map((u) => u.code).join(", ")} (not booked again).</p> : null}
  </section>;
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
export function UnitsStep({ plan, busy, onStart, batchPicker, studentReg }: { plan: Plan; busy: boolean; onStart: (d: string) => void; batchPicker?: React.ReactNode; studentReg?: string }) {
  const r = plan.regular;
  const offered = !!studentReg && r.starts.some((x) => x.date === studentReg);
  return <section className="space-y-2" data-testid="placement-units">
    {!r.locked ? <StudentPick label="Regular start" date={studentReg} inUse={!!studentReg && r.chosen === studentReg} usable={offered} busy={busy} onUse={() => studentReg && onStart(studentReg)} /> : null}
    {batchPicker}
    {r.locked ? <Card tone="warn"><p className="text-xs">The Regular units have already started ({dayLabel(r.current)}): the start unit can&rsquo;t change here. Move single units from the student&rsquo;s timeline.</p></Card>
      : <div>
        <label className="text-xs font-semibold text-foreground-700" htmlFor="placement-reg-start">First Regular unit starts on</label>
        <select id="placement-reg-start" value={r.chosen ?? ""} disabled={busy || !r.starts.length} onChange={(e) => onStart(e.target.value)}
          className="mt-1 block w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm" data-testid="placement-reg-start">
          {r.starts.map((s) => <option key={s.date} value={s.date}>{dayLabel(s.date)}{s.units ? ` · ${s.units}` : ""}{s.date === studentReg ? " · student's pick" : ""}</option>)}
        </select>
        <p className="mt-1 text-[11px] text-foreground-500">{plan.prereq.needed ? `${dayLabel(r.first)} is the first unit start after the PreReq ends; you may pick a later start, never an earlier one or mid-unit.` : `${dayLabel(r.first)} is the next unit start; you may pick a later start, never mid-unit.`}</p>
      </div>}
    {plan.prereq.needed ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-testid="placement-join-note">
      <i className="ri-time-line mr-1" aria-hidden="true" />Joins Regular only after the PreReq result and office use; if late, moves to the next unit start.</p> : null}
    <h4 className="pt-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">Timeline</h4>
    <Timeline plan={plan} />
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
    const pickOne = (r: WeekSlot, kind: "trainerId" | "roomId", list: DayOpt[]) => {
      const v = r[kind] ?? "";
      const shown = list.filter((o) => o.free || o.id === v || showBusy);
      return <select value={v} aria-label={`${WD[r.weekday - 1]} ${kind === "trainerId" ? "trainer" : "room"}`} disabled={busy || !onDay} data-testid={`placement-day-${kind === "trainerId" ? "trainer" : "room"}`}
        onChange={(e) => e.target.value && onDay?.(side, r.weekday, r.start, kind, e.target.value)}
        className="block w-full min-w-0 rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm font-semibold">
        {!v ? <option value="" disabled>Pick</option> : null}
        {shown.map((o) => <option key={o.id} value={o.id} disabled={!o.free && o.id !== v}>{o.name}{!o.free ? ` — busy: ${o.why ?? "busy"}` : ""}</option>)}
      </select>;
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

/** Step: Confirm. One summary of what Save does. */
export function ConfirmStep({ plan, choices, courseLabel, reason, setReason, needReason }: { plan: Plan; choices: ReturnType<typeof usePlacement>["choices"]; courseLabel: string;
  reason: string; setReason: (v: string) => void; needReason?: boolean }) {
  const pre = plan.prereq, reg = plan.regular;
  const preRoom = nameOf(pre.resources, "room", pickOf(choices.preRoom, pre.resources, "room")), preTr = nameOf(pre.resources, "trainer", pickOf(choices.preTrainer, pre.resources, "trainer"));
  // DAY-STAFF: per day, as picked on the week grid
  const perDay = (_b: ResBlock) => "Its own trainer and room on each class day (as set in Room and trainer)";
  const regRoom = nameOf(reg.resources, "room", pickOf(choices.regRoom, reg.resources, "room")), regTr = nameOf(reg.resources, "trainer", pickOf(choices.regTrainer, reg.resources, "trainer"));
  const row = (k: string, v: React.ReactNode) => <div className="flex flex-wrap gap-x-2 border-t border-background-200 py-1.5 first:border-t-0"><dt className="w-28 shrink-0 text-xs font-semibold text-foreground-500">{k}</dt><dd className="min-w-0 flex-1 break-words text-sm text-foreground-900">{v}</dd></div>;
  return <section className="space-y-3" data-testid="placement-confirm">
    <dl className="rounded-xl border border-background-200 px-3 py-1">
      {row("Course", courseLabel)}
      {row("PreReq", pre.needed ? <>{prereqLine(pre)}<span className="block text-xs text-foreground-600">{pre.existing ? `Joins the existing run${pre.existing.students ? ` (${pre.existing.students} other student${pre.existing.students === 1 ? "" : "s"})` : ""}` : "A new run is made"}{pre.current ? " · unchanged" : ""}</span></> : pre.units.length ? "Done" : "None for this course")}
      {pre.needed ? row("PreReq room / trainer", pre.resources?.perDay ? perDay(pre.resources) : `${preRoom ?? "No room free (Needs attention)"} · ${preTr ?? "No trainer free (Needs attention)"}`) : null}
      {row("Regular", <>{reg.new ? "New batch, made with this student" : reg.batch} · first unit {dayLabel(reg.chosen)}{pre.needed ? <span className="block text-xs text-foreground-600">Joins Regular only after the PreReq result and office use; if late, moves to the next unit start.</span> : null}</>)}
      {row("Regular room / trainer", reg.resources?.perDay ? perDay(reg.resources) : `${regRoom ?? "No room free (Needs attention)"} · ${regTr ?? "No trainer free (Needs attention)"}`)}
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
      {plan && at === "prereq" ? <PrereqStep plan={plan} busy={busy || pl.loading} onStart={(d) => pl.set({ prereqStart: d })} /> : null}
      {plan && at === "units" ? <UnitsStep plan={plan} busy={busy || pl.loading} onStart={(d) => pl.set({ regularStart: d })} /> : null}
      {plan && at === "resources" ? <ResourcesStep plan={plan} busy={busy || pl.loading} choices={pl.choices} set={pl.set} /> : null}
      {plan && at === "confirm" ? <ConfirmStep plan={plan} choices={pl.choices} courseLabel={ctx?.course ?? ""} reason={reason} setReason={setReason} needReason /> : null}
      {pl.loading && plan ? <p className="text-xs text-foreground-500">Working it out again…</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

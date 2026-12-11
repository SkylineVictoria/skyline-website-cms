// PLACEMENT-DIALOG (owner 2026-12-09): the steps of the student "Add to batch" placement (course, PreReq, units, room and trainer, confirm),
// shared by Enrol in batch / Add to batch (a new placement) and Change placement (reopened from the student's Qualification). Phone-friendly:
// every row wraps, nothing is cut off.
import { useEffect, useState } from "react";
import { Modal, Button } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { dayLabel, fixedBlock, pickOf, shownStep, prereqLine, resourcesMissing, rangeLabel, stepsFor, usePlacement, weekLabel, type Plan, type ResBlock, type StepKey } from "@/pages/admin/lib/placement";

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
export function PrereqStep({ plan, busy, onStart, studentPre, runs }: { plan: Plan; busy: boolean; onStart: (d: string | null) => void; studentPre?: string;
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
      <p className="mt-1 break-words text-sm font-semibold text-foreground-950" data-testid="placement-prereq-line">{prereqLine(p)}</p>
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

function ResPick({ label, kind, block, value, onPick, busy, testid }: { label: string; kind: "room" | "trainer"; block: ResBlock; value: string | null; onPick: (v: string | null) => void; busy: boolean; testid: string }) {
  const list = kind === "room" ? block.rooms : block.trainers;
  const none = kind === "room" ? "No room free – will show in Needs attention" : "No trainer free – will show in Needs attention";
  return <div className="min-w-0">
    <label className="text-xs font-semibold text-foreground-700">{label}
      <select value={value ?? ""} disabled={busy || !block.classes} onChange={(e) => onPick(e.target.value || null)} data-testid={testid}
        className="mt-1 block w-full rounded-lg border border-background-300 bg-white px-2.5 py-2 text-sm font-normal">
        {!value ? <option value="" disabled>{block.classes ? none : "Chosen when the first class is set"}</option> : null}
        {list.map((o) => <option key={o.id} value={o.id} disabled={o.busy > 0 && !o.current}>
          {o.name}{o.current ? " · current" : ""}{kind === "trainer" && o.courseTrainer ? "" : kind === "trainer" ? " · not a course trainer" : o.seats ? ` · ${o.seats} seats` : ""}{o.busy > 0 && !o.current ? ` — busy: ${o.reason ?? `${o.busy} classes`}` : ""}</option>)}
      </select></label>
    {value ? <p className="mt-1 break-words text-[11px] text-foreground-600 sm:hidden" data-testid={`${testid}-full`}>{list.find((o) => o.id === value)?.name}</p> : null}
    {!value && block.classes ? <p className="mt-1 text-[11px] font-semibold text-amber-800"><i className="ri-error-warning-line mr-1" aria-hidden="true" />{none}</p> : null}
    {kind === "trainer" && block.noCourseTrainer ? <p className="mt-1 text-[11px] text-amber-800">This course has no trainer yet (Staff › a staff member › Courses they teach).</p> : null}
  </div>;
}

/** BATCH-RESOURCES-FIXED: the batch's own room and trainer, shown (not changed) when a student is added. */
function FixedRes({ block, testid }: { block: ResBlock; testid: string }) {
  const room = block.rooms.find((o) => o.id === block.currentRoom)?.name ?? "Room set";
  const trainer = block.trainers.find((o) => o.id === block.currentTrainer)?.name ?? "Trainer set";
  return <div className="flex flex-wrap items-center gap-1.5 text-sm" data-testid={testid}>
    <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-medium ring-1 ring-background-200"><i className="ri-door-open-line text-foreground-500" aria-hidden="true" />{room}</span>
    <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-medium ring-1 ring-background-200"><i className="ri-user-star-line text-foreground-500" aria-hidden="true" />{trainer}</span>
    <span className="text-[11px] text-foreground-500"><i className="ri-lock-line mr-0.5" aria-hidden="true" />Set for this batch; the student joins it as it is</span>
  </div>;
}

/** Step: Room and trainer, for the PreReq run and the Regular batch separately. Only free ones can be picked; busy ones show why. */
export function ResourcesStep({ plan, busy, choices, set }: { plan: Plan; busy: boolean; choices: ReturnType<typeof usePlacement>["choices"]; set: ReturnType<typeof usePlacement>["set"] }) {
  const pre = plan.prereq.resources, reg = plan.regular.resources;
  const missing = resourcesMissing(plan, choices);
  return <section className="space-y-3" data-testid="placement-resources">
    <p className="text-xs text-foreground-600">A free room and trainer are picked from their availability; change them if you want.</p>
    {missing ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" data-testid="placement-res-missing">{missing}</p> : null}
    {plan.prereq.needed && pre ? <Card>
      <p className="mb-1.5 break-words text-sm font-semibold text-foreground-900">PreReq run · {rangeLabel(plan.prereq.start, plan.prereq.end)}</p>
      {plan.prereq.existing?.students ? <p className="mb-1.5 text-[11px] text-foreground-600">Shared with {plan.prereq.existing.students} other student{plan.prereq.existing.students === 1 ? "" : "s"}: a change applies to their classes too.</p> : null}
      {fixedBlock(pre) ? <FixedRes block={pre} testid="placement-pre-fixed" /> : <div className="grid gap-2 sm:grid-cols-2">
        <ResPick label="Room" kind="room" block={pre} value={pickOf(choices.preRoom, pre, "room")} onPick={(v) => set({ preRoom: v })} busy={busy} testid="placement-pre-room" />
        <ResPick label="Trainer" kind="trainer" block={pre} value={pickOf(choices.preTrainer, pre, "trainer")} onPick={(v) => set({ preTrainer: v })} busy={busy} testid="placement-pre-trainer" />
      </div>}
      <p className="mt-1.5 text-[11px] text-foreground-500">Booked for exactly the run&rsquo;s weeks ({pre.classes} class{pre.classes === 1 ? "" : "es"} checked).</p>
    </Card> : null}
    <Card>
      <p className="mb-1.5 break-words text-sm font-semibold text-foreground-900">Regular batch · {plan.regular.batch} · from {dayLabel(plan.regular.chosen)}</p>
      {fixedBlock(reg) ? <FixedRes block={reg} testid="placement-reg-fixed" /> : <>
        <div className="grid gap-2 sm:grid-cols-2">
          <ResPick label="Room" kind="room" block={reg} value={pickOf(choices.regRoom, reg, "room")} onPick={(v) => set({ regRoom: v })} busy={busy} testid="placement-reg-room" />
          <ResPick label="Trainer" kind="trainer" block={reg} value={pickOf(choices.regTrainer, reg, "trainer")} onPick={(v) => set({ regTrainer: v })} busy={busy} testid="placement-reg-trainer" />
        </div>
        <p className="mt-1.5 text-[11px] text-foreground-500">The first time sets the batch&rsquo;s room and trainer; after that every student joins with them.</p></>}
    </Card>
  </section>;
}

const nameOf = (block: ResBlock | null | undefined, kind: "room" | "trainer", id: string | null) =>
  !id ? null : ((kind === "room" ? block?.rooms : block?.trainers) ?? []).find((o) => o.id === id)?.name ?? null;

/** Step: Confirm. One summary of what Save does. */
export function ConfirmStep({ plan, choices, courseLabel, reason, setReason, needReason }: { plan: Plan; choices: ReturnType<typeof usePlacement>["choices"]; courseLabel: string;
  reason: string; setReason: (v: string) => void; needReason?: boolean }) {
  const pre = plan.prereq, reg = plan.regular;
  const preRoom = nameOf(pre.resources, "room", pickOf(choices.preRoom, pre.resources, "room")), preTr = nameOf(pre.resources, "trainer", pickOf(choices.preTrainer, pre.resources, "trainer"));
  const regRoom = nameOf(reg.resources, "room", pickOf(choices.regRoom, reg.resources, "room")), regTr = nameOf(reg.resources, "trainer", pickOf(choices.regTrainer, reg.resources, "trainer"));
  const row = (k: string, v: React.ReactNode) => <div className="flex flex-wrap gap-x-2 border-t border-background-200 py-1.5 first:border-t-0"><dt className="w-28 shrink-0 text-xs font-semibold text-foreground-500">{k}</dt><dd className="min-w-0 flex-1 break-words text-sm text-foreground-900">{v}</dd></div>;
  return <section className="space-y-3" data-testid="placement-confirm">
    <dl className="rounded-xl border border-background-200 px-3 py-1">
      {row("Course", courseLabel)}
      {row("PreReq", pre.needed ? <>{prereqLine(pre)}<span className="block text-xs text-foreground-600">{pre.existing ? `Joins the existing run${pre.existing.students ? ` (${pre.existing.students} other student${pre.existing.students === 1 ? "" : "s"})` : ""}` : "A new run is made"}{pre.current ? " · unchanged" : ""}</span></> : pre.units.length ? "Done" : "None for this course")}
      {pre.needed ? row("PreReq room / trainer", <>{`${preRoom ?? "No room free (Needs attention)"} · ${preTr ?? "No trainer free (Needs attention)"}`}{fixedBlock(pre.resources) ? <span className="block text-xs text-foreground-600">Set for this run; the student joins it as it is</span> : null}</>) : null}
      {row("Regular", <>{reg.batch} · first unit {dayLabel(reg.chosen)}{pre.needed ? <span className="block text-xs text-foreground-600">Joins Regular only after the PreReq result and office use; if late, moves to the next unit start.</span> : null}</>)}
      {row("Regular room / trainer", <>{`${regRoom ?? "No room free (Needs attention)"} · ${regTr ?? "No trainer free (Needs attention)"}`}{fixedBlock(reg.resources) ? <span className="block text-xs text-foreground-600" data-testid="placement-confirm-fixed">Set for this batch; the student joins it as it is</span> : null}</>)}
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
  useEffect(() => { if (pl.plan && !steps.some((s) => s.key === at)) setAt(shownStep(steps, at)); }, [pl.plan, steps, at]);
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

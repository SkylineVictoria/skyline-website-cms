// BATCH-SCREENS · Move student (owner 2026-12-17): one focused drawer in 3 steps. 1 Where to: the other batches of the same course, kind and
// side (batch_change_options, plus inactive ones, which become active), best matches first, full ones greyed with the reason. 2 Check: the
// student's units before and after (PreReq then Regular); finished units stay "Done"; Regular units that would start before the student's
// own PreReq ends are shown as moved after it. 3 Confirm: a reason, then batch_change_student. The database lays the real dates.
// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): layout and wording only; batch_change_options / batch_change_student and the
// student's own timeline; the database checks every rule; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { useRoomsStaff } from "@/pages/admin/lib/roomsStaff";
import BatchSlotPlanner from "@/pages/admin/lms/BatchSlotPlanner";
import { People, RefusalBanner, ResultCard, SeatsBar, Skeleton, Steps } from "./batchKit";
import { btnPrimary, btnSoft, dayShort, field, KIND_LABEL, melbourneToday, refusal, weekText, type Kind, type Side } from "./batchUtil";

export interface TimelineUnit { kind: "prereq" | "regular" | "catch_up" | "waiting"; code?: string; name?: string; start: string | null; end: string | null; done?: boolean; unitId?: string; batch?: string; batchId?: string; status?: string }
interface Option { id: string; name: string; filled: number; allowed: number | null; week: string | null; start: string | null; waiting?: boolean; staffReady?: boolean; inactive?: boolean; noStaff?: boolean;
  trainer: string | null; room: string | null; nextAt: string | null; dates: Map<string, { start: string; end: string }[]> }
type Row = { code: string; name: string; kind: "prereq" | "regular"; before: { start: string | null; end: string | null }; after: { start: string | null; end: string | null } | null; done: boolean; moved: boolean; redated: boolean };

const STEPS = ["Where to", "Check", "Confirm"];
const isFull = (o: Option) => o.allowed !== null && o.filled >= o.allowed;

export default function MoveStudentDrawer({ from, student, onClose, onMoved }: { from: { id: string; name: string; kind: Kind; side: Side }; student: { enrolmentId: string; name: string };
  onClose: () => void; onMoved: (title: string, lines: string[]) => void }) {
  const { rooms, staff } = useRoomsStaff();
  const [step, setStep] = useState(0);
  const [opts, setOpts] = useState<Option[] | null>(null);
  const [units, setUnits] = useState<TimelineUnit[] | null>(null);
  const [pick, setPick] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  const [courseId, setCourseId] = useState<string | undefined>();
  const [reload, setReload] = useState(0);
  const [done, setDone] = useState<{ title: string; lines: string[] } | null>(null);
  const today = melbourneToday();
  const tlKind = from.kind === "prerequisite" ? "prereq" : "regular";

  useEffect(() => {
    void supabase.rpc("student_timeline", { p_enrolment: student.enrolmentId }).then(({ data, error: e }) => {
      if (e) { setError(refusal(e)); setUnits([]); return; }
      setUnits(((data as { units?: TimelineUnit[]; items?: TimelineUnit[] } | null)?.units ?? (data as { items?: TimelineUnit[] } | null)?.items ?? []).filter((u) => u.kind === "prereq" || u.kind === "regular"));
    });
  }, [student.enrolmentId]);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [{ data, error: e }, { data: me }] = await Promise.all([
        supabase.rpc("batch_change_options", { p_batch: from.id }),
        supabase.from("intake_batches").select("course_id").eq("id", from.id).maybeSingle(),
      ]);
      if (!live) return;
      if (e) { setError(refusal(e)); setOpts([]); return; }
      const course = (me as { course_id: string | null } | null)?.course_id ?? undefined;
      setCourseId(course);
      const actives = ((data ?? []) as { id: string; name: string; type: string; filled: number; allowed: number | null; week: string | null; start: string | null; waiting?: boolean; staffReady?: boolean }[]);
      const { data: off } = course ? await supabase.from("intake_batches").select("id,name,code").eq("course_id", course).eq("calendar", from.side).eq("cohort_type", from.kind)
        .eq("is_active", false).is("archived_at", null).neq("id", from.id) : { data: [] };
      const offRows = (off ?? []) as { id: string; name: string | null; code: string | null }[];
      const ids = [...actives.map((a) => a.id), ...offRows.map((o) => o.id)];
      const [wk, un] = ids.length ? await Promise.all([
        supabase.from("batch_week_times").select("batch_id,weekday,start_time,end_time,room_id,trainer_id").in("batch_id", ids),
        supabase.from("intake_batch_units").select("batch_id,unit_id,start_date,end_date").in("batch_id", ids),
      ]) : [{ data: [] }, { data: [] }];
      if (!live) return;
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
      setOpts([
        ...actives.map((a) => ({ ...a, ...decorate(a.id), nextAt: null })),
        ...offRows.map((o) => { const d = decorate(o.id); return { id: o.id, name: o.name || o.code || "Batch", filled: seats[o.id]?.filled ?? 0, allowed: seats[o.id]?.allowed ?? null,
          week: d.weekRows.length ? weekText(d.weekRows) : null, start: null, inactive: true, nextAt: null, ...d }; }),
      ]);
    })();
    return () => { live = false; };
  }, [from.id, from.kind, from.side, rooms, staff, today, reload]);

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
  const ranked = useMemo(() => (opts ?? []).map((o) => ({ ...o, nextAt: runOf(o, nextUnit)?.start ?? null }))
    .sort((a, b) => Number(isFull(a)) - Number(isFull(b)) || Number(!!a.inactive) - Number(!!b.inactive) || (a.nextAt ?? "9999").localeCompare(b.nextAt ?? "9999") || a.name.localeCompare(b.name, undefined, { numeric: true })), [opts, nextUnit, runOf]);
  const picked = ranked.find((o) => o.id === pick) ?? null;
  const blockedWhy = (o: Option) => isFull(o) ? `Full: ${o.filled} of ${o.allowed} seats taken.` : o.inactive && o.noStaff ? "Inactive and without a trainer or room: open it, make it active and set its class times first." : "";
  const needTimes = !!picked?.waiting && !picked.staffReady;

  // before / after, PreReq first
  const rows = useMemo<Row[]>(() => {
    if (!units || !picked) return [];
    const moving = (u: TimelineUnit) => u.kind === tlKind && u.batchId === from.id && !u.done && (u.end ?? "") >= today;
    const newDates = (u: TimelineUnit) => runOf(picked, u);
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
  }, [units, picked, tlKind, from.id, today, runOf]);
  const movedCount = rows.filter((r) => r.moved).length;
  const redatedCount = rows.filter((r) => r.redated).length;

  const save = async () => {
    if (!picked || !reason.trim()) return;
    setBusy(true); setError(null);
    if (picked.inactive) {
      const a = await supabase.rpc("batch_set_active", { p_batch: picked.id, p_active: true });
      if (a.error) { setBusy(false); setError(refusal(a.error)); return; }
    }
    const { data, error: e } = await supabase.rpc("batch_change_student", { p_enrolment: student.enrolmentId, p_from: from.id, p_to: picked.id, p_reason: reason.trim() });
    if (e) { setBusy(false); setError(refusal(e)); return; }
    const r = data as { to: string; units: number };
    // what really changed: Regular units now later than the batch's own dates were re-dated after the student's PreReq
    const { data: tl } = await supabase.rpc("student_timeline", { p_enrolment: student.enrolmentId });
    const now = (tl as { units?: TimelineUnit[]; items?: TimelineUnit[] } | null)?.units ?? (tl as { items?: TimelineUnit[] } | null)?.items ?? [];
    const before = new Map((units ?? []).map((u) => [`${u.kind}|${u.unitId}`, u.start]));
    const re = now.filter((u) => u.kind === "regular" && !u.done && u.unitId && before.has(`regular|${u.unitId}`) && before.get(`regular|${u.unitId}`) !== u.start
      && (from.kind === "prerequisite" || (runOf(picked, u)?.start ?? u.start) !== u.start)).length;
    setBusy(false);
    const title = `${student.name} moved to ${r.to ?? picked.name}`;
    const lines = [`${r.units} unit${r.units === 1 ? "" : "s"} moved${re ? ` · ${re} re-dated after PreReq` : ""}`, `Reason: ${reason.trim()}`];
    setDone({ title, lines });
    onMoved(title, lines);
  };

  return <Drawer title={`Move ${student.name}`} width="narrow" onClose={() => { if (!busy) onClose(); }} testId="move-student">
    <div className="space-y-5">
      <p className="text-sm text-foreground-600">Now in <b className="text-foreground-900">{from.name}</b> · {KIND_LABEL[from.kind]}</p>
      {done ? <ResultCard title={done.title} lines={done.lines}><button type="button" className={btnSoft} onClick={onClose}>Done</button></ResultCard> : <>
      <Steps steps={STEPS} at={step} onPick={(n) => setStep(n)} />
      <RefusalBanner error={error} onClose={() => setError(null)} />

      {step === 0 ? <section className="step-in-forward space-y-2" data-testid="move-step-where">
        {!opts || !units ? <><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></>
          : !ranked.length ? <p className="rounded-xl border border-dashed border-background-300 p-4 text-sm text-foreground-600">There is no other {KIND_LABEL[from.kind]} batch for this course and calendar yet. Make one with <b>New batch</b> on the Batches screen.</p>
          : ranked.map((o, i) => { const why = blockedWhy(o);
            return <label key={o.id} className={`block rounded-2xl border p-3 transition ${pick === o.id ? "border-primary-400 bg-primary-50/60 ring-4 ring-primary-100" : "border-background-200 bg-white"} ${why ? "cursor-not-allowed opacity-55" : "cursor-pointer hover:border-primary-300"}`} data-testid={`move-option-${o.id}`}>
              <span className="flex items-start gap-3">
                <input type="radio" name="move-to" className="mt-1 accent-primary-600" disabled={!!why || busy} checked={pick === o.id} onChange={() => setPick(o.id)} />
                <span className="min-w-0 flex-1 space-y-2">
                  <span className="flex flex-wrap items-center gap-2"><b className="text-foreground-900">{o.name}</b>
                    {i === 0 && !why ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">Best match</span> : null}
                    {o.inactive ? <span className="rounded-full bg-background-100 px-2 py-0.5 text-[11px] font-semibold text-foreground-600">Inactive · becomes active</span> : null}
                    {o.waiting ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">Waiting for first student</span> : null}</span>
                  <span className="block text-sm text-foreground-700">{o.week ?? "Class times set when the first student joins"}</span>
                  {nextUnit ? <span className="block text-xs text-foreground-600"><i className="ri-calendar-event-line mr-1" aria-hidden="true" />{nextUnit.code} starts here {o.nextAt ? dayShort(o.nextAt) : "on its next run"}</span> : null}
                  <SeatsBar filled={o.filled} allowed={o.allowed} />
                  <People trainer={o.trainer} room={o.room} />
                  {why ? <span className="block text-xs font-semibold text-rose-700">{why}</span> : null}
                </span>
              </span>
            </label>; })}
        {picked && needTimes ? <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/50 p-3" data-testid="move-times">
          <p className="text-sm font-semibold text-amber-950">Set {picked.name}&rsquo;s class times first</p>
          <p className="text-xs text-amber-900">Pick the days and times and accept the suggested trainer and room, then <b>Use these times</b>.</p>
          <BatchSlotPlanner key={picked.id} batchId={picked.id} courseId={courseId} from={picked.start} onSaved={() => setReload((n) => n + 1)} />
        </div> : null}
      </section> : null}

      {step === 1 && picked ? <section className="step-in-forward space-y-3" data-testid="move-step-check">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat n={movedCount} label="units move" /><Stat n={redatedCount} label="re-dated after PreReq" tone={redatedCount ? "amber" : undefined} /><Stat n={rows.filter((r) => r.done).length} label="done, stay put" tone="green" />
        </div>
        {(["prereq", "regular"] as const).map((k) => { const list = rows.filter((r) => r.kind === k); if (!list.length) return null;
          return <div key={k} className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{k === "prereq" ? "PreReq" : "Regular"}</p>
            <ul className="space-y-1">{list.map((r) => <li key={`${k}-${r.code}`} className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl px-3 py-2 text-sm ${r.redated ? "bg-amber-50 ring-1 ring-amber-200" : r.moved ? "bg-primary-50/60" : r.done ? "bg-background-50 text-foreground-500" : "bg-white ring-1 ring-background-100"}`}>
              <b className="w-24 shrink-0">{r.code}</b>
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

      {step === 2 && picked ? <section className="step-in-forward space-y-3" data-testid="move-step-confirm">
        <div className="rounded-2xl border border-background-200 bg-background-50 p-3 text-sm">
          <p><b>{student.name}</b>: {from.name} <i className="ri-arrow-right-line text-foreground-400" aria-hidden="true" /> <b>{picked.name}</b></p>
          <p className="text-foreground-600">{movedCount} unit{movedCount === 1 ? "" : "s"} move{redatedCount ? ` · ${redatedCount} re-dated after PreReq` : ""} · finished units stay.</p>
        </div>
        <label className="block text-sm font-medium" htmlFor="move-reason">Reason <span className="text-rose-600">*</span></label>
        <textarea id="move-reason" rows={3} maxLength={500} className={field} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="For example: the student asked for evening classes" data-testid="move-reason" />
        {busy ? <p role="status" className="flex items-center gap-2 rounded-xl bg-primary-50 px-3 py-2 text-sm text-primary-900"><span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-300 border-t-primary-700" aria-hidden="true" />Moving the student and laying their classes…</p> : null}
      </section> : null}

      <div className="flex items-center justify-between gap-2 border-t border-background-200 pt-4">
        <button type="button" className={btnSoft} disabled={busy} onClick={() => (step ? setStep(step - 1) : onClose())}>{step ? "Back" : "Cancel"}</button>
        {step < 2 ? <button type="button" className={btnPrimary} disabled={!picked || !!blockedWhy(picked) || needTimes || !units} onClick={() => setStep(step + 1)} data-testid="move-next">Next</button>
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

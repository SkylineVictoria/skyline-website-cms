// REGULAR-NAMES-MANUAL (owner 2026-12-15: "Lets give regular name R1(Regular) for default allow me to create batches manually too all regular
// batch must follow master calender"): an Admin makes a Regular batch by hand, before any student. Its dates are the master calendar's: the
// intake's first Regular batch starts on a master-calendar unit start; a next one runs beside the first on the same units and dates. Only the
// weekly class time and each day's trainer and room are picked (the same grid as Add to batch). The database names it R<n> (Regular).
// REGULAR-WITH-PREREQ (owner 2026-12-15: "create new batch must give option for prereq batch too. while creating regular batch if it has
// prereq it must ask to to select existing prereq batch or create with it"; "give view like others where we are creating batch"): the form
// opens in the batch detail panel (like a batch's own view); a PreReq batch is made the same way (its week; classes come with each student's
// run), and a Regular batch of a course with PreReq units names its PreReq batch: an existing one or a new one made with it.
// CREATE-BATCH-TYPES (owner 2026-12-15: "allow create batch this must allow to select Regular batch or Prereq batch or Catchup batch default
// status of each batch is deactivated. for REgular batch we must assign prereq batch if it has prereq and for prereq we msut assign regular
// batch so student dont find any problem"): one Create batch with the type picked first; a PreReq batch names the Regular batch it feeds (an
// existing one or a new one made with it); Catch-up opens the catch-up form. A batch made here starts deactivated.
// rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): hand-made Regular / PreReq batches; no configurable value.
import { useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { useSideHours, weekJsonWithStaff, weekShort } from "@/pages/admin/lib/batchWeek";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";

export interface MasterStart { date: string; end?: string; units: string }
export interface PreBatchOption { id: string; name: string; start: string | null; end: string | null; staff: string; seats: string }
export interface NewBatchSpec {
  kind: "regular" | "prereq"; groupId: string; courseId: string; cal: "coe" | "voe"; nextName: string; nextPreName: string;
  /** Regular: no Regular batch yet: pick the master-calendar start. Otherwise the new batch runs beside the first one. */
  first: boolean; starts: MasterStart[]; beside?: { name: string; start: string | null; end: string | null };
  hasPrereq: boolean; preBatches: PreBatchOption[]; preFrom: string; regBatches: PreBatchOption[];
}

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const today = () => new Date().toISOString().slice(0, 10);
const stepTitle = "mb-1 text-sm font-semibold text-foreground-900";
const radio = (on: boolean) => `flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${on ? "border-primary-400 bg-primary-50" : "border-background-200 hover:bg-background-100"}`;

export default function NewBatchPanel({ spec, tag, onClose, onMade, onCatchUp }: { spec: NewBatchSpec; tag: React.ReactNode; onClose: () => void; onMade: (text: string) => void; onCatchUp: () => void }) {
  const { groupId, courseId, cal, nextName, nextPreName, first, starts, beside, hasPrereq, preBatches, preFrom, regBatches } = spec;
  const [kind, setKind] = useState(spec.kind);
  const isReg = kind === "regular";
  // a new PreReq batch feeds a Regular batch: an existing one (its id) or "new" (made with it)
  const [reg, setReg] = useState<string>(regBatches[0]?.id ?? "new");
  const [start, setStart] = useState(first ? starts[0]?.date ?? "" : "");
  const [week, setWeek] = useState<WeekRow[]>([]);
  // the PreReq batch of a new Regular batch: an existing one (its id) or "new" (made with it, its own week)
  const [pre, setPre] = useState<string>(preBatches[0]?.id ?? "new");
  const [preWeek, setPreWeek] = useState<WeekRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const regHours = useSideHours(courseId, cal);
  const preHours = useSideHours(courseId, `${cal}_prereq`);
  const side = cal === "coe" ? "CoE" : "VoE";
  const mainWeek = isReg ? week : preWeek;
  const short = weekShort(mainWeek, isReg ? regHours : preHours);
  const noStaff = mainWeek.some((w) => !w.roomId || !w.trainerId);
  const newReg = !isReg && reg === "new";
  const regShort = newReg ? weekShort(week, regHours) || (week.some((w) => !w.roomId || !w.trainerId) ? "Pick a trainer and a room for every Regular class." : "") : "";
  const needPre = isReg && hasPrereq;
  const newPre = needPre && pre === "new";
  const preShort = newPre ? weekShort(preWeek, preHours) || (preWeek.some((w) => !w.roomId || !w.trainerId) ? "Pick a trainer and a room for every PreReq class." : "") : "";
  const why = (isReg || newReg) && first && !start ? "Pick the Regular start date" : short || (noStaff ? "Pick a trainer and a room for every class" : "") || (preShort ? `PreReq: ${preShort}` : "") || (regShort ? `Regular: ${regShort}` : "");
  const save = async () => {
    setBusy(true); setError("");
    const r = isReg
      ? await supabase.rpc("regular_batch_create", { p_group: groupId, p_start: first ? start : null, p_week: weekJsonWithStaff(week),
        p_prereq_batch: needPre && !newPre ? pre : null, p_prereq_week: newPre ? weekJsonWithStaff(preWeek) : null })
      : await supabase.rpc("prereq_batch_create", { p_group: groupId, p_week: weekJsonWithStaff(preWeek), p_regular_batch: newReg ? null : reg,
        p_regular_week: newReg ? weekJsonWithStaff(week) : null, p_regular_start: newReg && first ? start : null });
    setBusy(false);
    if (r.error) { setError(friendlyDbError(r.error)); return; }
    const out = (r.data ?? {}) as { name?: string; regularName?: string };
    const name = out.name ?? (isReg ? nextName : nextPreName);
    const preName = needPre ? (newPre ? `${nextPreName}, made with it` : preBatches.find((b) => b.id === pre)?.name ?? "its PreReq batch") : "";
    onMade(isReg ? `${name} was made on the master calendar${preName ? `; its PreReq batch is ${preName}` : ""}. It is deactivated: activate it on its card when it should take students.`
      : `${name} was made${out.regularName ? ` for ${out.regularName}${newReg ? " (made with it)" : ""}` : ""}; its classes come with each student's PreReq run. It is deactivated: activate it on its card when it should take students.`);
  };
  const grid = (forPre: boolean) => <NewBatchSlotGrid courseId={courseId} side={forPre ? `${cal}_prereq` : cal} week={forPre ? preWeek : week} onChange={forPre ? setPreWeek : setWeek}
    onStaff={() => undefined} disabled={busy} masterDays testId={forPre ? "new-prereq-batch-grid" : "new-regular-batch-grid"}
    from={forPre ? [preFrom, today()].sort()[1] : first ? start : [beside?.start ?? "", today()].sort()[1]} />;
  let n = 0;
  const num = () => `${++n}. `;
  return <div data-testid="new-batch-panel">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {tag}<span className="font-semibold text-foreground-950">Create batch · {isReg ? nextName : nextPreName}</span>
      <span className="ml-auto flex gap-2">
        <button type="button" onClick={onClose} className="rounded-md border border-background-300 bg-background-50 px-3 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100">Cancel</button>
        <button type="button" disabled={busy || !!why} onClick={() => void save()} data-testid="new-batch-save" title={why}
          className="rounded-md bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Making the batch…" : `Make ${isReg ? nextName : nextPreName}${newPre ? ` and ${nextPreName}` : newReg ? ` and ${nextName}` : ""}`}</button></span>
    </div>
    <div className="space-y-4">
      <div>
        <p className={stepTitle}>{num()}Batch type</p>
        <div role="radiogroup" aria-label="Batch type" className="inline-flex overflow-hidden rounded-lg border border-background-300 text-sm font-semibold" data-testid="new-batch-type">
          {([["regular", "Regular batch"], ...(hasPrereq ? [["prereq", "PreReq batch"]] : []), ["catch_up", "Catch-up batch"]] as [string, string][]).map(([k, label]) =>
            <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={busy}
              onClick={() => { if (k === "catch_up") { onCatchUp(); return; } setKind(k as "regular" | "prereq"); setWeek([]); setPreWeek([]); setError(""); }}
              className={`px-3 py-1.5 ${kind === k ? "bg-primary-600 text-white" : "bg-white text-foreground-700 hover:bg-background-100"}`}>{label}</button>)}
        </div>
        <p className="mt-1 text-xs text-foreground-600"><i className="ri-pause-circle-line mr-0.5" aria-hidden="true" />A new batch starts deactivated: activate it on its card when it should take students.</p>
      </div>
      <p className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-950">
        <i className="ri-calendar-check-line mr-1" aria-hidden="true" />{isReg
          ? <>Every Regular batch follows the master {side} calendar: its units and dates come from it. You pick only the class time and each day's trainer and room.</>
          : <>A PreReq batch runs each student's PreReq on its weekly class times (the master {side} PreReq calendar's units). You pick the class time and each day's trainer and room.</>}
        {" "}The batch keeps them before any student is assigned.</p>
      {isReg ? (first ? <div>
        <p className={stepTitle}>{num()}Start (a unit start on the master {side} calendar)</p>
        {starts.length ? <div className="grid gap-1.5 sm:grid-cols-2" role="radiogroup" aria-label="Start date">
          {starts.map((s) => <label key={s.date} className={radio(start === s.date)}>
            <input type="radio" name="new-reg-start" checked={start === s.date} onChange={() => { setStart(s.date); setWeek([]); }} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">{fmt(s.date)}</span>{s.end ? <span className="text-foreground-600"> to {fmt(s.end)}</span> : null}
              <span className="block text-xs text-foreground-600">{s.units}</span></span></label>)}
        </div> : <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">The master {side} calendar has no unit start ahead. Add the next cycle on Master calendars first.</p>}
      </div> : <p className="rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-800">
        <i className="ri-git-branch-line mr-1" aria-hidden="true" />Runs beside <span className="font-semibold">{beside?.name ?? "the first Regular batch"}</span> on the same units and dates
        {beside?.start ? <> ({fmt(beside.start)}{beside.end ? ` to ${fmt(beside.end)}` : ""})</> : null}, from the next class on.</p>) : null}
      {needPre ? <div data-testid="new-batch-prereq">
        <p className={stepTitle}>{num()}PreReq batch (this course has PreReq units: its students do them first)</p>
        <div className="grid gap-1.5 sm:grid-cols-2" role="radiogroup" aria-label="PreReq batch">
          {preBatches.map((b) => <label key={b.id} className={radio(pre === b.id)}>
            <input type="radio" name="new-reg-pre" checked={pre === b.id} onChange={() => setPre(b.id)} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">{b.name}</span>{b.start ? <span className="text-foreground-600"> · {fmt(b.start)}{b.end ? ` to ${fmt(b.end)}` : ""}</span> : null}
              <span className="block text-xs text-foreground-600">{b.staff} · {b.seats}</span></span></label>)}
          <label className={radio(pre === "new")}>
            <input type="radio" name="new-reg-pre" checked={pre === "new"} onChange={() => setPre("new")} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">New PreReq batch with it · {nextPreName}</span>
              <span className="block text-xs text-foreground-600">Its own class time, trainer and room, picked below</span></span></label>
        </div>
      </div> : null}
      {!isReg ? <div data-testid="new-batch-regular">
        <p className={stepTitle}>{num()}Regular batch it feeds (its students join it after the PreReq)</p>
        <div className="grid gap-1.5 sm:grid-cols-2" role="radiogroup" aria-label="Regular batch">
          {regBatches.map((b) => <label key={b.id} className={radio(reg === b.id)}>
            <input type="radio" name="new-pre-reg" checked={reg === b.id} onChange={() => { setReg(b.id); setWeek([]); }} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">{b.name}</span>{b.start ? <span className="text-foreground-600"> · {fmt(b.start)}{b.end ? ` to ${fmt(b.end)}` : ""}</span> : null}
              <span className="block text-xs text-foreground-600">{b.staff} · {b.seats}</span></span></label>)}
          <label className={radio(reg === "new")}>
            <input type="radio" name="new-pre-reg" checked={reg === "new"} onChange={() => setReg("new")} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">New Regular batch with it · {nextName}</span>
              <span className="block text-xs text-foreground-600">On the master {side} calendar; its class time, trainer and room picked below</span></span></label>
        </div>
        {newReg && first ? <div className="mt-2">
          <p className="mb-1 text-xs font-semibold text-foreground-800">{nextName} start (a unit start on the master {side} calendar)</p>
          <div className="grid gap-1.5 sm:grid-cols-2">{starts.map((s) => <label key={s.date} className={radio(start === s.date)}>
            <input type="radio" name="new-pre-reg-start" checked={start === s.date} onChange={() => { setStart(s.date); setWeek([]); }} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">{fmt(s.date)}</span><span className="block text-xs text-foreground-600">{s.units}</span></span></label>)}</div>
        </div> : null}
      </div> : null}
      {isReg && first && !start ? null : <div>
        <p className={stepTitle}>{num()}{isReg ? "Regular class time, trainer and room" : "PreReq class time, trainer and room"}</p>
        {grid(!isReg)}
        {mainWeek.length && (short || noStaff) ? <p className="mt-1 text-xs text-amber-800">{short || "Pick a trainer and a room for every class."}</p> : null}
      </div>}
      {newReg && (!first || start) ? <div>
        <p className={stepTitle}>{num()}Regular class time, trainer and room ({nextName})</p>
        {grid(false)}
        {week.length && regShort ? <p className="mt-1 text-xs text-amber-800">{regShort}</p> : null}
      </div> : null}
      {newPre ? <div>
        <p className={stepTitle}>{num()}PreReq class time, trainer and room ({nextPreName})</p>
        {grid(true)}
        {preWeek.length && preShort ? <p className="mt-1 text-xs text-amber-800">{preShort}</p> : null}
      </div> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    </div>
  </div>;
}

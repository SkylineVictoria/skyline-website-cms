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
// PREREQ-MASTER-RUNS (owner 2026-12-16: "one PreReq batch per course + side, following the same master ... it feeds every Regular batch on that
// master"): a new Regular batch is linked to the side's PreReq batch by the database (no pick); a second PreReq batch for the side is greyed out.
// rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): one PreReq batch per course and side; the database checks it; no configurable value.
import { useEffect, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { useSideHours, weekJsonWithStaff, weekShort } from "@/pages/admin/lib/batchWeek";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";

export interface MasterStart { date: string; end?: string; units: string }
export interface PreBatchOption { id: string; name: string; start: string | null; end: string | null; staff: string; seats: string }
export interface NewBatchSpec {
  kind: "regular" | "prereq" | "catch_up"; groupId: string; courseId: string; cal: "coe" | "voe"; nextName: string; nextPreName: string; nextCuName: string;
  /** Regular: no Regular batch yet: pick the master-calendar start. Otherwise the new batch runs beside the first one. */
  first: boolean; starts: MasterStart[]; beside?: { name: string; start: string | null; end: string | null };
  hasPrereq: boolean; preBatches: PreBatchOption[]; preFrom: string; regBatches: PreBatchOption[];
}

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const today = () => new Date().toISOString().slice(0, 10);
const stepTitle = "mb-1 text-sm font-semibold text-foreground-900";
const radio = (on: boolean) => `flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${on ? "border-primary-400 bg-primary-50" : "border-background-200 hover:bg-background-100"}`;

// CHOICE-CALENDARS (owner 2026-12-15: "R1 should display its calender, r2 should show its calender and new batch should show as new calender and
// open as popup so no confusing"): each batch offered shows its week (days, class times, room, trainer); a new batch made with it is picked in
// a popup with its own grid, and its card then shows the week picked.
// rule-policy: technical choice-calendars 2026-12-15 owner (CHOICE-CALENDARS): display only; the database checks the save; no configurable value.
type MiniRow = { wd: number; start: string; end: string; room?: string | null; trainer?: string | null; type?: string | null };
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const clk = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
export function WeekMini({ rows, empty = "No classes ahead" }: { rows: MiniRow[]; empty?: string }) {
  if (!rows.length) return <p className="mt-1 text-xs text-foreground-500">{empty}</p>;
  return <div className="mt-1.5 grid grid-cols-7 gap-0.5 text-[10px]" data-testid="week-mini">
    {WD.map((d, i) => { const day = rows.filter((r) => r.wd === i + 1).sort((a, b) => a.start.localeCompare(b.start));
      return <div key={d} className={`min-w-0 rounded border px-0.5 py-0.5 ${day.length ? "border-emerald-300 bg-emerald-50" : "border-background-200 bg-background-50"}`}>
        <p className={`text-center font-semibold ${day.length ? "text-emerald-900" : "text-foreground-400"}`}>{d}</p>
        {day.map((r) => <p key={r.start} className="truncate text-center text-foreground-800" title={[`${clk(r.start)}–${clk(r.end)}`, r.type === "practical" ? "Practical" : null, r.room, r.trainer].filter(Boolean).join(" · ")}>
          {clk(r.start)}–{clk(r.end)}{r.type === "practical" ? " P" : ""}{r.room ? <span className="block truncate text-foreground-500">{r.room}</span> : null}{r.trainer ? <span className="block truncate text-foreground-500">{r.trainer}</span> : null}</p>)}
      </div>; })}
  </div>;
}
/** A batch's week from its classes ahead (each day and class time, with the room and trainer it has most often). */
export function BatchWeekMini({ batchId }: { batchId: string }) {
  const [rows, setRows] = useState<MiniRow[] | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.rpc("batch_drawer", { p_batch: batchId }).then(({ data }) => {
      if (!live) return;
      const cls = ((data as { classes?: { date: string; start: string; end: string; room: string | null; trainer: string | null; past: boolean; status: string }[] } | null)?.classes ?? [])
        .filter((c) => !c.past && c.status !== "cancelled");
      const m = new Map<string, { wd: number; start: string; end: string; rooms: Map<string, number>; trainers: Map<string, number> }>();
      for (const c of cls) {
        const x = new Date(`${c.date.slice(0, 10)}T00:00:00Z`).getUTCDay(), wd = x === 0 ? 7 : x, k = `${wd}|${c.start}|${c.end}`;
        const e = m.get(k) ?? { wd, start: c.start.slice(0, 5), end: c.end.slice(0, 5), rooms: new Map(), trainers: new Map() };
        if (c.room) e.rooms.set(c.room, (e.rooms.get(c.room) ?? 0) + 1);
        if (c.trainer) e.trainers.set(c.trainer, (e.trainers.get(c.trainer) ?? 0) + 1);
        m.set(k, e);
      }
      const top = (x: Map<string, number>) => [...x.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      setRows([...m.values()].map((e) => ({ wd: e.wd, start: e.start, end: e.end, room: top(e.rooms), trainer: top(e.trainers) })));
    });
    return () => { live = false; };
  }, [batchId]);
  return rows ? <WeekMini rows={rows} empty="No classes yet: they come with its students" /> : <p className="mt-1 text-xs text-foreground-500">Loading its week…</p>;
}
const miniOf = (w: WeekRow[]): MiniRow[] => w.map((r) => ({ wd: r.weekday, start: r.start, end: r.end, type: r.type }));

export default function NewBatchPanel({ spec, tag, onClose, onMade }: { spec: NewBatchSpec; tag: React.ReactNode; onClose: () => void; onMade: (text: string) => void }) {
  const { groupId, courseId, cal, nextName, nextPreName, nextCuName, first, starts, beside, hasPrereq, preBatches, preFrom, regBatches } = spec;
  const [kind, setKind] = useState(spec.kind === "prereq" && hasPrereq && preBatches.length > 0 ? "regular" : spec.kind); // PREREQ-MASTER-RUNS: the side has its PreReq batch
  const isReg = kind === "regular";
  // CATCH-UP-CREATE (owner 2026-12-15: "catchup batch should not allow unit selection nor fix end date and follow same view as other"):
  // a Catch-up batch is only its class times, trainer and room; each student's missed unit is added to it later.
  const isCU = kind === "catch_up";
  const ownName = isReg ? nextName : isCU ? nextCuName : nextPreName;
  // ONE-KIND-HERE (owner 2026-12-15: "if u r on regular batch u only select Prereq and Create reggular, if u r on prereq same"): a new PreReq
  // batch picks an existing Regular batch it feeds, a new Regular batch an existing PreReq batch; neither is made from the other's form.
  const [reg, setReg] = useState<string>(regBatches[0]?.id ?? "");
  const [start, setStart] = useState(first ? starts[0]?.date ?? "" : "");
  const [week, setWeek] = useState<WeekRow[]>([]);
  const [pre, setPre] = useState<string>(preBatches[0]?.id ?? "");
  const [preWeek, setPreWeek] = useState<WeekRow[]>([]);
  const [busy, setBusy] = useState(false);
  // the popup of a new batch made with this one ("reg": a new Regular batch for a PreReq batch; "pre": a new PreReq batch for a Regular batch)
  const [popup, setPopup] = useState<"" | "reg" | "pre" | "main">("");
  const [error, setError] = useState("");
  const regHours = useSideHours(courseId, cal);
  const preHours = useSideHours(courseId, `${cal}_prereq`);
  const side = cal === "coe" ? "CoE" : "VoE";
  const mainWeek = isReg || isCU ? week : preWeek;
  const short = isCU ? (week.length ? "" : "Pick at least one class time") : weekShort(mainWeek, isReg ? regHours : preHours);
  const noStaff = mainWeek.some((w) => !w.roomId || !w.trainerId);

  const needPre = false; // PREREQ-MASTER-RUNS: the side's PreReq batch is linked by the database
  const sidePre = preBatches[0]?.name ?? "";
  const preTaken = hasPrereq && preBatches.length > 0;

  const why = needPre && !pre ? "Pick its PreReq batch" : kind === "prereq" && !reg ? "Pick the Regular batch it feeds" : isReg && first && !start ? "Pick the start date"
    : short || (noStaff ? "Pick a trainer and a room for every class" : "");
  const save = async () => {
    setBusy(true); setError("");
    const r = isCU ? await supabase.rpc("catch_up_batch_create", { p_group: groupId, p_week: weekJsonWithStaff(week) }) : isReg
      ? await supabase.rpc("regular_batch_create", { p_group: groupId, p_start: first ? start : null, p_week: weekJsonWithStaff(week),
        p_prereq_batch: needPre ? pre : null, p_prereq_week: null })
      : await supabase.rpc("prereq_batch_create", { p_group: groupId, p_week: weekJsonWithStaff(preWeek), p_regular_batch: reg,
        p_regular_week: null, p_regular_start: null });
    setBusy(false);
    if (r.error) { setError(friendlyDbError(r.error)); return; }
    const out = (r.data ?? {}) as { name?: string; regularName?: string };
    const name = out.name ?? ownName;
    if (isCU) { onMade(`${name} was made with its class times, trainer and room. Add each student's missed unit to it from its card. It is deactivated: activate it when it should take students.`); return; }
    const preName = isReg && hasPrereq ? (sidePre || "the PreReq batch of this course and side") : "";
    onMade(isReg ? `${name} was made on the master calendar${preName ? `; its PreReq batch is ${preName}` : ""}. It is deactivated: activate it on its card when it should take students.`
      : `${name} was made${out.regularName ? ` for ${out.regularName}` : ""}; its classes come with each student's PreReq run. It is deactivated: activate it on its card when it should take students.`);
  };
  const grid = (forPre: boolean) => isCU ? <NewBatchSlotGrid courseId={courseId} side={cal} week={week} onChange={setWeek} onStaff={() => undefined} disabled={busy} masterDays testId="new-catchup-batch-grid" from={today()} /> : <NewBatchSlotGrid courseId={courseId} side={forPre ? `${cal}_prereq` : cal} week={forPre ? preWeek : week} onChange={forPre ? setPreWeek : setWeek}
    onStaff={() => undefined} disabled={busy} masterDays testId={forPre ? "new-prereq-batch-grid" : "new-regular-batch-grid"}
    from={forPre ? [preFrom, today()].sort()[1] : first ? start : [beside?.start ?? "", today()].sort()[1]} />;
  let n = 0;
  const num = () => `${++n}. `;
  return <div data-testid="new-batch-panel">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {tag}<span className="font-semibold text-foreground-950">Create batch · {ownName}</span>
      <span className="ml-auto flex gap-2">
        <button type="button" onClick={onClose} className="rounded-md border border-background-300 bg-background-50 px-3 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100">Cancel</button>
        {busy ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700" role="status"><i className="ri-loader-4-line animate-spin" aria-hidden="true" />Making {ownName}…</span> : null}</span>
    </div>
    <div className="space-y-4">
      <div>
        <p className={stepTitle}>{num()}Batch type</p>
        {/* TYPE-RADIOS (owner 2026-12-15: "make it radio button plz"): the batch type is a row of radio buttons. */}
        {/* // rule-policy: technical type-radios 2026-12-15 owner (TYPE-RADIOS): layout only; no configurable value. */}
        <div role="radiogroup" aria-label="Batch type" className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm" data-testid="new-batch-type">
          {([["regular", "Regular batch"], ...(hasPrereq ? [["prereq", "PreReq batch"]] : []), ["catch_up", "Catch-up batch"]] as [string, string][]).map(([k, label]) =>
            <label key={k} className={`flex items-center gap-2 ${busy || (k === "prereq" && preTaken) ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
              title={k === "prereq" && preTaken ? `This course and side already has its PreReq batch (${sidePre}): one PreReq batch feeds every Regular batch; a full run opens a parallel run in it.` : undefined}>
              <input type="radio" name="new-batch-type" value={k} checked={kind === k} disabled={busy || (k === "prereq" && preTaken)} className="h-4 w-4 accent-primary-600"
                onChange={() => { setKind(k as "regular" | "prereq" | "catch_up"); setWeek([]); setPreWeek([]); setError(""); }} />
              <span className={kind === k ? "font-semibold text-foreground-950" : "text-foreground-700"}>{label}</span></label>)}
        </div>
        {hasPrereq ? <p className="mt-1 text-xs text-foreground-600" data-testid="new-batch-prereq-why"><i className="ri-links-line mr-0.5" aria-hidden="true" />This course has PreReq units: every Regular batch follows {sidePre ? <b>{sidePre}</b> : "the PreReq batch of this course and side"}, which has a PreReq run before every master unit start.</p> : null}
        <p className="mt-1 text-xs text-foreground-600"><i className="ri-pause-circle-line mr-0.5" aria-hidden="true" />A new batch starts deactivated: activate it on its card when it should take students.</p>
      </div>
      <p className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-950">
        <i className="ri-calendar-check-line mr-1" aria-hidden="true" />{isCU
          ? <>A Catch-up batch has no unit and no end date of its own: each student's missed unit is added to it later, with its own dates. You pick its class times and each day's trainer and room.</>
          : isReg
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
        {!preBatches.length ? <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">This side has no PreReq batch yet: make the PreReq batch first.
          <button type="button" onClick={() => { setKind("prereq"); setWeek([]); setPreWeek([]); setError(""); }} className="ml-2 font-semibold text-primary-700 underline">Make a PreReq batch</button></p> : null}
        <div className="grid gap-1.5" role="radiogroup" aria-label="PreReq batch">
          {preBatches.map((b) => <label key={b.id} className={radio(pre === b.id)}>
            <input type="radio" name="new-reg-pre" checked={pre === b.id} onChange={() => setPre(b.id)} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">{b.name}</span>{b.start ? <span className="text-foreground-600"> · {fmt(b.start)}{b.end ? ` to ${fmt(b.end)}` : ""}</span> : null}
              <span className="block text-xs text-foreground-600">{b.staff} · {b.seats}</span><BatchWeekMini batchId={b.id} /></span></label>)}
        </div>
      </div> : null}
      {kind === "prereq" ? <div data-testid="new-batch-regular">
        <p className={stepTitle}>{num()}Regular batch it feeds (its students join it after the PreReq)</p>
        {!regBatches.length ? <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">This side has no Regular batch yet: make the Regular batch first.
          <button type="button" onClick={() => { setKind("regular"); setWeek([]); setPreWeek([]); setError(""); }} className="ml-2 font-semibold text-primary-700 underline">Make a Regular batch</button></p> : null}
        <div className="grid gap-1.5" role="radiogroup" aria-label="Regular batch">
          {regBatches.map((b) => <label key={b.id} className={radio(reg === b.id)}>
            <input type="radio" name="new-pre-reg" checked={reg === b.id} onChange={() => { setReg(b.id); setWeek([]); }} disabled={busy} className="mt-0.5" />
            <span><span className="font-semibold">{b.name}</span>{b.start ? <span className="text-foreground-600"> · {fmt(b.start)}{b.end ? ` to ${fmt(b.end)}` : ""}</span> : null}
              <span className="block text-xs text-foreground-600">{b.staff} · {b.seats}</span><BatchWeekMini batchId={b.id} /></span></label>)}
        </div>
      </div> : null}
      {isReg && first && !start ? null : <div>
        <p className={stepTitle}>{num()}{`${ownName} calendar: class time, trainer and room`}</p>
        {/* CHOICE-CALENDARS (owner 2026-12-15: "This should be popup too"): the batch's own grid opens in a popup; the step shows the week picked. */}
        <div className="rounded-lg border border-background-200 bg-background-50 px-3 py-2">
          <WeekMini rows={miniOf(mainWeek)} empty="Nothing picked yet" />
          <button type="button" onClick={() => setPopup("main")} data-testid="new-batch-main-calendar" disabled={busy}
            className="mt-2 inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
            <i className="ri-calendar-line" aria-hidden="true" />{mainWeek.length ? "Change its calendar" : "Pick its calendar"}</button>
          {mainWeek.length && (short || noStaff) ? <p className="mt-1 text-xs text-amber-800">{short || "Pick a trainer and a room for every class."}</p> : null}
        </div>
      </div>}
      {popup === "main" ? <Modal open keepOpen width="max-w-5xl" title={`${ownName}: class time, trainer and room`} onClose={() => setPopup("")}
        footer={<div className="flex flex-wrap items-center justify-end gap-2">
          {/* AUTO-MAKE (owner 2026-12-15: "plz remove click button plz it should be save automatically"): no separate Make button; Save on the
              calendar makes the batch at once when everything is picked (else it says what is missing). */}
          {/* // rule-policy: technical auto-make 2026-12-15 owner (AUTO-MAKE): the same create calls; the database checks; no configurable value. */}
          {why ? <span className="text-xs text-amber-800">{why}</span> : null}
          <button type="button" onClick={() => { setPopup(""); void save(); }} disabled={!!why || busy} data-testid="new-batch-save" title={why || `Make ${ownName} now`}
            className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Saving…" : "Save"}</button></div>}>
        {grid(!isReg)}
        {mainWeek.length && (short || noStaff) ? <p className="mt-1 text-xs text-amber-800">{short || "Pick a trainer and a room for every class."}</p> : null}
      </Modal> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    </div>
  </div>;
}

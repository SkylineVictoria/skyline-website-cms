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
// CREATE-BATCH-PREREQ (owner 2026-12-16, both directions): a new Regular batch shows the side's PreReq batch read-only ("Follows P1"), or
// "New PreReq batch" with its own calendar, made in the same step. A new PreReq batch is refused when the side has one ("P1 already exists for
// CoE: open it"); else it is linked to every Regular batch of the side, or made with a new Regular batch (its fields shown). The side's
// PreReq batch and Regular batches come from prereq_side_info (deactivated ones included). Courses without PreReq units: no PreReq field.
// rule-policy: technical create-batch-prereq 2026-12-16 owner (CREATE-BATCH-PREREQ): what the form shows; the database checks every path; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { useSideHours, weekJsonWithStaff, weekShort } from "@/pages/admin/lib/batchWeek";
import { toMin, type WeekRow } from "@/pages/admin/lib/weekClasses";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";
import { switchIfNewRelease } from "@/lib/autoUpdate";
import { institutionToday } from "@/lib/timeZone";

export interface MasterStart { date: string; end?: string; units: string }
export interface PreBatchOption { id: string; name: string; start: string | null; end: string | null; staff: string; seats: string }
export interface NewBatchSpec {
  kind: "regular" | "prereq" | "catch_up"; groupId: string; courseId: string; cal: "coe" | "voe"; nextName: string; nextPreName: string; nextCuName: string;
  /** Regular: no Regular batch yet: pick the master-calendar start. Otherwise the new batch runs beside the first one. */
  first: boolean; starts: MasterStart[]; beside?: { name: string; start: string | null; end: string | null };
  hasPrereq: boolean; preBatches: PreBatchOption[]; preFrom: string; regBatches: PreBatchOption[];
}

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const today = () => institutionToday();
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

type PreBatch = { id: string; name: string; code: string; active?: boolean; trainer?: string | null; room?: string | null; regulars?: number };
type SideInfo = { hasPrereqUnits: boolean; side: string; prereqBatch: { id: string; name: string; code: string } | null; prereqBatches?: PreBatch[]; regularBatches: { id: string; name: string; code: string }[] };

export default function NewBatchPanel({ spec, tag, onClose, onMade }: { spec: NewBatchSpec; tag: React.ReactNode; onClose: () => void; onMade: (text: string) => void }) {
  const { groupId, courseId, cal, nextName, nextPreName, nextCuName, first, starts, beside, preFrom } = spec;
  const [info, setInfo] = useState<SideInfo | null>(null);
  // OPEN-SWITCH (owner 2026-12-16: "It's still same in same page" on a tab opened before the release): the form loads the newest release when
  // it opens (nothing typed yet), since a tab does not switch while a drawer is open.
  // rule-policy: technical open-switch 2026-12-16 owner (PAIR-PAGES): release check only; no configurable value.
  useEffect(() => { void switchIfNewRelease(); }, []);
  // SIDE-LOAD-RETRY (owner 2026-12-16: "Not workijg", the form stuck on "Loading the PreReq batches of this side…" with no answer from the
  // phone): the PreReq batches are asked for with a 15 s limit; a failed or lost answer is said plainly with Try again, and tried once more by itself.
  // rule-policy: technical side-load-retry 2026-12-16 owner (BATCH-LOADER): loading only; no configurable value.
  const [infoErr, setInfoErr] = useState("");
  const [infoTry, setInfoTry] = useState(0);
  useEffect(() => {
    let live = true;
    setInfoErr("");
    const limit = new Promise<{ data: null; error: { message: string } }>((ok) => window.setTimeout(() => ok({ data: null, error: { message: "No answer in 15 seconds (check the connection)." } }), 15000));
    void Promise.race([supabase.rpc("prereq_side_info", { p_group: groupId }), limit]).then((r) => {
      if (!live) return;
      if (r.error || !r.data) {
        if (infoTry === 0) { setInfoTry(1); return; }
        setInfoErr(r.error?.message || "The PreReq batches did not load.");
        return;
      }
      setInfo(r.data as SideInfo);
    }, (e: unknown) => { if (live) setInfoErr(e instanceof Error ? e.message : "The PreReq batches did not load."); });
    return () => { live = false; };
  }, [groupId, infoTry]);
  const hasPrereq = info ? info.hasPrereqUnits : spec.hasPrereq;
  // REGULAR-PICKS-PREREQ (owner 2026-12-16: "give option to select all available batch of prereq if available and also create prereq batch on
  // same wizard if user want"; "one prereq batch per regular"): a new Regular batch picks one of its side's PreReq batches or makes a new one.
  // rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): what the form offers; the database checks the pick; no configurable value.
  const sidePres: PreBatch[] = useMemo(() => (info ? (info.prereqBatches ?? (info.prereqBatch ? [info.prereqBatch] : [])) : []), [info]);
  const [prePick, setPrePick] = useState<string>("");
  useEffect(() => { if (info && !prePick) setPrePick(sidePres[0]?.id ?? "new"); }, [info, prePick, sidePres]);
  const pickedPre = sidePres.find((b) => b.id === prePick) ?? null;
  const sideRegs = info?.regularBatches ?? [];
  const [kind, setKind] = useState(spec.kind);
  const isReg = kind === "regular";
  // CATCH-UP-CREATE (owner 2026-12-15: "catchup batch should not allow unit selection nor fix end date and follow same view as other"):
  // a Catch-up batch is only its class times, trainer and room; each student's missed unit is added to it later.
  const isCU = kind === "catch_up";
  const isPre = kind === "prereq";
  const ownName = isReg ? nextName : isCU ? nextCuName : nextPreName;
  // a new PreReq batch: linked to every Regular batch of the side, or made with a new Regular batch
  const [preMode, setPreMode] = useState<"" | "link" | "new">("");
  const [start, setStart] = useState(first ? starts[0]?.date ?? "" : "");
  // BATCH-PAST-START (owner 2026-12-21: "create new batch is not allowing me to get created in past allow it"): the first Regular batch may
  // start on an earlier (past) master unit start instead of the next one; the database checks it is a unit start of the side.
  // rule-policy: technical batch-past-start 2026-12-21 owner (BATCH-PAST-START): past master unit starts offered for the first Regular batch; no configurable value.
  const [pastStarts, setPastStarts] = useState<MasterStart[]>([]);
  useEffect(() => {
    if (!first) return;
    let live = true;
    const now = today();
    void supabase.rpc("batch_master_starts", { p_group: groupId }).then(({ data }) => {
      if (live) setPastStarts(((data as MasterStart[] | null) ?? []).filter((x) => x.date < now).reverse());
    });
    return () => { live = false; };
  }, [first, groupId]);
  const [week, setWeek] = useState<WeekRow[]>([]);
  const [preWeek, setPreWeek] = useState<WeekRow[]>([]);
  const [busy, setBusy] = useState(false);
  // BATCH-LOADER (owner 2026-12-16: "Put proper loader"): while the batch is being made the form is replaced by a loader card with what is
  // being done and the seconds passed (the save lays every class on the master calendar and can take up to a minute); the form comes back,
  // as it was, if the save is refused.
  // rule-policy: technical batch-loader 2026-12-16 owner (BATCH-LOADER): display only; no configurable value.
  const [secs, setSecs] = useState(0);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    setSecs(0);
    const t = window.setInterval(() => setSecs((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, [busy]);
  // the popups: "main" = this batch's calendar, "pre" = the new PreReq batch made with a Regular batch, "reg" = the new Regular batch made with a PreReq batch
  const [popup, setPopup] = useState<"" | "reg" | "pre" | "main">("");
  const [error, setError] = useState("");
  const regHours = useSideHours(courseId, cal);
  const preHours = useSideHours(courseId, `${cal}_prereq`);
  const side = cal === "coe" ? "CoE" : "VoE";
  // the Regular batch's week is `week`, the PreReq batch's `preWeek`, whichever form is open
  const needNewPre = isReg && hasPrereq && !!info && prePick === "new";
  const needNewReg = isPre && preMode === "new";
  // a next PreReq batch of a side comes with a new Regular batch (the side's Regular batches keep the PreReq batch they follow)
  const preOnlyNew = isPre && sidePres.length > 0;
  // PAIR-PAGES (owner 2026-12-16: "Don't ask both on same page and same time we can't book"): when a second batch is made with this one
  // (a new PreReq batch with a Regular batch, or a new Regular batch with a PreReq batch), its calendar is asked on page 2, after this
  // batch's own; page 2's grid treats page 1's class times as taken (every trainer and room), and the two weeks may not share a time.
  // rule-policy: technical pair-pages 2026-12-16 owner (PAIR-PAGES): form steps only; the database checks each class's trainer and room; no configurable value.
  const [page, setPage] = useState<1 | 2 | 3>(1);
  const paired = needNewPre || needNewReg;
  const ownWeek = isPre ? preWeek : week, pairWeek = needNewPre ? preWeek : week;
  const pairName = needNewPre ? `New PreReq batch ${nextPreName}` : `New Regular batch ${nextName}`;
  const pairClash = paired ? pairWeek.find((a) => ownWeek.some((b) => b.weekday === a.weekday && toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end))) : undefined;
  const regShort = weekShort(week, regHours), preShort = weekShort(preWeek, preHours);
  const regNoStaff = week.some((w) => !w.roomId || !w.trainerId), preNoStaff = preWeek.some((w) => !w.roomId || !w.trainerId);
  const regWhy = isReg && first && !start ? "Pick the start date" : regShort || (regNoStaff ? "Pick a trainer and a room for every class" : "");
  const preWhy = preShort || (preNoStaff ? "Pick a trainer and a room for every PreReq class" : "");
  const why0 = isCU ? (week.length ? (regNoStaff ? "Pick a trainer and a room for every class" : "") : "Pick at least one class time")
    : isReg ? (hasPrereq && !info ? "Loading the PreReq batch of this side…" : regWhy || (needNewPre ? (preWhy ? `New PreReq batch: ${preWhy.charAt(0).toLowerCase()}${preWhy.slice(1)}` : "") : ""))
    : !info ? "Loading…" : !preMode ? (preOnlyNew ? "Create a new Regular batch with it" : "Link it to the Regular batches, or create a new Regular batch with it")
    : preMode === "link" && !sideRegs.length ? `There is no ${side} Regular batch to link yet`
    : preWhy || (needNewReg ? (first && !start ? "New Regular batch: pick the start date" : regShort || regNoStaff ? `New Regular batch: ${(regShort || "pick a trainer and a room for every class").replace(/^./, (c) => c.toLowerCase())}` : "") : "");
  const why = why0 || (pairClash ? `${pairName} has a class at the same time as ${ownName} (${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][pairClash.weekday - 1]}): change its calendar` : "");

  const save = async () => {
    setBusy(true); setError("");
    const r = isCU ? await supabase.rpc("catch_up_batch_create", { p_group: groupId, p_week: weekJsonWithStaff(week) }) : isReg
      ? await supabase.rpc("regular_batch_create", { p_group: groupId, p_start: first ? start : null, p_week: weekJsonWithStaff(week),
        p_prereq_batch: hasPrereq && pickedPre ? pickedPre.id : null, p_prereq_week: needNewPre ? weekJsonWithStaff(preWeek) : null })
      : await supabase.rpc("prereq_batch_create", { p_group: groupId, p_week: weekJsonWithStaff(preWeek), p_regular_batch: null,
        p_regular_week: needNewReg ? weekJsonWithStaff(week) : null, p_regular_start: needNewReg && first ? start : null, p_link_all: preMode === "link" });
    // BATCH-SAVE-WAIT (owner 2026-12-16, "Error" after Make on AUR30620: the batches were made, but laying the side's PreReq runs took
    // over two minutes and the connection gave up): when the answer is lost to a time-out, the form keeps its loader and looks for the new
    // batch every few seconds (up to 5 minutes); once it is there it is reported as made, otherwise the time-out is said plainly.
    // rule-policy: technical batch-save-wait 2026-12-16 owner (BATCH-LOADER): waiting only; no configurable value.
    if (r.error && !isCU && (r.status === 504 || r.status === 0 || !r.status || /time.?out|fetch|network|gateway/i.test(`${r.error.message} ${r.error.code ?? ""}`) || r.error.code === "57014")) {
      setSlow(true);
      for (let i = 0; i < 60; i++) {
        await new Promise((ok) => window.setTimeout(ok, 5000));
        const { data } = await supabase.rpc("prereq_side_info", { p_group: groupId });
        const d = (data ?? null) as SideInfo | null;
        const names = [...(d?.regularBatches ?? []), ...(d?.prereqBatches ?? [])].map((b) => b.name);
        if (names.includes(ownName)) {
          setBusy(false); setSlow(false);
          onMade(`${ownName} was made${paired ? ` with ${pairName.replace(/^New /, "its new ")}` : ""}. It is deactivated: activate it on its card when it should take students.`);
          return;
        }
      }
      setBusy(false); setSlow(false);
      setError(`${ownName} is taking longer than 5 minutes to be made. It may still appear in the batch list in a few minutes; check there before making it again.`);
      return;
    }
    setBusy(false);
    if (r.error) { setError(friendlyDbError(r.error)); return; }
    const out = (r.data ?? {}) as { name?: string; regularName?: string; linked?: number };
    const name = out.name ?? ownName;
    if (isCU) { onMade(`${name} was made with its class times, trainer and room. Add each student's missed unit to it from its card. It is deactivated: activate it when it should take students.`); return; }
    onMade(isReg ? `${name} was made on the master calendar${hasPrereq ? `; it follows ${pickedPre ? pickedPre.name : `its new PreReq batch ${nextPreName}`}` : ""}. It is deactivated: activate it on its card when it should take students.`
      : `${name} was made${out.regularName ? ` with ${out.regularName}` : ""}; ${out.linked ?? 0} Regular batch${out.linked === 1 ? "" : "es"} of this side follow${out.linked === 1 ? "s" : ""} it. Its classes come with each student's PreReq run. It is deactivated: activate it on its card when it should take students.`);
  };
  const grid = (which: "reg" | "pre" | "cu") => which === "cu" ? <NewBatchSlotGrid courseId={courseId} side={cal} week={week} onChange={setWeek} onStaff={() => undefined} disabled={busy} masterDays testId="new-catchup-batch-grid" from={today()} />
    : <NewBatchSlotGrid courseId={courseId} side={which === "pre" ? `${cal}_prereq` : cal} week={which === "pre" ? preWeek : week} onChange={which === "pre" ? setPreWeek : setWeek}
      onStaff={() => undefined} disabled={busy} masterDays testId={which === "pre" ? "new-prereq-batch-grid" : "new-regular-batch-grid"}
      held={paired && popup !== "main" ? ownWeek : []} heldBy={`${ownName} (page 1)`} heldAll
      from={which === "pre" ? [preFrom, today()].sort()[1] : first ? start : [beside?.start ?? "", today()].sort()[1]} />;
  let n = 0;
  const num = () => `${++n}. `;
  // one calendar step: the week picked, and the button that opens its popup grid
  const calStep = (title: string, which: "reg" | "pre", rows: WeekRow[], hint: string, testId: string, open: "main" | "reg" | "pre") => <div>
    <p className={stepTitle}>{num()}{title}</p>
    <div className="rounded-lg border border-background-200 bg-background-50 px-3 py-2">
      <WeekMini rows={miniOf(rows)} empty="Nothing picked yet" />
      <button type="button" onClick={() => setPopup(open)} data-testid={testId} disabled={busy}
        className="mt-2 inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
        <i className="ri-calendar-line" aria-hidden="true" />{rows.length ? "Change its calendar" : "Pick its calendar"}</button>
      {rows.length && hint ? <p className="mt-1 text-xs text-amber-800">{hint}</p> : null}
    </div>
  </div>;
  // FIRST-BATCH-NEXT-START (owner 2026-12-16: "doesnt make sense" to the list of 50+ unit starts): the first Regular batch is not given a start
  // to pick; it follows the master calendar from its next unit start (each student's own start comes from their enrolment).
  // rule-policy: technical first-batch-next-start 2026-12-16 owner (FIRST-BATCH-NEXT-START): the next master unit start is used; the database checks it; no configurable value.
  const startStep = (label: string) => <div>
    <p className={stepTitle}>{num()}{label}</p>
    {start && start < today() ? <p className="rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-800" data-testid="new-batch-past-start">
      <i className="ri-history-line mr-1" aria-hidden="true" />Follows the master {side} calendar from an earlier unit start: <span className="font-semibold">{fmt(start)}</span>
      {pastStarts.find((x) => x.date === start)?.units ? <span className="text-foreground-600"> ({pastStarts.find((x) => x.date === start)?.units})</span> : null}. Its classes before today are kept as past classes.</p>
    : starts.length ? <p className="rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-800" data-testid="new-batch-next-start">
      <i className="ri-calendar-check-line mr-1" aria-hidden="true" />Follows the master {side} calendar from its next unit start: <span className="font-semibold">{fmt(starts[0].date)}</span>
      {starts[0].units ? <span className="text-foreground-600"> ({starts[0].units})</span> : null}. Each student starts on the date on their enrolment.</p>
      : <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">The master {side} calendar has no unit start ahead. Add the next cycle on Master calendars first.</p>}
    {pastStarts.length ? <label className="mt-2 block text-sm text-foreground-700">Start on an earlier unit start
      <select className="mt-1 block w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm" value={start && start < today() ? start : ""} disabled={busy}
        onChange={(e) => setStart(e.target.value || (starts[0]?.date ?? ""))} data-testid="new-batch-past-pick">
        <option value="">{starts.length ? `No, the next unit start (${fmt(starts[0].date)})` : "Pick an earlier unit start"}</option>
        {pastStarts.map((x) => <option key={x.date} value={x.date}>{fmt(x.date)}{x.units ? ` · ${x.units}` : ""}</option>)}
      </select></label> : null}
  </div>;
  const besideNote = <p className="rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-800">
    <i className="ri-git-branch-line mr-1" aria-hidden="true" />Runs beside <span className="font-semibold">{beside?.name ?? "the first Regular batch"}</span> on the same units and dates
    {beside?.start ? <> ({fmt(beside.start)}{beside.end ? ` to ${fmt(beside.end)}` : ""})</> : null}, from the next class on.</p>;
  const popupTitle = popup === "pre" ? `New PreReq batch ${nextPreName}: class time, trainer and room` : popup === "reg" ? `New Regular batch ${nextName}: class time, trainer and room` : `${ownName}: class time, trainer and room`;
  const popupWhich: "reg" | "pre" | "cu" = isCU ? "cu" : popup === "pre" ? "pre" : popup === "reg" ? "reg" : isReg ? "reg" : "pre";
  // PAIR-PAGES 2 (owner 2026-12-16, after the first split: "It's still same in same page"): one question per page. Page 1: the batch type
  // and what it follows / feeds (no calendar). Page 2: this batch's start and calendar. Page 3, only when a second batch is made with it:
  // that batch's start and calendar (page 2's class times taken for every trainer and room). A batch with nothing to pick is one page.
  // rule-policy: technical pair-pages 2026-12-16 owner (PAIR-PAGES): form steps only; the database checks each class's trainer and room; no configurable value.
  const hasChoice = isPre || (isReg && hasPrereq);
  const choiceWhy = isReg ? (!info ? (infoErr ? "The PreReq batches did not load: Try again above" : "Loading the PreReq batches of this side…") : "")
    : !info ? (infoErr ? `Could not load this side's batches: ${infoErr}` : "Loading…") : !preMode ? (preOnlyNew ? "Create a new Regular batch with it" : "Link it to the Regular batches, or create a new Regular batch with it")
    : preMode === "link" && !sideRegs.length ? `There is no ${side} Regular batch to link yet` : "";
  const ownCalWhy = isReg ? regWhy : preWhy;
  const lastStep = !hasChoice ? 1 : paired ? 3 : 2;
  const choiceText = isReg ? (pickedPre ? `follows ${pickedPre.name}` : `with a new PreReq batch ${nextPreName}`) : preMode === "link" ? `linked to the ${side} Regular batches` : `with a new Regular batch ${nextName}`;
  const btn = "rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50";
  const nextBtn = (label: string, why1: string, to: 2 | 3, testId: string) => <div className="flex flex-wrap items-center justify-end gap-2">
    {why1 ? <span className="text-xs text-amber-800" data-testid="new-batch-why">{why1}</span> : null}
    <button type="button" onClick={() => setPage(to)} disabled={!!why1 || busy} data-testid={testId} title={why1 || label} className={btn}>{label}</button></div>;
  const makeBtn = <div className="flex flex-wrap items-center justify-end gap-2">
    {why ? <span className="text-xs text-amber-800" data-testid="new-batch-why">{why}</span> : null}
    <button type="button" onClick={() => void save()} disabled={!!why || busy} data-testid="new-batch-make" title={why || `Make ${ownName} now`} className={btn}>{busy ? "Saving…" : `Make ${ownName}`}</button></div>;
  const summary = (to: 1 | 2, testId: string, children: React.ReactNode) => <div className="flex flex-wrap items-start gap-2 rounded-lg border border-background-200 bg-background-50 px-3 py-2" data-testid={testId}>
    <span className="min-w-0 flex-1 text-sm">{children}</span>
    <button type="button" onClick={() => setPage(to)} disabled={busy} data-testid="new-batch-back"
      className="rounded-md border border-background-300 bg-white px-3 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50"><i className="ri-arrow-left-line mr-0.5" aria-hidden="true" />Back</button></div>;
  const ownCal = <>
    {isReg ? (first ? startStep("Start") : besideNote) : null}
    {isReg || isCU ? (isReg && first && !start ? null : calStep(`${ownName} calendar: class time, trainer and room`, "reg", week, isCU ? "" : regShort || (regNoStaff ? "Pick a trainer and a room for every class." : ""), "new-batch-main-calendar", "main"))
      : calStep(`${ownName} calendar: class time, trainer and room`, "pre", preWeek, preShort || (preNoStaff ? "Pick a trainer and a room for every class." : ""), "new-batch-main-calendar", "main")}
  </>;
  const pageView = page === 1 || !hasChoice ? <>
      <div>
        <p className={stepTitle}>{num()}Batch type</p>
        {/* TYPE-RADIOS (owner 2026-12-15: "make it radio button plz"): the batch type is a row of radio buttons. */}
        {/* // rule-policy: technical type-radios 2026-12-15 owner (TYPE-RADIOS): layout only; no configurable value. */}
        <div role="radiogroup" aria-label="Batch type" className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm" data-testid="new-batch-type">
          {([["regular", "Regular batch"], ...(hasPrereq ? [["prereq", "PreReq batch"]] : []), ["catch_up", "Catch-up batch"]] as [string, string][]).map(([k, label]) =>
            <label key={k} className={`flex items-center gap-2 ${busy ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
              <input type="radio" name="new-batch-type" value={k} checked={kind === k} disabled={busy} className="h-4 w-4 accent-primary-600"
                onChange={() => { setKind(k as "regular" | "prereq" | "catch_up"); setPage(1); setWeek([]); setPreWeek([]); setPreMode(""); setError(""); }} />
              <span className={kind === k ? "font-semibold text-foreground-950" : "text-foreground-700"}>{label}</span></label>)}
        </div>
        <p className="mt-1 text-xs text-foreground-600"><i className="ri-pause-circle-line mr-0.5" aria-hidden="true" />A new batch starts deactivated: activate it on its card when it should take students.</p>
      </div>
      {preOnlyNew ? <p role="note" data-testid="new-prereq-exists" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
        <i className="ri-information-line mr-1" aria-hidden="true" />{side} already has {sidePres.length === 1 ? "the PreReq batch" : "the PreReq batches"}{" "}
        {sidePres.map((b, i) => <span key={b.id}>{i ? ", " : ""}<Link to={`/admin/lms/batch/${b.id}`} className="font-semibold text-primary-700 underline" data-testid="new-prereq-exists-open">{b.name}</Link></span>)}.
        {" "}Its Regular batches keep the PreReq batch they follow, so a new PreReq batch is made with a new Regular batch.</p> : null}
      <p className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-950">
        <i className="ri-calendar-check-line mr-1" aria-hidden="true" />{isCU
          ? <>A Catch-up batch has no unit and no end date of its own: each student's missed unit is added to it later, with its own dates. You pick its class times and each day's trainer and room.</>
          : isReg
          ? <>Every Regular batch follows the master {side} calendar: its units and dates come from it. You pick only the class time and each day's trainer and room.</>
          : <>A PreReq batch runs each student's PreReq on its weekly class times (the master {side} PreReq calendar's units). You pick the class time and each day's trainer and room.</>}
        {" "}The batch keeps them before any student is assigned.</p>
      {hasChoice ? <>
      {isReg && hasPrereq ? <div data-testid="new-batch-prereq">
        <p className={stepTitle}>{num()}PreReq batch (this course has PreReq units: its students do them first)</p>
        {!info ? (infoErr ? <p className="text-xs text-red-700" data-testid="new-batch-side-error">Could not load the PreReq batches of this side: {infoErr}{" "}
            <button type="button" className="font-semibold underline" onClick={() => setInfoTry((n) => n + 1)}>Try again</button></p>
          : <p className="text-xs text-foreground-500">Loading the PreReq batches of this side…</p>)
          : <div className="grid gap-1.5" role="radiogroup" aria-label="PreReq batch">
            {sidePres.map((b) => <label key={b.id} className={radio(prePick === b.id)} data-testid="new-batch-prereq-pick">
              <input type="radio" name="new-reg-pre" checked={prePick === b.id} disabled={busy} onChange={() => setPrePick(b.id)} className="mt-0.5" />
              <span className="min-w-0 flex-1"><span className="font-semibold">Follows {b.name}</span>{b.active === false ? <span className="ml-1 text-xs text-foreground-500">(deactivated)</span> : null}
                <span className="block text-xs text-foreground-600">{[b.trainer, b.room].filter(Boolean).join(" · ") || "Its class times, trainer and room"}{b.regulars ? ` · followed by ${b.regulars} Regular batch${b.regulars === 1 ? "" : "es"}` : ""}</span>
                <BatchWeekMini batchId={b.id} /></span></label>)}
            <label className={radio(prePick === "new")} data-testid="new-batch-prereq-new">
              <input type="radio" name="new-reg-pre" checked={prePick === "new"} disabled={busy} onChange={() => setPrePick("new")} className="mt-0.5" data-testid="new-batch-prereq-new-radio" />
              <span className="min-w-0 flex-1"><span className="font-semibold">New PreReq batch {nextPreName}</span>
                <span className="block text-xs text-foreground-600">{sidePres.length ? "Its own class times, trainer and room, made in the same step; this Regular batch follows it." : `This ${side} side has no PreReq batch yet: it is made in the same step and this Regular batch follows it.`}</span>
                {prePick === "new" ? <span className="mt-1 block text-xs text-primary-800">Its calendar is picked after this batch's calendar, on its own page.</span> : null}</span></label>
          </div>}
      </div> : null}
      {isPre ? <div data-testid="new-batch-regular">
        <p className={stepTitle}>{num()}Regular batches it feeds (their students do the PreReq first)</p>
        {!info && infoErr ? <p className="text-xs text-red-700" data-testid="new-batch-side-error">Could not load this side's batches: {infoErr}{" "}
          <button type="button" className="font-semibold underline" onClick={() => setInfoTry((n) => n + 1)}>Try again</button></p> : null}
        <div className="grid gap-1.5" role="radiogroup" aria-label="Regular batches">
          {/* // rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): linking is offered only for the side's first PreReq batch; the database checks it; no configurable value. */}
          <label className={`${radio(preMode === "link")} ${!sideRegs.length || preOnlyNew ? "cursor-not-allowed opacity-60" : ""}`} title={preOnlyNew ? `The ${side} Regular batches already follow ${sidePres.map((b) => b.name).join(", ")}.` : !sideRegs.length ? `There is no ${side} Regular batch yet: create a new Regular batch with it.` : undefined}>
            <input type="radio" name="new-pre-mode" checked={preMode === "link"} disabled={busy || !sideRegs.length || preOnlyNew} onChange={() => { setPreMode("link"); setWeek([]); }} className="mt-0.5" data-testid="new-pre-link" />
            <span><span className="font-semibold">Link to existing Regular batches</span>
              <span className="block text-xs text-foreground-600">{preOnlyNew ? `Not available: the ${side} Regular batches already follow ${sidePres.map((b) => b.name).join(", ")}.` : sideRegs.length ? `Every Regular batch on ${side} is linked: ${sideRegs.map((b) => b.name).join(", ")}.` : `There is no ${side} Regular batch yet: create a new Regular batch with it.`}</span></span></label>
          <label className={radio(preMode === "new")}>
            <input type="radio" name="new-pre-mode" checked={preMode === "new"} disabled={busy} onChange={() => setPreMode("new")} className="mt-0.5" data-testid="new-pre-new-regular" />
            <span><span className="font-semibold">Create a new Regular batch with it: {nextName}</span>
              <span className="block text-xs text-foreground-600">Made in the same step on the master {side} calendar; it follows this PreReq batch.</span></span></label>
        </div>
        {needNewReg ? <p className="mt-1 text-xs text-primary-800">Its start and calendar are picked after this batch's calendar, on their own page.</p> : null}
      </div> : null}
      {nextBtn(`Next: ${ownName} calendar`, choiceWhy, 2, "new-batch-next")}</> : <>{ownCal}{makeBtn}</>}
    </> : page === 2 || !paired ? <>
    {summary(1, "new-batch-page1", <><span className="font-semibold">{ownName}</span> {choiceText}</>)}
    {ownCal}
    {paired ? nextBtn(`Next: ${pairName} calendar`, ownCalWhy, 3, "new-batch-next") : makeBtn}
    </> : <>
    {summary(2, "new-batch-page2", <><span className="font-semibold">{ownName}</span> {choiceText}<WeekMini rows={miniOf(ownWeek)} empty="Nothing picked yet" /></>)}
    <p className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-950"><i className="ri-information-line mr-1" aria-hidden="true" />
      {pairName} is made with {ownName}. {ownName}&rsquo;s class times are taken: only the other times, and the trainers and rooms free then, are shown.</p>
    {needNewReg ? (first ? startStep("New Regular batch: start") : besideNote) : null}
    {needNewReg ? (first && !start ? null : calStep(`${pairName} calendar: class time, trainer and room`, "reg", week, regShort || (regNoStaff ? "Pick a trainer and a room for every class." : ""), "new-pre-regular-calendar", "reg"))
      : calStep(`${pairName} calendar: class time, trainer and room`, "pre", preWeek, preShort || (preNoStaff ? "Pick a trainer and a room for every class." : ""), "new-batch-prereq-calendar", "pre")}
    {makeBtn}
    </>;
  return <div data-testid="new-batch-panel">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {tag}<span className="font-semibold text-foreground-950">{`Create batch · ${ownName}`}</span>
      <span className="ml-auto flex gap-2">
        <button type="button" onClick={onClose} disabled={busy} className="disabled:cursor-not-allowed disabled:opacity-50 rounded-md border border-background-300 bg-background-50 px-3 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100">Cancel</button>
</span>
    </div>
    <div className="space-y-4">
      {busy ? <div role="status" aria-live="polite" data-testid="new-batch-saving" className="flex flex-col items-center gap-3 rounded-xl border border-primary-200 bg-primary-50 px-4 py-8 text-center">
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" aria-hidden="true" />
        <p className="text-base font-semibold text-primary-950">Making {ownName}{paired ? ` and ${pairName.replace(/^New /, "its new ")}` : ""}…</p>
        <ul className="space-y-1 text-left text-sm text-primary-900">
          {[["Saving the class times, trainers and rooms", 0], ["Laying the classes on the master calendar", 3], ...(hasChoice ? [[isReg ? "Linking it to its PreReq batch" : "Linking it to its Regular batch", 6] as [string, number], ["Laying the PreReq runs before every master unit start", 9] as [string, number]] : [])].map(([t, at], i, all) =>
            <li key={t as string} className="flex items-center gap-2">{i < all.length - 1 && secs > (at as number) + 2 ? <i className="ri-checkbox-circle-fill text-emerald-600" aria-hidden="true" /> : secs >= (at as number) ? <i className="ri-loader-4-line animate-spin text-primary-600" aria-hidden="true" /> : <i className="ri-checkbox-blank-circle-line text-primary-300" aria-hidden="true" />}{t}</li>)}
        </ul>
        {slow ? <p className="text-sm font-semibold text-primary-900" data-testid="new-batch-slow">{hasChoice ? "Still laying the PreReq runs on the master calendar" : "Still laying the classes on the master calendar"}; it will show here once it is done.</p> : null}
        <p className="text-xs text-primary-800">{secs}s · this can take a few minutes for a long master calendar; keep this window open.</p>
      </div> : pageView}
      {popup ? <Modal open keepOpen width="max-w-5xl" title={popupTitle} onClose={() => setPopup("")}
        footer={<div className="flex flex-wrap items-center justify-end gap-2">
          {/* AUTO-MAKE (owner 2026-12-15): Save on the calendar makes the batch at once when everything is picked; otherwise it keeps the week and the form says what is still missing. */}
          {/* // rule-policy: technical auto-make 2026-12-15 owner (AUTO-MAKE): the same create calls; the database checks; no configurable value. */}
          <button type="button" onClick={() => { setPopup(""); if (!why && page === lastStep) void save(); }} disabled={busy} data-testid="new-batch-save" title={why || `Make ${ownName} now`}
            className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Saving…" : "Save"}</button></div>}>
        {grid(popupWhich)}
      </Modal> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    </div>
  </div>;
}

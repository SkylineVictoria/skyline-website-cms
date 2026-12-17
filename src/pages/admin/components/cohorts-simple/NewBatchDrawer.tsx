// BATCH-SCREENS · New batch (owner 2026-12-17): type (PreReq / Regular), CoE / VoE, name (suggested, editable), seats, and its weekly class
// times with each class's trainer and room (the database makes a batch before any student only with its week: BATCH-AT-FIRST-STUDENT).
// It never asks for a batch of the other type: PreReq and Regular batches are independent. Dates come from the master calendar.
// NEW-BATCH-WITH-STUDENT (owner 2026-12-17: "allow to transfer student to here", "or assign new student also here"): a batch holds a room
// and trainer only with a student, so New batch asks who moves in (a student of another batch of the same kind) and makes the batch with
// the move in one step (batch_make_with_student), or hands over to Place student for a student with no batch yet.
// rule-policy: technical new-batch-with-student 2026-12-17 owner (NEW-BATCH-WITH-STUDENT): who moves in; batch_make_with_student checks every rule; no configurable value.
// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): the existing regular_batch_create / prereq_batch_create; the database checks every rule; no configurable value.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";
import { useSideHours, weekJsonWithStaff, weekShort } from "@/pages/admin/lib/batchWeek";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import type { BatchView } from "@/pages/admin/lms/BatchDrawer";
import { suggestName, type BatchCardData } from "./batchData";
import { RefusalBanner } from "./batchKit";
import { btnPrimary, btnSoft, day, field, KIND_LABEL, melbourneToday, refusal, SIDE_LABEL, type Kind, type Side } from "./batchUtil";

interface SideInfo { hasPrereqUnits: boolean; prereqBatches?: { id: string; name: string }[]; regularBatches?: { id: string; name: string }[] }

type Mover = { from: { id: string; name: string }; enrolmentId: string; name: string };

export default function NewBatchDrawer({ courseId, courseLabel, side: side0, kind: kind0, taken, batches = [], onClose, onCreated, onPlace }: { courseId: string; courseLabel: string; side: Side; kind: Kind; taken: string[];
  /** the course's batches on screen (both sides): the students of the other batches of the same kind can move in */
  batches?: BatchCardData[];
  onClose: () => void; onCreated: (id: string, message: string) => void; onPlace?: () => void }) {
  const [kind, setKind] = useState<Kind>(kind0);
  const [side, setSide] = useState<Side>(side0);
  const [names, setNames] = useState<string[]>(taken);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [seats, setSeats] = useState("");
  const [group, setGroup] = useState<string | null | undefined>(undefined);
  const [info, setInfo] = useState<SideInfo | null>(null);
  const [starts, setStarts] = useState<string[]>([]);
  const [start, setStart] = useState("");
  const [week, setWeek] = useState<WeekRow[]>([]);
  // a next PreReq batch of a side: the database makes it together with a new Regular batch (its own week)
  const [pairWeek, setPairWeek] = useState<WeekRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  const [movers, setMovers] = useState<Mover[] | null>(null);
  const [mover, setMover] = useState<string>("");
  const [reason, setReason] = useState("Moved to the new batch");
  const sources = batches.filter((b) => b.kind === kind && b.side === side && b.filled > 0);
  const srcKey = sources.map((b) => b.id).join(",");
  useEffect(() => {
    let live = true;
    setMovers(null); setMover("");
    void Promise.all(sources.map((o) => supabase.rpc("batch_drawer", { p_batch: o.id }).then(({ data }) => ((data as BatchView | null)?.students ?? [])
      .map((st) => ({ from: { id: o.id, name: o.name }, enrolmentId: st.enrolmentId, name: st.name })))))
      .then((rows) => { if (live) setMovers(rows.flat().sort((a, b) => a.name.localeCompare(b.name))); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloaded when the batches listed change (srcKey), not on every new array
  }, [srcKey]);
  const moving = (movers ?? []).find((m) => `${m.from.id}:${m.enrolmentId}` === mover) ?? null;
  useEffect(() => {
    let live = true;
    setGroup(undefined); setInfo(null); setWeek([]);
    const today = melbourneToday();
    void Promise.all([
      supabase.from("cohort_groups").select("id,imported,created_at").eq("course_id", courseId).eq("calendar", side).is("archived_at", null).order("created_at"),
      supabase.from("intake_batches").select("name,code").eq("course_id", courseId).eq("calendar", side).is("archived_at", null),
      supabase.from(side === "voe" ? "course_voe_units" : "course_coe_units").select("start_date").eq("course_id", courseId).gte("start_date", today).order("start_date"),
    ]).then(async ([g, b, m]) => {
      if (!live) return;
      const groups = (g.data ?? []) as { id: string; imported: boolean | null }[];
      const gid = (groups.find((x) => !x.imported) ?? groups[0])?.id ?? null;
      setNames(((b.data ?? []) as { name: string | null; code: string | null }[]).map((x) => x.name || x.code || ""));
      const s = [...new Set(((m.data ?? []) as { start_date: string }[]).map((x) => x.start_date))];
      setStarts(s); setStart((cur) => (s.includes(cur) ? cur : s[0] ?? ""));
      if (gid) { const r = await supabase.rpc("prereq_side_info", { p_group: gid }); if (live) setInfo((r.data ?? { hasPrereqUnits: false }) as SideInfo); }
      if (live) setGroup(gid);
    });
    return () => { live = false; };
  }, [courseId, side]);
  useEffect(() => { if (!touched) setName(suggestName(kind, names)); }, [kind, names, touched]);
  useEffect(() => { setWeek([]); setPairWeek([]); }, [kind]);
  const regs = info?.regularBatches ?? [], pres = info?.prereqBatches ?? [];
  const first = kind === "regular" && !regs.length;
  const gridSide = kind === "regular" ? side : (`${side}_prereq` as const);
  const hours = useSideHours(courseId, gridSide);
  const short = weekShort(week, hours);
  const noStaff = week.some((w) => !w.roomId || !w.trainerId);
  // PREREQ-BATCH-ALONE (owner 2026-12-17: "if someone is creating prereq batch lets stick here dont ask for regular also"): a PreReq batch
  // is made on its own, without a new Regular batch (students pick any PreReq batch when placed)
  // rule-policy: technical prereq-batch-alone 2026-12-17 owner (PREREQ-BATCH-ALONE): a PreReq batch is made on its own; no configurable value.
  const paired = false;
  const pairHours = useSideHours(courseId, paired ? side : null);
  const pairShort = paired ? weekShort(pairWeek, pairHours) : "";
  const pairNoStaff = pairWeek.some((w) => !w.roomId || !w.trainerId);
  const pairName = suggestName("regular", names);
  const seatsN = seats.trim() ? Number(seats) : null;
  const seatsBad = seatsN !== null && (!Number.isInteger(seatsN) || seatsN < 1 || seatsN > 1000);
  const S = SIDE_LABEL[side];
  // what the database allows here (the reason is shown and Make stays greyed out until it is met)
  const blocked = group === undefined ? "Loading…"
    : group === null ? `${courseLabel} has no ${S} students yet: its first batch is made when you place its first student.`
    : kind === "prerequisite" && info && !info.hasPrereqUnits ? "This course has no PreReq units, so it has no PreReq batch."
    : kind === "prerequisite" && !regs.length ? `Place the first ${S} student first: its batches are made with them.`
    : kind === "regular" && info?.hasPrereqUnits && !pres.length ? `Place the first ${S} student first: its PreReq batch is made with them.`
    : first && !starts.length ? `The ${S} master calendar has no unit start ahead.` : "";
  const why = blocked || (first && !start ? "Pick the start date." : !week.length ? "Pick the class times." : short || (noStaff ? "Pick a trainer and a room for every class." : "")
    || (paired && !pairWeek.length ? `Pick the class times of ${pairName}.` : paired && (pairShort || pairNoStaff) ? `${pairName}: ${(pairShort || "pick a trainer and a room for every class").replace(/^./, (c) => c.toLowerCase())}` : "")
    || (!name.trim() ? "Give the batch a name." : seatsBad ? "Seats are a whole number from 1 to 1000." : "")
    || (!moving ? "Pick the student who moves in." : !reason.trim() ? "Give a reason for the move." : ""));

  const save = async () => {
    if (why || !group) return;
    setBusy(true); setError(null);
    if (!moving) return;
    // one transaction: the batch is made, its week booked with the trainers and rooms, and the student moved in (nothing is left half made)
    const r = await supabase.rpc("batch_make_with_student", { p_kind: kind, p_group: group, p_week: weekJsonWithStaff(week), p_start: first ? start : null,
      p_name: name.trim(), p_seats: seatsN, p_enrolment: moving.enrolmentId, p_from: moving.from.id, p_reason: reason.trim() });
    setBusy(false);
    if (r.error) { setError(refusal(r.error)); return; }
    const out = (r.data ?? {}) as { batchId?: string; name?: string };
    onCreated(out.batchId ?? "", `${out.name || name.trim() || "The batch"} was made and is active: ${moving.name} moved in from ${moving.from.name}.`);
  };
  const seg = <T extends string>(value: T, options: { id: T; label: string }[], set: (v: T) => void, test: string) => <div className="grid grid-cols-2 gap-1 rounded-xl bg-background-100 p-1" role="radiogroup">
    {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={busy} onClick={() => set(o.id)} data-testid={`${test}-${o.id}`}
      className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${value === o.id ? "bg-white text-foreground-900 shadow-sm" : "text-foreground-600"}`}>{o.label}</button>)}</div>;
  return <Drawer title="New batch" width="wide" onClose={() => { if (!busy) onClose(); }} testId="new-batch">
    {busy ? <LoadingState label={`Making ${name.trim() || "the batch"}: laying its classes on the ${S} master calendar…`} /> :
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-sm text-foreground-600">{courseLabel}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><p className="text-sm font-medium">Type</p>{seg(kind, [{ id: "prerequisite", label: KIND_LABEL.prerequisite }, { id: "regular", label: KIND_LABEL.regular }], (v) => setKind(v as Kind), "new-kind")}</div>
        <div className="space-y-1.5"><p className="text-sm font-medium">Calendar</p>{seg(side, [{ id: "coe", label: SIDE_LABEL.coe }, { id: "voe", label: SIDE_LABEL.voe }], (v) => setSide(v as Side), "new-side")}</div>
        <label className="block text-sm font-medium">Name<input className={`${field} mt-1`} value={name} maxLength={120} disabled={!!blocked} onChange={(e) => { setTouched(true); setName(e.target.value); }} data-testid="new-name" /></label>
        <label className="block text-sm font-medium">Seats<input className={`${field} mt-1`} type="number" min={1} max={1000} value={seats} disabled={!!blocked} placeholder="Room size" onChange={(e) => setSeats(e.target.value)} data-testid="new-seats" />
          <span className="mt-1 block text-xs font-normal text-foreground-500">Leave empty to use the room&rsquo;s size.</span></label>
      </div>
      {blocked && group !== undefined ? <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="new-blocked">
        <i className="ri-lock-line mt-0.5" aria-hidden="true" />{blocked}</p> : null}
      {!blocked && first ? <div className="space-y-1.5" data-testid="new-start"><p className="text-sm font-medium">Starts on <span className="font-normal text-foreground-500">(a unit start on the {S} master calendar)</span></p>
        <div className="flex flex-wrap gap-2">{starts.slice(0, 12).map((d) => <button key={d} type="button" onClick={() => setStart(d)} aria-pressed={start === d} data-testid={`new-start-${d}`}
          className={`rounded-xl border px-3 py-1.5 text-sm ${start === d ? "border-primary-400 bg-primary-50 font-semibold text-primary-800" : "border-background-300 bg-white"}`}>{day(d)}</button>)}</div></div> : null}
      {!blocked && !first && kind === "regular" ? <p className="text-xs text-foreground-600">It runs on the same {S} master-calendar units and dates as the other Regular batches.</p> : null}
      {!blocked ? <div className="space-y-1.5"><p className="text-sm font-medium">Class times, trainer and room</p>
        <NewBatchSlotGrid courseId={courseId} side={gridSide} week={week} onChange={setWeek} onStaff={() => undefined} from={first ? start : ""} testId="new-week" masterDays /></div> : null}
      {!blocked && paired ? <div className="space-y-2 rounded-2xl border border-violet-200 bg-violet-50/40 p-3" data-testid="new-pair">
        <p className="text-sm text-violet-950"><b>{S} already has {pres.map((p) => p.name).join(", ")}.</b> A next {S} PreReq batch is made together with a new Regular batch, {pairName}. Pick its class times, trainer and room too (not at the same times as above).</p>
        <NewBatchSlotGrid courseId={courseId} side={side} week={pairWeek} onChange={setPairWeek} onStaff={() => undefined} held={week} heldBy="the new PreReq batch" heldAll testId="new-pair-week" masterDays /></div> : null}
      {!blocked ? <div className="space-y-2" data-testid="new-mover"><p className="text-sm font-medium">Who moves in <span className="font-normal text-foreground-500">(a batch is active only with a student in it)</span></p>
        {!movers ? <p className="text-sm text-foreground-500">Loading students…</p>
          : !movers.length ? <p className="rounded-xl border border-dashed border-background-300 p-3 text-sm text-foreground-600">No student is in another {KIND_LABEL[kind]} batch of this course and side to move in.</p>
          : <select className={field} value={mover} onChange={(e) => setMover(e.target.value)} data-testid="new-mover-pick">
              <option value="">Pick a student</option>
              {movers.map((m) => <option key={`${m.from.id}:${m.enrolmentId}`} value={`${m.from.id}:${m.enrolmentId}`}>{m.name} · now in {m.from.name}</option>)}
            </select>}
        {moving ? <label className="block text-sm font-medium">Reason<input className={`${field} mt-1`} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} data-testid="new-mover-reason" /></label> : null}
        {onPlace ? <button type="button" className={btnSoft} onClick={onPlace} data-testid="new-place"><i className="ri-user-add-line" aria-hidden="true" />Place a new student instead</button> : null}
      </div> : null}
      <RefusalBanner error={error} onClose={() => setError(null)} />
      <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-background-200 bg-white pt-4">
        {why && !blocked && group !== undefined ? <span className="mr-auto text-xs text-amber-800" data-testid="new-why">{why}</span> : null}
        <button type="button" className={btnSoft} onClick={onClose}>Cancel</button>
        <button type="submit" className={btnPrimary} disabled={!!why} data-testid="new-save">Make batch</button>
      </div>
    </form>}
  </Drawer>;
}

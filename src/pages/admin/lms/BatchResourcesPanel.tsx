// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): a batch holds no room or trainer until students join; then one room and one trainer are
// given for the student's classes (batch_soft_sync). This panel on the batch page shows the room and trainer the batch uses now (or "No
// students yet"), lets an Admin change the room, the trainer or both for the whole batch, from a date or for one class (with an optional
// swap with the class that has the new one then), and lists the classes still without a room or trainer ("Needs attention").
// Every change goes through class_reschedule (the same room / trainer / student clash checks as Reschedule).
// rule-policy: technical resources-follow-students 2026-12-08 owner (RESOURCES-FOLLOW-STUDENTS): batch room and trainer view and change; the database checks each class. No configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";

type Cls = { id: string; session_date: string; start_time: string; end_time: string; room_id: string | null; trainer_id: string | null; soft: boolean; status: string };
type What = "room" | "trainer" | "both";
type Scope = "all" | "from" | "one";

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const hm = (t: string) => t.slice(0, 5);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
const REASONS = [{ key: "room_unavailable", label: "Room not available" }, { key: "trainer_sick", label: "Trainer not available" }, { key: "other", label: "Other" }];
const overlaps = (a: Cls, b: Cls) => a.session_date === b.session_date && a.start_time < b.end_time && b.start_time < a.end_time;

export default function BatchResourcesPanel({ batchId, canManage, onChanged }: { batchId: string; canManage: boolean; onChanged?: () => void }) {
  const [batch, setBatch] = useState<{ room_id: string | null; default_trainer_id: string | null; calendar: string | null } | null>(null);
  const [classes, setClasses] = useState<Cls[] | null>(null);
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [open, setOpen] = useState(false);
  const [what, setWhat] = useState<What>("trainer");
  const [scope, setScope] = useState<Scope>("all");
  const [from, setFrom] = useState(today());
  const [one, setOne] = useState("");
  const [roomId, setRoomId] = useState("");
  const [trainerId, setTrainerId] = useState("");
  const [reason, setReason] = useState("other");
  const [swap, setSwap] = useState(false);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<{ ok: number; failed: string[] } | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data: b }, { data: cs }] = await Promise.all([
      supabase.from("intake_batches").select("room_id, default_trainer_id, calendar").eq("id", batchId).maybeSingle(),
      supabase.from("class_sessions").select("id, session_date, start_time, end_time, room_id, trainer_id, soft, status").eq("batch_id", batchId)
        .gte("session_date", today()).eq("status", "scheduled").order("session_date").order("start_time"),
    ]);
    setBatch((b as typeof batch) ?? null);
    setClasses((cs as Cls[] | null) ?? []);
  }, [batchId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}` }))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then(setStaff).catch(() => undefined);
  }, []);

  const roomName = (id: string | null) => (id ? rooms.find((r) => r.id === id)?.name ?? "A room" : null);
  const trainerName = (id: string | null) => (id ? staff.find((t) => t.id === id)?.name ?? "A trainer" : null);
  const booked = useMemo(() => (classes ?? []).filter((c) => !c.soft), [classes]);
  const attention = booked.filter((c) => !c.room_id || !c.trainer_id);
  const empty = (classes ?? []).length - booked.length;
  const targets = scope === "one" ? booked.filter((c) => c.id === one) : scope === "from" ? booked.filter((c) => c.session_date >= from) : booked;
  const ready = targets.length > 0 && (what !== "trainer" ? !!roomId : true) && (what !== "room" ? !!trainerId : true);

  /** One class's room / trainer through class_reschedule (same date and time); returns the error message or null. */
  const setOn = async (c: Cls, room: string | null, trainer: string | null) => {
    const step = what === "room" ? "other_room" : what === "trainer" ? "other_trainer" : "another_day";
    const { error } = await supabase.rpc("class_reschedule", { p_action: "apply", p_data: { sessionId: c.id, reason, note: null, notify,
      choice: { step, date: c.session_date, start: hm(c.start_time), end: hm(c.end_time), roomId: room ?? "", trainerId: trainer ?? "" } } });
    return error ? error.message : null;
  };
  /** SWAP: the other class that has the new room / trainer then gets this class's one. */
  const swapWith = async (c: Cls, room: string | null, trainer: string | null) => {
    const { data } = await supabase.from("class_sessions").select("id, session_date, start_time, end_time, room_id, trainer_id, soft, status")
      .eq("session_date", c.session_date).eq("status", "scheduled").eq("soft", false).neq("id", c.id)
      .or([room && room !== c.room_id ? `room_id.eq.${room}` : "", trainer && trainer !== c.trainer_id ? `trainer_id.eq.${trainer}` : ""].filter(Boolean).join(","));
    const other = ((data as Cls[] | null) ?? []).find((x) => overlaps(x, c));
    if (!other) return "no class to swap with";
    const takeRoom = !!room && other.room_id === room, takeTrainer = !!trainer && other.trainer_id === trainer;
    // 1. the other class lets go, 2. this class takes the new one, 3. the other class takes this class's old one
    const e1 = await setOn(other, takeRoom ? null : other.room_id, takeTrainer ? null : other.trainer_id);
    if (e1) return e1;
    const e2 = await setOn(c, room, trainer);
    if (e2) { await setOn(other, other.room_id, other.trainer_id); return e2; }
    return setOn(other, takeRoom ? c.room_id : other.room_id, takeTrainer ? c.trainer_id : other.trainer_id);
  };
  const apply = async () => {
    if (!ready) return;
    const failed: string[] = [];
    let ok = 0;
    for (const [k, c] of targets.entries()) {
      setBusy(`Changing class ${k + 1} of ${targets.length}…`);
      const room = what === "trainer" ? c.room_id : roomId, trainer = what === "room" ? c.trainer_id : trainerId;
      let err = await setOn(c, room, trainer);
      if (err && swap) err = await swapWith(c, room, trainer);
      if (err) failed.push(`${fmt(c.session_date)} ${hm(c.start_time)}: ${err.replace(/\.$/, "")}`); else ok++;
    }
    setBusy(""); setResult({ ok, failed });
    await load(); onChanged?.();
  };

  if (!classes || !batch) return null;
  const sel = "w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";
  const nowRoom = roomName(batch.room_id), nowTrainer = trainerName(batch.default_trainer_id);
  return <section className="space-y-2 rounded-lg border border-background-200 bg-white p-3" data-testid="batch-resources-panel">
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-sm font-semibold text-foreground-900"><i className="ri-door-open-line mr-1 text-primary-600" aria-hidden="true" />Room and trainer</p>
      {!booked.length ? <span className="rounded-full bg-background-100 px-2.5 py-0.5 text-xs font-semibold text-foreground-600" data-testid="batch-no-students">No students yet</span>
        : <span className="text-sm text-foreground-700">{nowRoom ?? "No room"} · {nowTrainer ?? "No trainer"}</span>}
      {canManage && booked.length ? <button type="button" onClick={() => { setOpen((o) => !o); setResult(null); }} className="ml-auto rounded-md border border-primary-300 bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-800 hover:bg-primary-100" data-testid="batch-resources-change">
        {open ? "Close" : "Change room / trainer"}</button> : null}
    </div>
    <p className="text-xs text-foreground-500">{booked.length ? `${booked.length} upcoming class${booked.length === 1 ? "" : "es"} with students` : "The room and trainer are given when students join the batch."}{empty ? ` · ${empty} empty class${empty === 1 ? "" : "es"} (no students, nothing booked)` : ""}</p>
    {open ? <div className="space-y-2 rounded-md border border-background-200 bg-background-50 p-2.5">
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs font-semibold text-foreground-700">Change<select className={sel} value={what} onChange={(e) => setWhat(e.target.value as What)}>
          <option value="trainer">Trainer</option><option value="room">Room</option><option value="both">Room and trainer</option></select></label>
        <label className="text-xs font-semibold text-foreground-700">For<select className={sel} value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
          <option value="all">The whole batch</option><option value="from">From a date</option><option value="one">One class</option></select></label>
        {scope === "from" ? <label className="text-xs font-semibold text-foreground-700">From<input type="date" className={sel} value={from} min={today()} onChange={(e) => setFrom(e.target.value)} /></label>
          : scope === "one" ? <label className="text-xs font-semibold text-foreground-700">Class<select className={sel} value={one} onChange={(e) => setOne(e.target.value)}>
            <option value="">Pick a class</option>{booked.map((c) => <option key={c.id} value={c.id}>{fmt(c.session_date)} {hm(c.start_time)}–{hm(c.end_time)}</option>)}</select></label> : <span />}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {what !== "trainer" ? <label className="text-xs font-semibold text-foreground-700">New room<select className={sel} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
          <option value="">Pick a room</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label> : null}
        {what !== "room" ? <label className="text-xs font-semibold text-foreground-700">New trainer<select className={sel} value={trainerId} onChange={(e) => setTrainerId(e.target.value)}>
          <option value="">Pick a trainer</option>{staff.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label> : null}
        <label className="text-xs font-semibold text-foreground-700">Reason<select className={sel} value={reason} onChange={(e) => setReason(e.target.value)}>
          {REASONS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
      </div>
      <label className="flex items-center gap-2 text-xs text-foreground-700"><input type="checkbox" checked={swap} onChange={(e) => setSwap(e.target.checked)} />Swap: where the new {what === "room" ? "room" : what === "trainer" ? "trainer" : "room or trainer"} has another class then, that class gets this batch&rsquo;s one</label>
      <label className="flex items-center gap-2 text-xs text-foreground-700"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Tell the students (one message per class changed)</label>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-foreground-600">{targets.length} class{targets.length === 1 ? "" : "es"} will change. Each is checked for clashes, as in Reschedule.</span>
        <button type="button" disabled={!ready || !!busy} onClick={() => void apply()} className="ml-auto rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy || "Change"}</button>
      </div>
      {result ? <div className={`rounded-md p-2 text-xs ${result.failed.length ? "bg-amber-50 text-amber-900" : "bg-green-50 text-green-900"}`} aria-live="polite">
        <p className="font-semibold">{result.ok} changed{result.failed.length ? `, ${result.failed.length} not changed` : ""}.</p>
        {result.failed.length ? <ul className="mt-1 list-disc pl-5">{result.failed.map((f) => <li key={f}>{f}</li>)}</ul> : null}</div> : null}
    </div> : null}
    {attention.length ? <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950" data-testid="batch-needs-attention">
      <p className="font-semibold"><i className="ri-alert-line mr-1" aria-hidden="true" />Needs attention: {attention.length} class{attention.length === 1 ? " has" : "es have"} students but no {attention.some((c) => !c.room_id) && attention.some((c) => !c.trainer_id) ? "room or trainer" : attention.some((c) => !c.room_id) ? "room" : "trainer"} (nothing was free)</p>
      <ul className="mt-1.5 space-y-1">{attention.slice(0, 30).map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{fmt(c.session_date)} {hm(c.start_time)}–{hm(c.end_time)}</span>
        <span>{!c.room_id && !c.trainer_id ? "No room, no trainer" : !c.room_id ? "No room" : "No trainer"}</span>
        {canManage ? <button type="button" className="ml-auto rounded-md border border-amber-300 bg-white px-2 py-0.5 font-semibold text-amber-900 hover:bg-amber-100" onClick={() => setFixing(c.id)}>Fix</button> : null}
      </li>)}</ul>
      {attention.length > 30 ? <p className="mt-1">…and {attention.length - 30} more. Use Change room / trainer above for many at once.</p> : null}
    </div> : null}
    {fixing ? <RescheduleClassDialog sessionId={fixing} onClose={() => setFixing(null)} onDone={() => { setFixing(null); void load(); onChanged?.(); }} /> : null}
  </section>;
}

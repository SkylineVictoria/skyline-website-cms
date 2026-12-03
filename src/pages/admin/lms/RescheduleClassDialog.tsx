// CLASS-RESCHEDULE-FROM-HERE (owner, 2026-12-03: "Mark delivered needs to change to Reschedule, same hours, only one time or permanent";
// chose "One time / from here on"; Regular batches too). One time: this class moves to another date and start time (same length, so the
// same hours), room and trainer (class_reschedule apply, the rules' reasons, the students told as the rules say). From here on: this class
// and every later one of the batch on the same weekday and times move to the chosen weekday, start, room and trainer
// (class_reschedule_from_here). The database checks rooms, trainers, students, holidays and unit dates before anything moves.
import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { toMin, useWeekAvailability, WEEK_DAYS } from "@/pages/admin/lib/weekClasses";

interface Session { id: string; date: string; start: string; end: string; roomId: string | null; trainerId: string | null; unitCode: string | null; unitEnds?: string | null }
const hhmm = (t: string) => t.slice(0, 5);
const plus = (t: string, min: number) => { const m = toMin(t) + min; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const isoDow = (d: string) => { const x = new Date(`${d}T00:00:00`).getDay(); return x === 0 ? 7 : x; };
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
// rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): start times offered every 30 minutes; the database checks the room's hours. No configurable value.
const CLASS_TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
const field = "mt-1 block w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";

export default function RescheduleClassDialog({ sessionId, onClose, onDone }: { sessionId: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [s, setS] = useState<Session | null>(null);
  const [reasons, setReasons] = useState<{ key: string; label: string }[]>([]);
  const [mode, setMode] = useState<"once" | "from_here">("once");
  const [date, setDate] = useState("");
  const [weekday, setWeekday] = useState(1);
  const [start, setStart] = useState("");
  const [roomId, setRoomId] = useState("");
  const [trainerId, setTrainerId] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
    void supabase.rpc("class_reschedule", { p_action: "history", p_data: { sessionId } }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      const d = data as { session: Session; reasons: { key: string; label: string }[] | null };
      setS(d.session); setReasons(d.reasons ?? []); setReason(d.reasons?.[0]?.key ?? "");
      // RESCHEDULE-AUTO-PICK (owner, 2026-12-03: "when the admin picks a new date, the start is picked from availability, the room and
      // trainer too; no error shown"): a one-time move is from tomorrow on, inside the unit's dates.
      setDate(d.session.date > tomorrow ? d.session.date : tomorrow); setWeekday(isoDow(d.session.date)); setStart(hhmm(d.session.start));
      setRoomId(d.session.roomId ?? ""); setTrainerId(d.session.trainerId ?? "");
    });
    return () => { live = false; };
  }, [sessionId]);

  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the same length, so the same hours; no configurable value.
  const minutes = s ? toMin(hhmm(s.end)) - toMin(hhmm(s.start)) : 0;
  const end = start ? plus(start, minutes) : "";
  const wd = mode === "once" ? (date ? isoDow(date) : 1) : weekday;
  const day = mode === "once" ? date : s?.date ?? "";
  // the class's own place is not busy while it is moved
  const own = useMemo(() => (s ? [{ weekday: isoDow(s.date), start: hhmm(s.start), end: hhmm(s.end), roomId: s.roomId ?? "", trainerId: s.trainerId ?? "" }] : []), [s]);
  const av = useWeekAvailability([], day, day, [], own);
  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
  const allStarts = useMemo(() => CLASS_TIMES.filter((t) => toMin(t) + minutes <= 24 * 60), [minutes]);
  // rule-policy: technical reschedule-auto-pick 2026-12-03 owner (RESCHEDULE-AUTO-PICK): only free start times, rooms and trainers are offered and picked; the database checks again. No configurable value.
  const freeRooms = (st: string) => av.rooms.filter((r) => av.roomOpen(r.id, wd, toMin(st), toMin(st) + minutes));
  const freeTrainers = (st: string) => av.staff.filter((x) => av.trainerOpen(x.id, wd, toMin(st), toMin(st) + minutes));
  const starts = useMemo(() => (av.loaded ? allStarts.filter((st) => freeRooms(st).length > 0 && freeTrainers(st).length > 0) : allStarts),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed when the day, length or Bookings change
    [allStarts, av.loaded, wd, minutes, av.rooms, av.staff]);
  // RESCHEDULE-CASCADE (owner, 2026-12-03: "change one drop-down at a time: the rest hide and come back with only what is available for
  // that combination"): the class opens as it is now; changing the day clears the start, room and trainer; the start clears the room and
  // trainer; the room clears the trainer. Each list holds only what is free for the choices before it.
  // rule-policy: technical reschedule-cascade 2026-12-03 owner (RESCHEDULE-CASCADE): one field at a time; the later fields hide and come back with only what is free; no configurable value.
  const pickDay = (fn: () => void) => { fn(); setStart(""); setRoomId(""); setTrainerId(""); setError(""); };
  const pickStart = (v: string) => { setStart(v); setRoomId(""); setTrainerId(""); setError(""); };
  const pickRoom = (v: string) => { setRoomId(v); setTrainerId(""); setError(""); };
  // the batch's sessions in that week (the week view), the moved class shown at its new place
  const [weekRows, setWeekRows] = useState<{ id: string; date: string; start: string; end: string; roomId: string | null; trainerId: string | null }[]>([]);
  useEffect(() => {
    if (!s || !day) return;
    let live = true;
    const d = new Date(`${day}T00:00:00`); const dow = d.getDay() === 0 ? 7 : d.getDay();
    const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
    const mon = new Date(d); mon.setDate(d.getDate() - dow + 1); const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    void supabase.from("class_sessions").select("batch_id").eq("id", sessionId).maybeSingle().then(async ({ data: b }) => {
      const batch = (b as { batch_id: string | null } | null)?.batch_id;
      if (!batch) return;
      // rule-policy: technical reschedule-cascade 2026-12-03 owner (RESCHEDULE-CASCADE): the batch's week shown with the moved class; no configurable value.
      const { data } = await supabase.from("class_sessions").select("id, session_date, start_time, end_time, room_id, trainer_id").eq("batch_id", batch).neq("status", "cancelled")
        .gte("session_date", iso(mon)).lte("session_date", iso(sun)).order("session_date").order("start_time");
      if (live) setWeekRows(((data ?? []) as { id: string; session_date: string; start_time: string; end_time: string; room_id: string | null; trainer_id: string | null }[])
        .map((x) => ({ id: x.id, date: x.session_date, start: hhmm(x.start_time), end: hhmm(x.end_time), roomId: x.room_id, trainerId: x.trainer_id })));
    });
    return () => { live = false; };
  }, [s, day, sessionId]);
  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): rooms and trainers marked free from Bookings; the database checks again. No configurable value.
  const roomList = start && av.loaded ? freeRooms(start) : [];
  const trainerList = start && av.loaded ? freeTrainers(start) : [];
  const reasonLabel = reasons.find((r) => r.key === reason)?.label ?? reason;
  const tooLate = mode === "once" && !!s?.unitEnds && !!date && date > s.unitEnds.slice(0, 10);
  const ready = !tooLate && !!s && !!start && !!roomId && !!trainerId && (mode === "once" ? !!date && !!reason : !!reasonLabel.trim());

  const save = async () => {
    if (!ready || !s) return;
    setBusy(true); setError("");
    const res = mode === "once"
      // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
      ? await supabase.rpc("class_reschedule", { p_action: "apply", p_data: { sessionId, reason, note: note.trim() || null,
          choice: { step: "another_day", date, start, end, roomId, trainerId } } })
      // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the chosen move sent; the database checks it. No configurable value.
      : await supabase.rpc("class_reschedule_from_here", { p_session: sessionId, p_weekday: weekday, p_start: start, p_room: roomId, p_trainer: trainerId,
          p_reason: reasonLabel, p_note: note.trim() || null });
    setBusy(false);
    if (res.error) { setError(`It could not be moved there: ${res.error.message.replace(/\.$/, "")}. Pick another day or time.`); return; }
    if (mode === "once") onDone(`${s.unitCode ?? "Class"} moved from ${fmt(s.date)} ${hhmm(s.start)} to ${fmt(date)} ${start}–${end}.`);
    else {
      const r = res.data as { moved: number; skipped: number; first: string; last: string };
      // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
      onDone(`${r.moved} class${r.moved === 1 ? "" : "es"} moved to ${WEEK_DAYS[weekday - 1]}s ${start}–${end} (${fmt(r.first)} – ${fmt(r.last)})${r.skipped ? `; ${r.skipped} on a holiday or term break stayed as they were` : ""}.`);
    }
  };

  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
  return <Modal open title={s ? `Reschedule · ${s.unitCode ?? "class"} · ${fmt(s.date)} ${hhmm(s.start)}–${hhmm(s.end)}` : "Reschedule"} width="max-w-xl" onClose={onClose}
    footer={<div className="flex justify-end gap-2">
      <button type="button" onClick={onClose} disabled={busy} className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100">Cancel</button>
      {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
      <button type="button" onClick={() => void save()} disabled={busy || !ready} className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Moving…" : "Reschedule"}</button>
    </div>}>
    {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
    {!s ? <p className="text-sm text-foreground-500">{error || "Loading…"}</p> : <div className="space-y-3 text-sm" data-testid="reschedule-class">
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="How long">
        {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
        {([["once", "One time", "Only this class moves."], ["from_here", "From here on", `This and every later ${WEEK_DAYS[isoDow(s.date) - 1]} ${hhmm(s.start)} class of the batch move.`]] as const).map(([id, label, help]) =>
          <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)}
            className={`rounded-lg border-2 p-2.5 text-left ${mode === id ? "border-primary-500 bg-primary-50" : "border-background-200 hover:border-primary-200"}`}>
            <span className="block font-semibold text-foreground-950">{label}</span><span className="block text-xs text-foreground-600">{help}</span></button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {mode === "once" ? <label className="text-xs font-semibold text-foreground-700">New date<input type="date" className={field} value={date} min={tomorrow} max={s.unitEnds?.slice(0, 10) ?? undefined} onChange={(e) => { const v = e.target.value; pickDay(() => setDate(v)); }} /></label>
          : <label className="text-xs font-semibold text-foreground-700">Day of the week<select className={field} value={weekday} onChange={(e) => { const v = Number(e.target.value); pickDay(() => setWeekday(v)); }}>
              {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
              {WEEK_DAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>}
        {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the same hours, the end follows the start; no configurable value. */}
        <label className="text-xs font-semibold text-foreground-700">Start<select className={field} value={start} onChange={(e) => pickStart(e.target.value)}>
          <option value="">{!av.loaded ? "Reading Bookings…" : starts.length ? "Pick a free start" : "No free time that day"}</option>
          {starts.map((x) => <option key={x} value={x}>{x} – {plus(x, minutes)}</option>)}</select>
          {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
          <span className="mt-0.5 block font-normal text-foreground-500">Same hours: {minutes / 60} h, ends {end || "—"}</span></label>
        {/* // rule-policy: technical reschedule-cascade 2026-12-03 owner (RESCHEDULE-CASCADE): one field at a time; the later fields hide and come back with only what is free; no configurable value. */}
        {start ? <label className="text-xs font-semibold text-foreground-700">Room<select className={field} value={roomId} onChange={(e) => pickRoom(e.target.value)}>
          <option value="">{roomList.length ? "Pick a free room" : "No room free then"}</option>
          {(roomId && !roomList.some((r) => r.id === roomId) ? [...av.rooms.filter((r) => r.id === roomId), ...roomList] : roomList).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label> : null}
        {start && roomId ? <label className="text-xs font-semibold text-foreground-700">Trainer<select className={field} value={trainerId} onChange={(e) => { setTrainerId(e.target.value); setError(""); }}>
          <option value="">{trainerList.length ? "Pick a free trainer" : "No trainer free then"}</option>
          {(trainerId && !trainerList.some((x) => x.id === trainerId) ? [...av.staff.filter((x) => x.id === trainerId), ...trainerList] : trainerList).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label> : null}
      </div>
      {/* // rule-policy: technical reschedule-cascade 2026-12-03 owner (RESCHEDULE-CASCADE): one field at a time; the later fields hide and come back with only what is free; no configurable value. */}
      {mode === "once" && weekRows.length ? (() => {
        const rows = [...weekRows.filter((x) => x.id !== sessionId), ...(date && start ? [{ id: "new", date, start, end, roomId, trainerId }] : [])].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
        const total = rows.reduce((n, x) => n + (toMin(x.end) - toMin(x.start)) / 60, 0);
        const name = (list: { id: string; name: string }[], id: string | null) => list.find((x) => x.id === id)?.name ?? "—";
        // rule-policy: technical reschedule-cascade 2026-12-03 owner (RESCHEDULE-CASCADE): the batch's week shown with the moved class; no configurable value.
        return <div className="rounded-lg border border-background-200" data-testid="reschedule-week">
          <p className="flex justify-between border-b border-background-200 bg-background-100 px-2.5 py-1.5 text-xs font-semibold text-foreground-700"><span>That week of the batch</span><span>{total} h</span></p>
          <ul className="divide-y divide-background-100 text-xs">{rows.map((x) => <li key={x.id} className={`grid grid-cols-[5.5rem_6rem_1fr_1fr] gap-2 px-2.5 py-1.5 ${x.id === "new" ? "bg-primary-50 font-semibold text-primary-900" : ""}`}>
            <span>{new Date(`${x.date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}</span><span>{x.start}–{x.end}</span>
            <span className="truncate">{name(av.rooms, x.roomId)}</span><span className="truncate">{name(av.staff, x.trainerId)}{x.id === "new" ? " · moved here" : ""}</span></li>)}</ul>
        </div>;
      })() : null}
      <label className="block text-xs font-semibold text-foreground-700">Reason<select className={field} value={reason} onChange={(e) => setReason(e.target.value)}>
        {reasons.length ? null : <option value="">—</option>}
        {reasons.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
      {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
      <label className="block text-xs font-semibold text-foreground-700">Note (optional)<textarea rows={2} maxLength={500} className={field} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <p className="text-xs text-foreground-500">The room, trainer and students must be free, and the class stays inside its unit&rsquo;s dates; holidays and term breaks are skipped. Moved classes are kept when the master calendar is saved again.</p>
      {/* // rule-policy: technical reschedule-auto-pick 2026-12-03 owner (RESCHEDULE-AUTO-PICK): only free start times, rooms and trainers are offered and picked; the database checks again. No configurable value. */}
      {tooLate ? <p className="rounded-md bg-amber-50 p-2 text-amber-900">The unit ends {fmt(s.unitEnds!.slice(0, 10))}: pick a day up to then.</p> : null}
      {av.loaded && !starts.length ? <p className="rounded-md bg-amber-50 p-2 text-amber-900">No room and trainer are free for {minutes / 60} h that day: pick another day.</p> : null}
      {/* // rule-policy: technical reschedule-auto-pick 2026-12-03 owner (RESCHEDULE-AUTO-PICK): a refusal shown as advice, not an error; no configurable value. */}
      {error ? <p role="status" className="rounded-md bg-amber-50 p-2 text-amber-900">{error}</p> : null}
    </div>}
  </Modal>;
}

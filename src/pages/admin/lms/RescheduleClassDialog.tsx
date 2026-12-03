// CLASS-RESCHEDULE-FROM-HERE (owner, 2026-12-03: "Mark delivered needs to change to Reschedule, same hours, only one time or permanent";
// chose "One time / from here on"; Regular batches too). One time: this class moves to another date and start time (same length, so the
// same hours), room and trainer (class_reschedule apply, the rules' reasons, the students told as the rules say). From here on: this class
// and every later one of the batch on the same weekday and times move to the chosen weekday, start, room and trainer
// (class_reschedule_from_here). The database checks rooms, trainers, students, holidays and unit dates before anything moves.
import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { toMin, useWeekAvailability, WEEK_DAYS } from "@/pages/admin/lib/weekClasses";

interface Session { id: string; date: string; start: string; end: string; roomId: string | null; trainerId: string | null; unitCode: string | null }
const hhmm = (t: string) => t.slice(0, 5);
const plus = (t: string, min: number) => { const m = toMin(t) + min; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const isoDow = (d: string) => { const x = new Date(`${d}T00:00:00`).getDay(); return x === 0 ? 7 : x; };
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
// rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): start times offered every 30 minutes; the database checks the room's hours. No configurable value.
const CLASS_TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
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
      setDate(d.session.date); setWeekday(isoDow(d.session.date)); setStart(hhmm(d.session.start));
      setRoomId(d.session.roomId ?? ""); setTrainerId(d.session.trainerId ?? "");
    });
    return () => { live = false; };
  }, [sessionId]);

  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the same length, so the same hours; no configurable value.
  const minutes = s ? toMin(hhmm(s.end)) - toMin(hhmm(s.start)) : 0;
  const end = start ? plus(start, minutes) : "";
  const wd = mode === "once" ? (date ? isoDow(date) : 1) : weekday;
  const day = mode === "once" ? date : s?.date ?? "";
  const av = useWeekAvailability([], day, day);
  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
  const starts = useMemo(() => CLASS_TIMES.filter((t) => toMin(t) + minutes <= 24 * 60), [minutes]);
  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): rooms and trainers marked free from Bookings; the database checks again. No configurable value.
  const free = (kind: "room" | "trainer", id: string) => !start || (kind === "room" ? av.roomOpen(id, wd, toMin(start), toMin(end)) : av.trainerOpen(id, wd, toMin(start), toMin(end)));
  const reasonLabel = reasons.find((r) => r.key === reason)?.label ?? reason;
  const ready = !!s && !!start && !!roomId && !!trainerId && (mode === "once" ? !!date && !!reason : !!reasonLabel.trim());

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
    if (res.error) { setError(res.error.message); return; }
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
        {mode === "once" ? <label className="text-xs font-semibold text-foreground-700">New date<input type="date" className={field} value={date} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} /></label>
          : <label className="text-xs font-semibold text-foreground-700">Day of the week<select className={field} value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
              {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
              {WEEK_DAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>}
        {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the same hours, the end follows the start; no configurable value. */}
        <label className="text-xs font-semibold text-foreground-700">Start<select className={field} value={start} onChange={(e) => setStart(e.target.value)}>
          {starts.map((t) => <option key={t} value={t}>{t} – {plus(t, minutes)}</option>)}</select>
          {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
          <span className="mt-0.5 block font-normal text-foreground-500">Same hours: {minutes / 60} h, ends {end || "—"}</span></label>
        <label className="text-xs font-semibold text-foreground-700">Room<select className={field} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
          <option value="">Choose a room</option>
          {av.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}{free("room", r.id) ? "" : " (not free)"}</option>)}</select></label>
        <label className="text-xs font-semibold text-foreground-700">Trainer<select className={field} value={trainerId} onChange={(e) => setTrainerId(e.target.value)}>
          <option value="">Choose a trainer</option>
          {av.staff.map((t) => <option key={t.id} value={t.id}>{t.name}{free("trainer", t.id) ? "" : " (not free)"}</option>)}</select></label>
      </div>
      <label className="block text-xs font-semibold text-foreground-700">Reason<select className={field} value={reason} onChange={(e) => setReason(e.target.value)}>
        {reasons.length ? null : <option value="">—</option>}
        {reasons.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
      {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value. */}
      <label className="block text-xs font-semibold text-foreground-700">Note (optional)<textarea rows={2} maxLength={500} className={field} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <p className="text-xs text-foreground-500">The room, trainer and students must be free, and the class stays inside its unit&rsquo;s dates; holidays and term breaks are skipped. Moved classes are kept when the master calendar is saved again.</p>
      {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700">{error}</p> : null}
    </div>}
  </Modal>;
}

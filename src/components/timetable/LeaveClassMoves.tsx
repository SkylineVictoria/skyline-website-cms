// LEAVE-CLASS-MOVES (owner, 2026-12-06: "when trainer is taking off he has to provide reschedule his hours which are going to be missed; the
// same wizard asks for rescheduling hours and admin has to approve or reject; admin can check the hours which are rescheduled and can
// overwrite them or simply approve"). One list for both sides: the trainer's classes on the leave days, each with a new time picked from the
// times the database accepts (leave_class_slots: days, starts, rooms and trainers free then; the leaving trainer is not offered on the
// leave days). Same length, so the same hours. The trainer proposes; the admin sees the proposal and may change it before approving.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";

export interface LeaveClassMove { date: string; start: string; end: string; roomId: string | null; trainerId: string | null; room?: string | null; trainer?: string | null }
export interface LeaveClass {
  id: string; date: string; start: string; end: string; unit: string | null; unitName: string | null; batch: string | null;
  move?: (LeaveClassMove & { proposed?: { date: string; start: string; end: string }; adminChanged?: boolean }) | null;
}
interface Slot { date: string; start: string; end: string; rooms: { id: string; name: string }[]; trainers: { id: string; name: string }[] }

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const moveText = (m: LeaveClassMove) => `${day(m.date)} ${m.start}–${m.end}${m.trainer ? ` · ${m.trainer}` : ""}${m.room ? ` · ${m.room}` : ""}`;
const field = "mt-1 block w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";

function Picker({ c, from, to, profileId, value, onPick }: { c: LeaveClass; from: string; to: string; profileId?: string | null; value: LeaveClassMove | null; onPick: (m: LeaveClassMove) => void }) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [error, setError] = useState("");
  const [date, setDate] = useState(value?.date ?? "");
  const [start, setStart] = useState(value?.start ?? "");
  useEffect(() => {
    let live = true;
    // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): only the times the database accepts are offered; no configurable value.
    void supabase.rpc("leave_class_slots", { p_session: c.id, p_from: from, p_to: to, p_profile: profileId ?? null }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setSlots([]); return; }
      setSlots(((data as { slots?: Slot[] } | null)?.slots) ?? []);
    });
    return () => { live = false; };
  }, [c.id, from, to, profileId]);
  const days = useMemo(() => [...new Set((slots ?? []).map((s) => s.date))], [slots]);
  const starts = (slots ?? []).filter((s) => s.date === date);
  const slot = starts.find((s) => s.start === start) ?? null;
  const pick = (s: Slot | null, trainerId?: string, roomId?: string) => {
    if (!s) return;
    const tr = s.trainers.find((t) => t.id === (trainerId ?? value?.trainerId)) ?? s.trainers[0];
    const rm = s.rooms.find((r) => r.id === (roomId ?? value?.roomId)) ?? s.rooms[0];
    onPick({ date: s.date, start: s.start, end: s.end, trainerId: tr?.id ?? null, trainer: tr?.name ?? null, roomId: rm?.id ?? null, room: rm?.name ?? null });
  };
  // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value.
  if (slots === null) return <p className="text-xs text-foreground-500" role="status">Finding free times…</p>;
  if (error) return <p className="text-xs text-red-700" role="alert">{error}</p>;
  // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): no free time means the admin reschedules it; no configurable value.
  if (!slots.length) return <p className="text-xs text-amber-900">No free time found before the unit ends. Ask an admin to reschedule this class.</p>;
  return <div className="grid gap-2 sm:grid-cols-4">
    <label className="text-xs font-semibold text-foreground-700">New day
      <SearchableSelect className={field} value={date} onChange={(e) => { setDate(e.target.value); setStart(""); }} data-testid={`move-day-${c.id}`}>
        <option value="">Choose…</option>{days.map((d) => <option key={d} value={d}>{day(d)}</option>)}</SearchableSelect></label>
    <label className="text-xs font-semibold text-foreground-700">Start
      <SearchableSelect className={field} value={start} disabled={!date} onChange={(e) => { setStart(e.target.value); pick(starts.find((s) => s.start === e.target.value) ?? null); }} data-testid={`move-start-${c.id}`}>
        <option value="">Choose…</option>{starts.map((s) => <option key={s.start} value={s.start}>{s.start}–{s.end}</option>)}</SearchableSelect></label>
    <label className="text-xs font-semibold text-foreground-700">Trainer
      <SearchableSelect className={field} value={value?.trainerId ?? ""} disabled={!slot} onChange={(e) => pick(slot, e.target.value)}>
        {(slot?.trainers ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SearchableSelect></label>
    <label className="text-xs font-semibold text-foreground-700">Room
      <SearchableSelect className={field} value={value?.roomId ?? ""} disabled={!slot} onChange={(e) => pick(slot, undefined, e.target.value)}>
        {(slot?.rooms ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SearchableSelect></label>
  </div>;
}

/** The classes on the leave days, each with its new time (proposed or picked here). */
// rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value.
export default function LeaveClassMoves({ classes, from, to, profileId, picks, onPick, admin = false }: {
  classes: LeaveClass[]; from: string; to: string; profileId?: string | null; picks: Record<string, LeaveClassMove>;
  onPick: (sessionId: string, m: LeaveClassMove) => void; admin?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (!classes.length) return null;
  const left = classes.filter((c) => !picks[c.id] && !c.move).length;
  // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): every class on the leave days gets a new time; no configurable value.
  return <section className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3" data-testid="leave-classes" aria-labelledby="leave-classes-h">
    <h4 id="leave-classes-h" className="text-sm font-semibold text-amber-900">
      {/* // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value. */}
      {admin ? `Classes on these days (${classes.length}): check the new times, change any, then approve.`
        // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value.
        : `You teach ${classes.length === 1 ? "a class" : `${classes.length} classes`} on these days. Give ${classes.length === 1 ? "it" : "each"} a new time (same hours). ${classes.length === 1 ? "It moves" : "They move"} only when your leave is approved.`}
    </h4>
    {/* // rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): student and trainer class view states; no configurable value. */}
    {left ? <p className="text-xs font-semibold text-amber-900" role="status">{left} still need{left === 1 ? "s" : ""} a new time.</p> : null}
    <ul className="divide-y divide-amber-200 text-sm">
      {classes.map((c) => {
        const chosen = picks[c.id] ?? c.move ?? null;
        const changed = !!picks[c.id] && !!c.move;
        return <li key={c.id} className="space-y-2 py-2" data-testid={`leave-class-${c.id}`}>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground-950">{c.unit ?? "Class"}{c.unitName ? ` · ${c.unitName}` : ""}{c.batch ? <span className="font-normal text-foreground-600"> · {c.batch}</span> : null}</p>
              <p className="text-foreground-700"><span className="line-through decoration-foreground-400">{day(c.date)} {c.start}–{c.end}</span>
                {chosen ? <span className="ml-1 font-semibold text-emerald-800">→ {moveText(chosen)}</span> : <span className="ml-1 font-semibold text-amber-900">→ new time needed</span>}</p>
              {admin && c.move ? <p className="text-xs text-foreground-600">{changed ? `Trainer proposed ${moveText(c.move)}; you changed it.` : "Proposed by the trainer."}</p> : null}
            </div>
            <button type="button" onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id} data-testid={`leave-class-pick-${c.id}`}
              className="rounded-md border border-primary-500 bg-background-50 px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50">
              {open === c.id ? "Done" : chosen ? "Change" : "Pick a new time"}</button>
          </div>
          {open === c.id ? <Picker c={c} from={from} to={to} profileId={profileId} value={chosen} onPick={(m) => onPick(c.id, m)} /> : null}
        </li>;
      })}
    </ul>
  </section>;
}

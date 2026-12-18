// TRAINER-HOURS-HERE (owner, 2026-12-10: "allow to set his availability from here also"): a day of the trainer's Availability timeline
// opens this editor. It sets the trainer's hours for that weekday (every week) and, optionally, time off on that one date; it saves through
// booking_trainer_availability like Hours & time off. A trainer with no hours at all is open any time (7am-10pm): the first change keeps
// the other days at 7am-10pm so they stay open.
// TRAINER-ALL-HERE (owner, 2026-12-10: "allow trainer to be unavailable from here too and also allow to assign class"): the editor has
// Available (hours) / Not available every weekday, time off for this day or a period (from - to, with a note), the day's classes with a
// warning when the trainer will be away, and "Assign a class on this day".
// rule-policy: technical trainer-hours-here 2026-12-10 owner (TRAINER-HOURS-HERE): edits the existing hours / time off; no configurable value.
import { useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { roomAvailability, saveRoomAvailability, saveTrainerAvailability, trainerAvailability, type AvailabilityRow, type TimeOffRow } from "@/lib/bookingApi";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// rule-policy: technical trainer-hours-here 2026-12-10 owner (TRAINER-HOURS-HERE): times offered every 30 minutes; display only.
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const OPEN_ANY = { start: "07:00", end: "22:00" };
const hhmm = (t: string) => t.slice(0, 5);
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const dayLong = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const sel = "rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm";

// rule-policy: technical batch-needs-staff 2026-12-10 owner (ROOM-HOURS-HERE): display and existing calls; no configurable value.
export default function TrainerDayHours({ staffId, name, date, onClose, onSaved, onAssign, kind = "trainer" }: { staffId: string; name: string; date: string;
  onClose: () => void; onSaved: (message: string) => void; onAssign?: () => void;
  /** ROOM-HOURS-HERE (owner 2026-12-10: "allow it to change from here without jumping screens"): the same editor for a room's open hours
   *  (staffId is then the room's id). */
  kind?: "trainer" | "room" }) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const [rows, setRows] = useState<AvailabilityRow[] | null>(null);
  const [off, setOff] = useState<TimeOffRow[]>([]);
  const [ranges, setRanges] = useState<{ start: string; end: string }[]>([]);
  const [avail, setAvail] = useState(true);
  const [offKind, setOffKind] = useState<"none" | "day" | "period">("none");
  const [offTo, setOffTo] = useState(date);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // the trainer's classes of this date, warned about when they will be away
  const [classes, setClasses] = useState<{ id: string; start: string; end: string; label: string }[]>([]);
  useEffect(() => {
    // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value.
    void supabase.rpc("resource_calendar", { p_from: date, p_to: date }).then(({ data }) => setClasses(((data ?? []) as { id: string; start: string; end: string; status: string; unitCode: string | null; courseCode: string; cohortName: string | null; roomId: string | null; batch: string; trainers: { id: string }[] }[])
      // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value.
      .filter((c) => c.status !== "cancelled" && (kind === "room" ? c.roomId === staffId : c.trainers.some((t) => t.id === staffId))).sort((a, b) => a.start.localeCompare(b.start))
      .map((c) => ({ id: c.id, start: c.start, end: c.end, label: `${c.unitCode ?? c.courseCode} · ${c.cohortName ?? c.batch}` }))));
  }, [date, staffId, kind]);
  const [error, setError] = useState("");

  useEffect(() => {
    (kind === "room" ? roomAvailability(staffId) : trainerAvailability(staffId)).then((a) => {
      const all = a.availability.map((r) => ({ ...r, start: hhmm(r.start), end: hhmm(r.end) }));
      setRows(all); setOff(a.timeOff);
      const mine = all.length ? all.filter((r) => r.weekday === weekday).map((r) => ({ start: r.start, end: r.end })) : [OPEN_ANY];
      // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value.
      setRanges(mine.length ? mine : [{ start: "09:00", end: "17:00" }]); setAvail(mine.length > 0);
      const here = a.timeOff.find((o) => o.start === date);
      setOffKind(!here ? "none" : here.end === date ? "day" : "period"); setOffTo(here?.end ?? date); setNote(here?.note ?? "");
    }).catch((e) => setError(e instanceof Error ? e.message : "The hours could not be loaded."));
  }, [staffId, date, weekday, kind]);

  // a time off that started before this date stays as it is (changed under Hours & time off)
  const covering = off.find((o) => o.start < date && date <= o.end);
  const patch = (i: number, p: Partial<{ start: string; end: string }>) => setRanges(ranges.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const save = async () => {
    if (!rows) return;
    const hours = avail ? ranges : [];
    // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value.
    if (hours.some((r) => r.end <= r.start)) { setError("Each time must end after it starts."); return; }
    // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value.
    if (avail && !hours.length) { setError("Add the hours, or choose Not available."); return; }
    if (offKind === "period" && offTo < date) { setError("The time off must end on or after it starts."); return; }
    setBusy(true); setError("");
    // no hours at all = open any time: keep the other days open 7am-10pm
    const base = rows.length ? rows : [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, ...OPEN_ANY }));
    const next = [...base.filter((r) => r.weekday !== weekday), ...hours.map((r) => ({ weekday, ...r }))];
    const nextOff = [...off.filter((o) => o.start !== date), ...(offKind !== "none" ? [{ start: date, end: offKind === "day" ? date : offTo, note: note.trim() }] : [])];
    try {
      await (kind === "room" ? saveRoomAvailability(staffId, next, nextOff) : saveTrainerAvailability(staffId, next, nextOff));
      // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value.
      onSaved(`${name}: ${DAY[weekday]}s ${hours.length ? hours.map((r) => `${clock(r.start)}–${clock(r.end)}`).join(", ") : "not available"}${offKind === "day" ? `; off on ${dayLong(date)}` : offKind === "period" ? `; off ${dayLong(date)} to ${dayLong(offTo)}` : ""}.${away && classes.length ? " Their classes that day still need another trainer (Classes tab)." : ""}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); setBusy(false); }
  };

  const away = offKind !== "none" || !avail || !!covering;
  return <Modal open title={`${name} · ${dayLong(date)}`} width="max-w-md" closable={!busy} onClose={() => { if (!busy) onClose(); }}
    footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button disabled={busy || !rows} onClick={() => void save()} data-testid="trainer-day-save">{busy ? "Saving…" : "Save"}</Button></>}>
    {!rows && !error ? <LoadingState variant="list" rows={2} label="Loading hours" /> : <div className="space-y-4 text-sm" data-testid="trainer-day-hours">
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
      <section>
        <h3 className="font-semibold text-foreground-900">Every {DAY[weekday]}</h3>
        <div className="mt-1.5 flex rounded-lg bg-background-200 p-0.5 text-xs font-semibold" role="radiogroup" aria-label={`Every ${DAY[weekday]}`}>
          {([[true, "Available"], [false, "Not available"]] as const).map(([v, l]) => <button key={l} type="button" role="radio" aria-checked={avail === v} onClick={() => setAvail(v)}
            className={`flex-1 rounded-md px-3 py-1.5 ${avail === v ? "bg-white text-foreground-950 shadow-sm" : "text-foreground-600"}`} data-testid={v ? "day-available" : "day-not-available"}>{l}</button>)}</div>
        {/* // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value. */}
        {rows && !rows.length ? <p className="mt-1.5 text-xs text-foreground-600">No hours are set yet, so {name} is open any time (7am–10pm). The other days stay 7am–10pm.</p> : null}
        {avail ? <>
          <ul className="mt-2 space-y-2">{ranges.map((r, i) => <li key={i} className="flex items-center gap-2">
            <SearchableSelect aria-label="From" className={sel} value={r.start} onChange={(e) => patch(i, { start: e.target.value })}>{TIMES.map((t) => <option key={t} value={t}>{clock(t)}</option>)}</SearchableSelect>
            <span className="text-foreground-500">to</span>
            <SearchableSelect aria-label="To" className={sel} value={r.end} onChange={(e) => patch(i, { end: e.target.value })}>{TIMES.map((t) => <option key={t} value={t}>{clock(t)}</option>)}</SearchableSelect>
            {/* // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value. */}
            {ranges.length > 1 ? <button type="button" aria-label="Remove these hours" className="grid h-8 w-8 place-items-center rounded-lg text-foreground-500 hover:bg-red-50 hover:text-red-700" onClick={() => setRanges(ranges.filter((_, j) => j !== i))}><i className="ri-delete-bin-line" aria-hidden="true" /></button> : null}
          </li>)}</ul>
          <button type="button" className="mt-2 text-xs font-semibold text-primary-700 hover:underline" onClick={() => setRanges([...ranges, { start: "13:00", end: "17:00" }])}>
            {/* // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value. */}
            <i className="ri-add-line" aria-hidden="true" /> Add hours</button></>
          : <p className="mt-2 rounded-lg bg-background-100 px-3 py-2 text-xs text-foreground-700">{name} is not available on any {DAY[weekday]}.</p>}
      </section>
      <section className="border-t border-background-200 pt-3">
        <h3 className="font-semibold text-foreground-900">Time off from {dayLong(date)}</h3>
        {/* // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value. */}
        {covering ? <p className="mt-1 text-xs text-foreground-700">Already off from {dayLong(covering.start)} to {dayLong(covering.end)}{covering.note ? ` (${covering.note})` : ""}: change it under Hours &amp; time off.</p>
          : <>
            <div className="mt-1.5 space-y-1" role="radiogroup" aria-label="Time off">
              {([["none", "No time off"], ["day", "This day only"], ["period", "A period"]] as const).map(([v, l]) => <label key={v} className="flex items-center gap-2">
                <input type="radio" name="time-off" checked={offKind === v} onChange={() => setOffKind(v)} data-testid={`day-off-${v}`} />{l}</label>)}</div>
            {offKind === "period" ? <label className="mt-2 block text-xs font-semibold text-foreground-700">Last day off
              <DatePicker type="date" className="mt-1 block rounded-lg border border-background-300 px-2 py-1.5 text-sm" min={date} value={offTo} onChange={(e) => setOffTo(e.target.value)} /></label> : null}
            {offKind !== "none" ? <input className="mt-2 w-full rounded-lg border border-background-300 px-2 py-1.5 text-sm" placeholder="Note (optional), e.g. annual leave" value={note} onChange={(e) => setNote(e.target.value)} /> : null}
          </>}
      </section>
      <section className="border-t border-background-200 pt-3">
        <h3 className="font-semibold text-foreground-900">Classes on {dayLong(date)}</h3>
        {classes.length ? <ul className="mt-1 space-y-0.5 text-xs text-foreground-700">{classes.map((c) => <li key={c.id}>{clock(c.start)}–{clock(c.end)} · {c.label}</li>)}</ul>
          : <p className="mt-1 text-xs text-foreground-600">None.</p>}
        {/* // rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): trainer hours, time off and class editing through existing calls; no configurable value. */}
        {away && classes.length ? <p className="mt-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">{name} will be away: give these classes another trainer (Classes tab › Take off, or Reschedule).</p> : null}
        {onAssign ? <button type="button" className="mt-2 inline-flex items-center gap-1 rounded-lg border border-background-300 px-2.5 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50" onClick={onAssign} data-testid="day-assign-class">
          <i className="ri-add-circle-line" aria-hidden="true" />Assign a class on this day</button> : null}
      </section>
    </div>}
  </Modal>;
}

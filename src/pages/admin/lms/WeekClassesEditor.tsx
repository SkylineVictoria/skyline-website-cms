// The week of classes of a batch made by hand: the table (logic and availability in lib/weekClasses.ts).
// SESSION-AUTO-FIT (owner, 2026-12-03: "the system picks what is available from the start date; when the admin changes one, the rest is
// picked again and only what is free is shown; for every batch's session planner"): each session keeps the admin's choices while they are
// free; a session that is not free (on opening, or after a change) gets the first free start, the same length where it fits, and a free
// room and trainer. Only free times, rooms and trainers are listed. Nothing is saved until the screen's own Save.
import { useEffect, useRef, useState } from "react";
import { toMin, WEEK_DAYS, type WeekAvailability, type WeekRow } from "@/pages/admin/lib/weekClasses";

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
// rule-policy: technical session-auto-fit 2026-12-03 owner (SESSION-AUTO-FIT): a new session's length when it has none; the admin changes it. No configurable value.
const DEFAULT_MINUTES = 240;

// rule-policy: technical session-auto-fit 2026-12-03 owner (SESSION-AUTO-FIT): sessions picked from free times, rooms and trainers; no configurable value.
export default function WeekClassesTable({ week, onChange, av, disabled = false, autoFit = true, fitKey = "", hideDay = false }: { week: WeekRow[]; onChange: (next: WeekRow[]) => void; av: WeekAvailability; disabled?: boolean; autoFit?: boolean;
  /** Changes when the dates change (e.g. the start date): the sessions are picked again. */ fitKey?: string;
  /** One date's sessions (MASTER-DAY-CLASSES): every row is on that day, so the Day column is not shown. */ hideDay?: boolean }) {
  // rule-policy: technical session-auto-fit 2026-12-03 owner (SESSION-AUTO-FIT): the first free start, the same length where it fits, a free room and trainer; no configurable value.
  const fitRow = (i: number, r: WeekRow): WeekRow => {
    if (!av.loaded) return r;
    const len = r.start && r.end && r.end > r.start ? toMin(r.end) - toMin(r.start) : DEFAULT_MINUTES;
    const s0 = r.start ? toMin(r.start) : -1, e0 = r.end ? toMin(r.end) : -1;
    if (s0 >= 0 && e0 > s0 && r.roomId && r.trainerId && av.roomFree(r.roomId, i, r.weekday, s0, e0) && av.trainerFree(r.trainerId, i, r.weekday, s0, e0)
      && av.startTimes(r, i).includes(r.start) && av.endTimes(r, i).includes(r.end)) return r;
    const open = { ...r, roomId: "", trainerId: "" };
    const starts = av.startTimes(open, i);
    const start = r.start && starts.includes(r.start) ? r.start : starts[0] ?? "";
    if (!start) return { ...r, start: "", end: "", roomId: "", trainerId: "" };
    const ends = av.endTimes({ ...open, start }, i);
    const want = hhmm(toMin(start) + len);
    const end = r.end && r.end > start && ends.includes(r.end) ? r.end : ends.includes(want) ? want : [...ends].filter((t) => toMin(t) <= toMin(start) + len).pop() ?? ends[0] ?? "";
    const s = toMin(start), e = end ? toMin(end) : s;
    const rooms = av.rooms.filter((x) => av.roomFree(x.id, i, r.weekday, s, e));
    const staff = av.staff.filter((x) => av.trainerFree(x.id, i, r.weekday, s, e));
    return { ...r, start, end, roomId: rooms.some((x) => x.id === r.roomId) ? r.roomId : rooms[0]?.id ?? "", trainerId: staff.some((x) => x.id === r.trainerId) ? r.trainerId : staff[0]?.id ?? "" };
  };
  // ROW-CASCADE (owner, 2026-12-03: "if the admin changes any session the row goes blank, and comes back one drop-down at a time"): a change
  // clears every field after it in the row (Day, Kind, Start, End, Room, Trainer); each next list holds only what is free for the ones before.
  // rule-policy: technical row-cascade 2026-12-03 owner (ROW-CASCADE): the order of a session's fields; no configurable value.
  const ORDER: (keyof WeekRow)[] = ["weekday", "type", "start", "end", "roomId", "trainerId"];
  const setRow = (i: number, patch: Partial<WeekRow>) => onChange(week.map((r, k) => {
    if (k !== i) return r;
    const field = ORDER.find((f) => f in patch) ?? "trainerId";
    const cleared = Object.fromEntries(ORDER.slice(ORDER.indexOf(field) + 1).filter((f) => f !== "type").map((f) => [f, ""])) as Partial<WeekRow>;
    return { ...r, ...cleared, ...patch };
  }));
  // on opening (once Bookings are read) and when the dates change: every session that is not free is picked again
  const [adjusted, setAdjusted] = useState(0);
  const fitted = useRef("");
  useEffect(() => {
    if (!autoFit || disabled || !av.loaded || !week.length) return;
    const key = `${week.length}|${fitKey}`;
    if (fitted.current === key) return;
    fitted.current = key;
    let changed = 0;
    const next = week.map((r, i) => { const f = fitRow(i, r); if (f.start !== r.start || f.end !== r.end || f.roomId !== r.roomId || f.trainerId !== r.trainerId) changed++; return f; });
    if (changed) { setAdjusted(changed); onChange(next); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitted once per opening / availability window
  }, [autoFit, disabled, av.loaded, av.rooms, av.staff, week.length, fitKey]);

  const cell = "rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm";
  return <div className="overflow-x-auto rounded-lg border border-background-200 bg-background-50">
    {/* // rule-policy: technical session-auto-fit 2026-12-03 owner (SESSION-AUTO-FIT): the sessions picked again are named; no configurable value. */}
    {adjusted ? <p className="border-b border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-sky-900" role="status"><i className="ri-magic-line mr-1" aria-hidden="true" />{adjusted} session{adjusted === 1 ? " was" : "s were"} moved to a free time, room or trainer. Check them, then save.</p> : null}
    <table className="w-full min-w-[760px] text-left text-sm"><thead className="text-xs uppercase text-foreground-500"><tr>
      {hideDay ? null : <th className="px-2 py-1.5">Day</th>}<th className="px-2 py-1.5">Kind</th><th className="px-2 py-1.5">Start</th><th className="px-2 py-1.5">End</th><th className="px-2 py-1.5">Room</th><th className="px-2 py-1.5">Trainer</th><th /></tr></thead>
      <tbody>{week.map((w, i) => <tr key={i} className="border-t border-background-100">
        {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
        {hideDay ? null : <td className="px-2 py-1"><select aria-label="Day" disabled={disabled} className={cell} value={w.weekday} onChange={(e) => setRow(i, { weekday: Number(e.target.value) })}>{WEEK_DAYS.map((d, k) => <option key={d} value={k + 1}>{d}</option>)}</select></td>}
        <td className="px-2 py-1"><select aria-label="Kind" disabled={disabled} className={cell} value={w.type} onChange={(e) => setRow(i, { type: e.target.value as WeekRow["type"] })}><option value="theory">Theory</option><option value="practical">Practical</option><option value="assessment">Assessment</option></select></td>
        {(() => {
          // Only free times, rooms and trainers are listed (SESSION-AUTO-FIT); a picked one that is not free is picked again.
          const starts = av.startTimes({ ...w, roomId: "", trainerId: "" }, i), ends = w.start ? av.endTimes({ ...w, roomId: "", trainerId: "" }, i) : [];
          const s = w.start ? toMin(w.start) : -1, e = w.end ? toMin(w.end) : -1, timed = s >= 0 && e > s;
          const freeRooms = av.rooms.filter((r) => !timed || av.roomFree(r.id, i, w.weekday, s, e));
          const freeStaff = av.staff.filter((t) => !timed || av.trainerFree(t.id, i, w.weekday, s, e));
          const withCurrent = (list: string[], v: string) => (v && !list.includes(v) && !autoFit ? [v, ...list] : list);
          return <>
            <td className="px-2 py-1"><select aria-label="Start time" disabled={disabled} className={cell} value={w.start} onChange={(ev) => setRow(i, { start: ev.target.value })}>
              <option value="">{starts.length ? "Pick a start" : "No free time"}</option>{withCurrent(starts, w.start).map((t) => <option key={t} value={t}>{t}</option>)}</select></td>
            <td className="px-2 py-1"><select aria-label="End time" className={cell} value={w.end} disabled={disabled || !w.start} onChange={(ev) => setRow(i, { end: ev.target.value })}>
              <option value="">—</option>{withCurrent(ends, w.end).map((t) => <option key={t} value={t}>{t}</option>)}</select></td>
            <td className="px-2 py-1"><select aria-label="Room" disabled={disabled || !w.end} className={cell} value={w.roomId} onChange={(ev) => setRow(i, { roomId: ev.target.value })}><option value="">{!w.end ? "—" : freeRooms.length ? "Pick a room" : "No room free then"}</option>
              {freeRooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></td>
            <td className="px-2 py-1"><select aria-label="Trainer" disabled={disabled || !w.roomId} className={cell} value={w.trainerId} onChange={(ev) => setRow(i, { trainerId: ev.target.value })}><option value="">{!w.roomId ? "—" : freeStaff.length ? "Pick a trainer" : "No trainer free then"}</option>
              {freeStaff.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></td>
          </>;
        })()}
        <td className="px-2 py-1 text-right">{week.length > 1 && !disabled ? <button type="button" aria-label="Remove this class" className="text-red-700 hover:underline" onClick={() => onChange(week.filter((_, k) => k !== i))}>✕</button> : null}</td>
      </tr>)}</tbody></table>
    {disabled ? null : <button type="button" className="m-2 text-sm font-semibold text-primary-700 hover:underline"
      onClick={() => { const base: WeekRow = week.length ? { ...week[week.length - 1], weekday: hideDay ? week[week.length - 1].weekday : Math.min(7, week[week.length - 1].weekday + 1) } : { weekday: 1, start: "09:00", end: "13:00", type: "theory", roomId: "", trainerId: "" };
        onChange([...week, autoFit ? fitRow(week.length, base) : base]); }}>+ Add a Session</button>}
  </div>;
}

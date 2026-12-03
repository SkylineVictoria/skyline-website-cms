// The week of classes of a batch made by hand: the table (logic and availability in lib/weekClasses.ts).
import { toMin, WEEK_DAYS, type WeekAvailability, type WeekRow } from "@/pages/admin/lib/weekClasses";

export default function WeekClassesTable({ week, onChange, av, disabled = false }: { week: WeekRow[]; onChange: (next: WeekRow[]) => void; av: WeekAvailability; disabled?: boolean }) {
  const setRow = (i: number, patch: Partial<WeekRow>) => onChange(week.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const cell = "rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm";
  return <div className="overflow-x-auto rounded-lg border border-background-200 bg-background-50">
    <table className="w-full min-w-[760px] text-left text-sm"><thead className="text-xs uppercase text-foreground-500"><tr>
      <th className="px-2 py-1.5">Day</th><th className="px-2 py-1.5">Kind</th><th className="px-2 py-1.5">Start</th><th className="px-2 py-1.5">End</th><th className="px-2 py-1.5">Room</th><th className="px-2 py-1.5">Trainer</th><th /></tr></thead>
      <tbody>{week.map((w, i) => <tr key={i} className="border-t border-background-100">
        <td className="px-2 py-1"><select aria-label="Day" disabled={disabled} className={cell} value={w.weekday} onChange={(e) => setRow(i, { weekday: Number(e.target.value) })}>{WEEK_DAYS.map((d, k) => <option key={d} value={k + 1}>{d}</option>)}</select></td>
        <td className="px-2 py-1"><select aria-label="Kind" disabled={disabled} className={cell} value={w.type} onChange={(e) => setRow(i, { type: e.target.value as WeekRow["type"] })}><option value="theory">Theory</option><option value="practical">Practical</option><option value="assessment">Assessment</option></select></td>
        {(() => {
          // Only free times, rooms and trainers are listed; a picked one that is no longer free stays, marked, so it can be changed.
          const starts = av.startTimes(w, i), ends = av.endTimes(w, i);
          const s = w.start ? toMin(w.start) : -1, e = w.end ? toMin(w.end) : -1, timed = s >= 0 && e > s;
          const freeRooms = av.rooms.filter((r) => !timed || av.roomFree(r.id, i, w.weekday, s, e));
          const freeStaff = av.staff.filter((t) => !timed || av.trainerFree(t.id, i, w.weekday, s, e));
          const keep = <T extends { id: string },>(list: T[], all: T[], id: string) => (id && !list.some((x) => x.id === id) ? [...list, ...all.filter((x) => x.id === id)] : list);
          return <>
            <td className="px-2 py-1"><select aria-label="Start time" disabled={disabled} className={cell} value={w.start} onChange={(ev) => { const v = ev.target.value; setRow(i, { start: v, end: w.end > v ? w.end : "" }); }}>
              <option value="">—</option>{(w.start && !starts.includes(w.start) ? [w.start, ...starts] : starts).map((t) => <option key={t} value={t}>{t}{starts.includes(t) ? "" : " (not free)"}</option>)}</select></td>
            <td className="px-2 py-1"><select aria-label="End time" className={cell} value={w.end} disabled={disabled || !w.start} onChange={(ev) => setRow(i, { end: ev.target.value })}>
              <option value="">—</option>{(w.end && !ends.includes(w.end) ? [w.end, ...ends] : ends).map((t) => <option key={t} value={t}>{t}{ends.includes(t) ? "" : " (not free)"}</option>)}</select></td>
            <td className="px-2 py-1"><select aria-label="Room" disabled={disabled} className={cell} value={w.roomId} onChange={(ev) => setRow(i, { roomId: ev.target.value })}><option value="">{freeRooms.length ? "Pick a room" : "No room free then"}</option>
              {keep(freeRooms, av.rooms, w.roomId).map((r) => <option key={r.id} value={r.id}>{r.name}{freeRooms.some((x) => x.id === r.id) ? "" : " (not free)"}</option>)}</select></td>
            <td className="px-2 py-1"><select aria-label="Trainer" disabled={disabled} className={cell} value={w.trainerId} onChange={(ev) => setRow(i, { trainerId: ev.target.value })}><option value="">{freeStaff.length ? "Pick a trainer" : "No trainer free then"}</option>
              {keep(freeStaff, av.staff, w.trainerId).map((t) => <option key={t.id} value={t.id}>{t.name}{freeStaff.some((x) => x.id === t.id) ? "" : " (not available)"}</option>)}</select></td>
          </>;
        })()}
        <td className="px-2 py-1 text-right">{week.length > 1 && !disabled ? <button type="button" aria-label="Remove this class" className="text-red-700 hover:underline" onClick={() => onChange(week.filter((_, k) => k !== i))}>✕</button> : null}</td>
      </tr>)}</tbody></table>
    {disabled ? null : <button type="button" className="m-2 text-sm font-semibold text-primary-700 hover:underline"
      onClick={() => onChange(week.length ? [...week, { ...week[week.length - 1], weekday: Math.min(7, week[week.length - 1].weekday + 1) }] : [{ weekday: 1, start: "09:00", end: "13:00", type: "theory", roomId: "", trainerId: "" }])}>+ Add a Session</button>}
  </div>;
}

// SESSION-WEEK-GRID (owner, 2026-12-03, sketch: "Can we create session view like this and open one at time"): a batch's week of
// classes as a grid, days across (Mon–Sun) and Morning / Afternoon / Evening down, one box per session. Tapping a box opens that
// session alone (Type, Time, Location, Trainer; Day too); an empty slot adds a session there. On a phone the grid turns round (days
// down, the three parts of the day across) so it fits. Logic and availability stay in lib/weekClasses.ts.
import { useState, type ReactNode } from "react";
import { toMin, WEEK_DAYS, type WeekAvailability, type WeekRow } from "@/pages/admin/lib/weekClasses";

export interface SessionLabel { room?: string | null; trainer?: string | null; unit?: string | null }

const KIND: Record<string, string> = { theory: "Theory", practical: "Practical", assessment: "Assessment" };
const KIND_TONE: Record<string, string> = { theory: "border-sky-300 bg-sky-50", practical: "border-emerald-300 bg-emerald-50", assessment: "border-amber-300 bg-amber-50" };
// rule-policy: technical session-week-periods 2026-12-03 owner (SESSION-WEEK-GRID): Morning before 12:00, Afternoon to 17:00, Evening from 17:00 place a box on the grid; display only. No configurable value.
const PERIODS = [{ key: "morning", label: "Morning", from: 0, start: "09:00", end: "13:00" }, { key: "afternoon", label: "Afternoon", from: 12 * 60, start: "13:00", end: "17:00" }, { key: "evening", label: "Evening", from: 17 * 60, start: "18:00", end: "21:00" }];
const periodOf = (w: WeekRow) => { const m = w.start ? toMin(w.start) : 0; return m >= PERIODS[2].from ? 2 : m >= PERIODS[1].from ? 1 : 0; };
const clock = (t: string) => { if (!t) return "—"; const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };

export default function WeekClassesTable({ week, onChange, av, disabled = false, readOnly = false, labels, onOpen }: {
  week: WeekRow[]; onChange: (next: WeekRow[]) => void; av: WeekAvailability; disabled?: boolean;
  /** Shown only: a box opens its details, nothing can be changed or added. */
  readOnly?: boolean;
  /** Names to show when the lists of rooms and trainers are not loaded (a saved week). */
  labels?: (i: number) => SessionLabel;
  /** Called when a box is opened (e.g. to start a draft of the week). */
  onOpen?: (i: number) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const editable = !readOnly && !disabled;
  const setRow = (i: number, patch: Partial<WeekRow>) => onChange(week.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const roomName = (w: WeekRow, i: number) => av.rooms.find((r) => r.id === w.roomId)?.name ?? labels?.(i).room ?? null;
  const trainerName = (w: WeekRow, i: number) => av.staff.find((t) => t.id === w.trainerId)?.name ?? labels?.(i).trainer ?? null;
  const at = (day: number, p: number) => week.map((w, i) => ({ w, i })).filter(({ w }) => w.weekday === day && periodOf(w) === p).sort((a, b) => a.w.start.localeCompare(b.w.start));
  const show = (i: number) => { setOpen((o) => (o === i ? null : i)); if (open !== i) onOpen?.(i); };
  const add = (day: number, p: number) => {
    const per = PERIODS[p];
    const base: WeekRow = { weekday: day, start: "", end: "", type: week[week.length - 1]?.type ?? "theory", roomId: "", trainerId: "" };
    // The first free start in that part of the day (else its usual time); the end as long as is free, up to the usual end.
    const starts = av.startTimes(base, week.length).filter((t) => periodOf({ ...base, start: t }) === p);
    const start = starts.includes(per.start) ? per.start : starts[0] ?? per.start;
    const ends = av.endTimes({ ...base, start }, week.length);
    const end = ends.filter((t) => t <= per.end).pop() ?? ends[0] ?? per.end;
    onChange([...week, { ...base, start, end }]);
    setOpen(week.length);
    onOpen?.(week.length);
  };

  const box = (w: WeekRow, i: number) => {
    const sel = open === i, lab = labels?.(i);
    return <button key={i} type="button" onClick={() => show(i)} aria-expanded={sel} data-testid="week-session-box"
      className={`w-full rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition ${KIND_TONE[w.type] ?? "border-background-300 bg-background-50"} ${sel ? "ring-2 ring-primary-500" : "hover:ring-1 hover:ring-primary-300"}`}>
      {/* // rule-policy: technical week-session-numbers 2026-12-03 owner (WEEK-SESSION-NUMBERS): "Session 1, 2, 3…" labels the week's sessions in order; display only, no configurable value. */}
      <span className="block font-semibold text-foreground-900">{clock(w.start)}–{clock(w.end)}</span>
      <span className="block truncate text-foreground-700">{lab?.unit ?? KIND[w.type] ?? w.type}</span>
      <span className="block truncate text-foreground-600">{roomName(w, i) ?? "No room"}</span>
      <span className="block truncate text-foreground-600">{trainerName(w, i) ?? "No trainer"}</span>
    </button>;
  };
  const cell = (day: number, p: number) => {
    const items = at(day, p);
    return <div className="flex min-h-[3.25rem] flex-col gap-1">
      {items.map(({ w, i }) => box(w, i))}
      {editable && !items.length ? <button type="button" onClick={() => add(day, p)} aria-label={`Add a session on ${WEEK_DAYS[day - 1]} ${PERIODS[p].label.toLowerCase()}`}
        className="flex min-h-[3.25rem] w-full items-center justify-center rounded-md border border-dashed border-background-300 text-lg text-foreground-400 hover:border-primary-400 hover:text-primary-600">+</button> : null}
    </div>;
  };

  const sel = open !== null && open < week.length ? week[open] : null;
  const input = "w-full rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm";
  const editor = () => {
    if (!sel || open === null) return null;
    const i = open, w = sel, lab = labels?.(i);
    const head = <div className="flex items-center gap-2">
      <p className="text-sm font-semibold text-foreground-900">Session {i + 1} · {WEEK_DAYS[w.weekday - 1]} {PERIODS[periodOf(w)].label.toLowerCase()}{lab?.unit ? ` · ${lab.unit}` : ""}</p>
      <button type="button" onClick={() => setOpen(null)} aria-label="Close this session" className="ml-auto rounded px-2 text-foreground-500 hover:bg-background-200">✕</button>
    </div>;
    if (!editable) return <div className="space-y-2 rounded-lg border border-primary-200 bg-primary-50/40 p-3" data-testid="week-session-editor">
      {head}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-4">
        <div><dt className="text-[11px] uppercase text-foreground-500">Type</dt><dd>{KIND[w.type] ?? w.type}</dd></div>
        <div><dt className="text-[11px] uppercase text-foreground-500">Time</dt><dd>{clock(w.start)} – {clock(w.end)}</dd></div>
        <div><dt className="text-[11px] uppercase text-foreground-500">Location</dt><dd>{roomName(w, i) ?? "—"}</dd></div>
        <div><dt className="text-[11px] uppercase text-foreground-500">Trainer</dt><dd>{trainerName(w, i) ?? "—"}</dd></div>
      </dl>
    </div>;
    // Only free times, rooms and trainers are listed; a picked one that is no longer free stays, marked, so it can be changed.
    const starts = av.startTimes(w, i), ends = av.endTimes(w, i);
    const s = w.start ? toMin(w.start) : -1, e = w.end ? toMin(w.end) : -1, timed = s >= 0 && e > s;
    const freeRooms = av.rooms.filter((r) => !timed || av.roomFree(r.id, i, w.weekday, s, e));
    const freeStaff = av.staff.filter((t) => !timed || av.trainerFree(t.id, i, w.weekday, s, e));
    const keep = <T extends { id: string },>(list: T[], all: T[], id: string) => (id && !list.some((x) => x.id === id) ? [...list, ...all.filter((x) => x.id === id)] : list);
    const field = (label: string, el: ReactNode) => <label className="block text-xs font-semibold text-foreground-700">{label}<span className="mt-1 block font-normal">{el}</span></label>;
    return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50/40 p-3" data-testid="week-session-editor">
      {head}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {field("Trainer", <select aria-label="Trainer" className={input} value={w.trainerId} onChange={(ev) => setRow(i, { trainerId: ev.target.value })}><option value="">{freeStaff.length ? "Pick a trainer" : "No trainer free then"}</option>
          {keep(freeStaff, av.staff, w.trainerId).map((t) => <option key={t.id} value={t.id}>{t.name}{freeStaff.some((x) => x.id === t.id) ? "" : " (not available)"}</option>)}</select>)}
        {field("Location", <select aria-label="Room" className={input} value={w.roomId} onChange={(ev) => setRow(i, { roomId: ev.target.value })}><option value="">{freeRooms.length ? "Pick a room" : "No room free then"}</option>
          {keep(freeRooms, av.rooms, w.roomId).map((r) => <option key={r.id} value={r.id}>{r.name}{freeRooms.some((x) => x.id === r.id) ? "" : " (not free)"}</option>)}</select>)}
        {field("Type", <select aria-label="Kind" className={input} value={w.type} onChange={(ev) => setRow(i, { type: ev.target.value as WeekRow["type"] })}><option value="theory">Theory</option><option value="practical">Practical</option><option value="assessment">Assessment</option></select>)}
        {field("Day", <select aria-label="Day" className={input} value={w.weekday} onChange={(ev) => setRow(i, { weekday: Number(ev.target.value) })}>{WEEK_DAYS.map((d, k) => <option key={d} value={k + 1}>{d}</option>)}</select>)}
        {field("Starts", <select aria-label="Start time" className={input} value={w.start} onChange={(ev) => { const v = ev.target.value; setRow(i, { start: v, end: w.end > v ? w.end : "" }); }}>
          <option value="">—</option>{(w.start && !starts.includes(w.start) ? [w.start, ...starts] : starts).map((t) => <option key={t} value={t}>{t}{starts.includes(t) ? "" : " (not free)"}</option>)}</select>)}
        {field("Ends", <select aria-label="End time" className={input} value={w.end} disabled={!w.start} onChange={(ev) => setRow(i, { end: ev.target.value })}>
          <option value="">—</option>{(w.end && !ends.includes(w.end) ? [w.end, ...ends] : ends).map((t) => <option key={t} value={t}>{t}{ends.includes(t) ? "" : " (not free)"}</option>)}</select>)}
      </div>
      <div className="flex items-center gap-2">
        {week.length > 1 ? <button type="button" className="text-sm font-semibold text-red-700 hover:underline" onClick={() => { onChange(week.filter((_, k) => k !== i)); setOpen(null); }}>Remove this session</button> : null}
        <button type="button" onClick={() => setOpen(null)} className="ml-auto rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700">Done</button>
      </div>
    </div>;
  };

  return <div className="space-y-2">
    {/* Phone: days down, the three parts of the day across. */}
    <div className="overflow-hidden rounded-lg border border-background-200 bg-background-50 sm:hidden">
      <table className="w-full table-fixed text-sm"><thead className="bg-background-100 text-[11px] uppercase text-foreground-500"><tr>
        <th className="w-11 px-1 py-1.5" />{PERIODS.map((p) => <th key={p.key} className="px-1 py-1.5 text-left">{p.label}</th>)}</tr></thead>
        <tbody>{WEEK_DAYS.map((d, k) => <tr key={d} className="border-t border-background-200 align-top">
          <th className="px-1 py-1.5 text-left text-xs font-semibold text-foreground-800">{d}</th>
          {PERIODS.map((p, pi) => <td key={p.key} className="px-0.5 py-1">{cell(k + 1, pi)}</td>)}
        </tr>)}</tbody></table>
    </div>
    {/* Wider screens: as the sketch, days across and Morning / Afternoon / Evening down. */}
    <div className="hidden overflow-x-auto rounded-lg border border-background-200 bg-background-50 sm:block">
      <table className="w-full min-w-[640px] table-fixed text-sm"><thead className="bg-background-100 text-[11px] uppercase text-foreground-500"><tr>
        <th className="w-20 px-2 py-1.5" />{WEEK_DAYS.map((d) => <th key={d} className="px-1 py-1.5 text-left">{d}</th>)}</tr></thead>
        <tbody>{PERIODS.map((p, pi) => <tr key={p.key} className="border-t border-background-200 align-top">
          <th className="px-2 py-1.5 text-left text-xs font-semibold text-foreground-800">{p.label}</th>
          {WEEK_DAYS.map((d, k) => <td key={d} className="px-1 py-1">{cell(k + 1, pi)}</td>)}
        </tr>)}</tbody></table>
    </div>
    {editor()}
    {editable && !week.length ? <p className="text-xs text-foreground-500">Tap + in a day&rsquo;s morning, afternoon or evening to add a session.</p> : null}
  </div>;
}

// PICK-THE-WEEK (owner 2026-12-08: "give the admin the choice to pick the 20 h in a popup; only show what is available, CoE 20 h and VoE 40 h"):
// the week is picked as 4-hour blocks (morning, afternoon, evening of each day). Only blocks with a room and a trainer free then (Bookings) can
// be ticked, never more than the week's hours; each picked block gets a room and a trainer chosen from the free ones. "Use this week" needs
// exactly the week's hours and a room and trainer on every block.
// rule-policy: technical pick-the-week 2026-12-08 owner (PICK-THE-WEEK): 4-hour blocks 9-1, 1-5, 6-10 up to the week's hours (COE-WEEK-CAP); no configurable value.
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { toMin, WEEK_DAYS, type WeekAvailability, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { type CourseRef } from "@/pages/admin/lib/courseTrainers";
import { useCourseOnly } from "@/pages/admin/lib/courseLocations";
import { TENTATIVE_TIP } from "@/pages/admin/lib/tentative";
import { useOverlayRoot } from "@/router/recordDrawerCore";
import SearchableSelect from "@/components/ui/SearchableSelect";

const BLOCKS = [
  { key: "am", label: "Morning", start: "09:00", end: "13:00", text: "9am–1pm" },
  { key: "pm", label: "Afternoon", start: "13:00", end: "17:00", text: "1pm–5pm" },
  { key: "ev", label: "Evening", start: "18:00", end: "22:00", text: "6pm–10pm" },
] as const;
const BLOCK_HOURS = 4;
type Pick = { day: number; block: number; roomId: string; trainerId: string };
const keyOf = (day: number, block: number) => `${day}-${block}`;
// SHARED-COLOUR (owner 2026-12-08): a picked block whose room or trainer is pencilled (shared with a tentative class) shows in violet.
const SHARED_ON = "data-[shared=1]:border-violet-600 data-[shared=1]:bg-violet-600";
const SHARED_ROW = "bg-violet-50";

// rule-policy: technical resources-follow-students 2026-12-08 owner (RESOURCES-FOLLOW-STUDENTS): days and times only, rooms and trainers given when students join; no configurable value.
export default function WeekPickDialog({ av, target, kindLabel, current, onUse, onClose, course, timesOnly = false }: {
  av: WeekAvailability; target: number; kindLabel: string; current: WeekRow[]; onUse: (rows: WeekRow[]) => void; onClose: () => void;
  /** COURSE-ONLY-PICKS: the course whose chosen rooms and trainers are the only ones listed. */ course?: CourseRef;
  /** RESOURCES-FOLLOW-STUDENTS: days and times only (the course wizard); rooms and trainers are given when students join. */ timesOnly?: boolean;
}) {
  const overlayRoot = useOverlayRoot();
  // COURSE-ONLY-PICKS (owner 2026-12-08): only the course's chosen rooms and trainers (none in a times-only week).
  const own = useCourseOnly(av, course);
  const rooms = timesOnly ? av.rooms : own.rooms, staff = timesOnly ? av.staff : own.staff;
  const freeRooms = (day: number, b: number) => rooms.filter((r) => av.roomOpen(r.id, day, toMin(BLOCKS[b].start), toMin(BLOCKS[b].end)));
  const freeStaff = (day: number, b: number) => staff.filter((t) => av.trainerOpen(t.id, day, toMin(BLOCKS[b].start), toMin(BLOCKS[b].end)));
  // The blocks of the week already set are ticked again when still free (their room and trainer kept when free).
  const [picks, setPicks] = useState<Pick[]>(() => current.flatMap((w) => {
    const b = BLOCKS.findIndex((x) => x.start === w.start && x.end === w.end);
    if (b < 0) return [];
    return [{ day: w.weekday, block: b, roomId: w.roomId, trainerId: w.trainerId }];
  }));
  const hours = picks.length * BLOCK_HOURS;
  const full = hours >= target;
  const free = useMemo(() => {
    const m: Record<string, boolean> = {};
    for (let d = 1; d <= 7; d++) BLOCKS.forEach((_, b) => { m[keyOf(d, b)] = freeRooms(d, b).length > 0 && freeStaff(d, b).length > 0; });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed when Bookings are read
  }, [av.loaded, rooms, staff]);
  const toggle = (day: number, b: number) => {
    const on = picks.some((p) => p.day === day && p.block === b);
    if (on) { setPicks(picks.filter((p) => !(p.day === day && p.block === b))); return; }
    if (full || !free[keyOf(day, b)]) return;
    // A room and trainer free then, the ones already used this week first (one trainer for the week where possible).
    const rooms = freeRooms(day, b), staff = freeStaff(day, b);
    const usedRoom = picks.map((p) => p.roomId).find((id) => rooms.some((r) => r.id === id));
    const usedTrainer = picks.map((p) => p.trainerId).find((id) => staff.some((t) => t.id === id));
    setPicks([...picks, { day, block: b, roomId: usedRoom ?? rooms[0]?.id ?? "", trainerId: usedTrainer ?? staff[0]?.id ?? "" }]
      .sort((x, y) => x.day - y.day || x.block - y.block));
  };
  const setPick = (p: Pick, patch: Partial<Pick>) => setPicks(picks.map((x) => (x === p ? { ...x, ...patch } : x)));
  const roomOk = (p: Pick) => !!p.roomId && freeRooms(p.day, p.block).some((r) => r.id === p.roomId);
  const trainerOk = (p: Pick) => !!p.trainerId && freeStaff(p.day, p.block).some((t) => t.id === p.trainerId);
  const span = (bi: number) => [toMin(BLOCKS[bi].start), toMin(BLOCKS[bi].end)] as const;
  const roomShared = (day: number, bi: number, id: string) => !!id && av.pencilled("room", id, day, ...span(bi));
  const trainerShared = (day: number, bi: number, id: string) => !!id && av.pencilled("trainer", id, day, ...span(bi));
  const pickShared = (p: Pick) => roomShared(p.day, p.block, p.roomId) || trainerShared(p.day, p.block, p.trainerId);
  const missing = timesOnly ? 0 : picks.filter((p) => !roomOk(p) || !trainerOk(p)).length;
  const why = !av.loaded ? "Reading Bookings…" : hours < target ? `Pick ${target - hours} h more (${(target - hours) / BLOCK_HOURS} block${target - hours === BLOCK_HOURS ? "" : "s"}).` : missing ? `Pick a room and trainer for ${missing} block${missing === 1 ? "" : "s"}.` : "";
  const use = () => {
    if (why) return;
    onUse(picks.map((p) => ({ weekday: p.day, start: BLOCKS[p.block].start, end: BLOCKS[p.block].end, type: "theory" as const, roomId: p.roomId, trainerId: p.trainerId })));
  };
  const sel = "w-full rounded-md border border-background-300 bg-white px-2 py-1 text-xs";
  return createPortal(<div className="popup-drawer fixed inset-0 z-[85] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
    <div role="dialog" aria-modal="true" aria-label={`Pick the ${kindLabel} week`} data-testid="week-pick-dialog" onClick={(e) => e.stopPropagation()}
      className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:max-w-3xl sm:rounded-2xl">
      <header className="flex items-center gap-2 border-b border-background-200 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-heading text-base font-semibold text-foreground-950">Pick the {kindLabel} week: {target} h</p>
          <p className="text-xs text-foreground-600">Tick free 4-hour blocks until the week has {target} h. {timesOnly ? "The room and trainer are given when students join the batch." : "Only blocks where one of this course's rooms and trainers is free are shown."}</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-sm font-bold ${hours === target ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"}`} data-testid="week-pick-hours">{hours} of {target} h</span>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded px-2 text-lg text-foreground-500 hover:bg-background-100">✕</button>
      </header>
      <div className="space-y-4 overflow-y-auto p-4">
        {!av.loaded ? <p className="text-sm text-foreground-600">Reading Bookings…</p> : <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] table-fixed text-xs">
            <thead><tr><th className="w-20" />{WEEK_DAYS.map((d) => <th key={d} className="px-1 py-1 text-left font-semibold uppercase text-foreground-500">{d}</th>)}</tr></thead>
            <tbody>{BLOCKS.map((b, bi) => <tr key={b.key}>
              <th className="px-1 py-1 text-left align-top font-semibold text-foreground-800">{b.label}<span className="block font-normal text-foreground-500">{b.text}</span></th>
              {WEEK_DAYS.map((d, k) => {
                const day = k + 1, on = picks.some((p) => p.day === day && p.block === bi), ok = free[keyOf(day, bi)];
                const mine = picks.find((p) => p.day === day && p.block === bi), shared = !!mine && pickShared(mine);
                if (!ok && !on) return <td key={d} className="p-0.5"><div className="flex h-11 items-center justify-center rounded-md bg-background-100 text-[11px] text-foreground-400" title="No room or trainer free then">Not free</div></td>;
                return <td key={d} className="p-0.5"><button type="button" aria-pressed={on} disabled={!on && full} onClick={() => toggle(day, bi)} data-testid={`week-pick-${day}-${b.key}`}
                  title={shared ? TENTATIVE_TIP : !on && full ? `The week already has ${target} h` : undefined} data-shared={shared ? "1" : undefined}
                  // rule-policy: technical shared-colour 2026-12-08 owner (SHARED-COLOUR): shared picks shown in violet; display only, no configurable value.
                  className={`${SHARED_ON} flex h-11 w-full items-center justify-center gap-1 rounded-md border text-[11px] font-semibold transition ${on ? "border-primary-600 bg-primary-600 text-white" : "border-dashed border-primary-300 bg-white text-primary-800 hover:bg-primary-50 disabled:cursor-not-allowed disabled:border-background-200 disabled:text-foreground-300"}`}>
                  {on ? <><i className="ri-check-line" aria-hidden="true" />{BLOCK_HOURS} h</> : "+ Free"}{shared && <span aria-hidden="true">✎</span>}</button></td>;
              })}
            </tr>)}</tbody>
          </table>
          {timesOnly ? null : <p className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-foreground-600">
            <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-primary-600" aria-hidden="true" />Picked, free</span>
            <span className="inline-flex items-center gap-1" title={TENTATIVE_TIP}><span className="inline-block h-3 w-3 rounded-sm bg-violet-600" aria-hidden="true" />Picked, shared (pencilled in by another course, may be taken)</span>
          </p>}
        </div>}
        {picks.length && !timesOnly ? <section>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-foreground-500">Room and trainer of each block (this course's, free then)</h3>
          <ul className="divide-y divide-background-100 rounded-lg border border-background-200">
            {picks.map((p) => {
              const rooms = freeRooms(p.day, p.block), staff = freeStaff(p.day, p.block), shared = pickShared(p);
              // rule-policy: technical shared-colour 2026-12-08 owner (SHARED-COLOUR): shared picks shown in violet; display only, no configurable value.
              return <li key={keyOf(p.day, p.block)} className={`grid items-center gap-2 px-3 py-2 sm:grid-cols-[9rem_1fr_1fr_auto] ${shared ? SHARED_ROW : ""}`} data-shared={shared ? "1" : undefined}>
                <span className="text-sm font-semibold text-foreground-900">{WEEK_DAYS[p.day - 1]} {BLOCKS[p.block].text}{shared && <span className="block text-[11px] font-semibold text-violet-700" title={TENTATIVE_TIP}>✎ Shared · may be taken</span>}</span>
                <SearchableSelect aria-label={`Room for ${WEEK_DAYS[p.day - 1]} ${BLOCKS[p.block].label}`} className={`${sel} ${roomOk(p) ? "" : "border-red-400"}`} value={roomOk(p) ? p.roomId : ""} onChange={(e) => setPick(p, { roomId: e.target.value })}>
                  <option value="">Pick a room</option>{rooms.map((r) => <option key={r.id} value={r.id} title={roomShared(p.day, p.block, r.id) ? TENTATIVE_TIP : undefined}>{r.name}{roomShared(p.day, p.block, r.id) ? " ✎ Shared · may be taken" : ""}</option>)}</SearchableSelect>
                <SearchableSelect aria-label={`Trainer for ${WEEK_DAYS[p.day - 1]} ${BLOCKS[p.block].label}`} className={`${sel} ${trainerOk(p) ? "" : "border-red-400"}`} value={trainerOk(p) ? p.trainerId : ""} onChange={(e) => setPick(p, { trainerId: e.target.value })}>
                  <option value="">Pick a trainer</option>{staff.map((t) => <option key={t.id} value={t.id} title={trainerShared(p.day, p.block, t.id) ? TENTATIVE_TIP : undefined}>{t.name}{trainerShared(p.day, p.block, t.id) ? " ✎ Shared · may be taken" : ""}</option>)}</SearchableSelect>
                <button type="button" onClick={() => toggle(p.day, p.block)} className="text-xs font-semibold text-red-700 hover:underline">Remove</button>
              </li>;
            })}
          </ul>
        </section> : null}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-background-200 px-4 py-3">
        <span className="text-xs text-amber-800">{why}</span>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-background-300 px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100">Cancel</button>
          <button type="button" disabled={!!why} onClick={use} data-testid="week-pick-use" className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Use this week</button>
        </div>
      </footer>
    </div>
  </div>, overlayRoot);
}

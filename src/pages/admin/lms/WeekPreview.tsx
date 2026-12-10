// SUGGEST-WEEK + AUTO-PARALLEL-BATCH (owner 2026-12-08): one Week preview for the suggested master week and an extra batch's week.
// Mobile first: a list grouped by day; each block shows its time, kind, room, trainer and status (Free / Shared · may be taken / Clash with
// dates). Time, room and trainer are edited in place (rooms and trainers from course_room_candidates / course_trainer_candidates for the
// block's next date) and a block can be removed. Blocks without a room or trainer show why; they are fixed or removed before saving.
// rule-policy: technical suggest-week 2026-12-08 owner (SUGGEST-WEEK): suggestion of rooms, trainers and times from the course's links; no configurable value.
import { useState } from "react";
import { courseRoomCandidates, useCourseChoice, type RoomCandidate } from "@/pages/admin/lib/courseLocations";
import { courseTrainerCandidates, type TrainerCandidate } from "@/pages/admin/lib/courseTrainers";
import { DAY_NAMES, blockHours, nextDateFor, type WeekBlock } from "@/pages/admin/lib/weekSuggest";

const TYPE_LABEL: Record<WeekBlock["type"], string> = { theory: "Theory", practical: "Practical", assessment: "Assessment" };
const TYPE_TONE: Record<WeekBlock["type"], string> = {
  theory: "bg-sky-100 text-sky-800", practical: "bg-amber-100 text-amber-900", assessment: "bg-violet-100 text-violet-800" };
const shortDate = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtH = (n: number) => String(Math.round(n * 10) / 10);

export function StatusTag({ block }: { block: WeekBlock }) {
  if (!block.roomId || !block.trainerId) return <span className="rounded-full border border-red-300 bg-red-50 px-2 py-0.5 text-2xs font-semibold text-red-700">Not filled</span>;
  if (block.status === "clash") return <span className="rounded-full border border-red-300 bg-red-50 px-2 py-0.5 text-2xs font-semibold text-red-700"
    title={block.clashDates.join(", ")}>Clash{block.clashDates.length ? ` · ${block.clashDates.slice(0, 3).map(shortDate).join(", ")}${block.clashDates.length > 3 ? "…" : ""}` : ""}</span>;
  if (block.status === "shared") return <span className="rounded-full border border-dashed border-amber-400 bg-amber-50 px-2 py-0.5 text-2xs font-semibold text-amber-800">Shared · may be taken</span>;
  if (block.status === "changed") return <span className="rounded-full border border-background-300 bg-background-100 px-2 py-0.5 text-2xs font-semibold text-foreground-700">Changed by you</span>;
  return <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-2xs font-semibold text-emerald-800">Free</span>;
}

function BlockCard({ block, courseId, from, seats, disabled, onChange, onRemove }: { block: WeekBlock; courseId: string; from: string | null; seats: number | null;
  disabled: boolean; onChange: (b: WeekBlock) => void; onRemove: () => void }) {
  const [rooms, setRooms] = useState<RoomCandidate[] | null>(null);
  const [trainers, setTrainers] = useState<TrainerCandidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const date = nextDateFor(block.weekday, from);
  // free rooms and trainers for this block's first date and times, loaded when a picker is opened (again after a time change)
  const load = () => {
    if (loading || rooms || !block.start || !block.end || block.end <= block.start) return;
    setLoading(true); setError("");
    void Promise.all([courseRoomCandidates(courseId, block.type, date, block.start, block.end, seats), courseTrainerCandidates(courseId, date, block.start, block.end)])
      .then(([r, t]) => { setRooms(r); setTrainers(t); })
      .catch((e) => setError(e instanceof Error ? e.message : "Rooms and trainers could not be loaded."))
      .finally(() => setLoading(false));
  };
  const setTime = (k: "start" | "end", v: string) => { setRooms(null); setTrainers(null); onChange({ ...block, [k]: v, status: "changed", clashDates: [] }); };
  // COURSE-ROOMS-ONLY / COURSE-TRAINERS-ONLY (owner 2026-12-08): only the rooms and trainers chosen for the course in Course setup.
  const choice = useCourseChoice({ courseId });
  const ownRooms = (rooms ?? []).filter((r) => !choice.places || (!!r.locationId && choice.places.has(r.locationId)));
  const ownTrainers = (trainers ?? []).filter((t) => !choice.trainers || choice.trainers.has(t.staffId));
  const roomOpts = [...(block.roomId && !ownRooms.some((r) => r.roomId === block.roomId) ? [{ roomId: block.roomId, name: block.roomName || "Current room", locationName: "", tier: 0 }] : []),
    ...ownRooms];
  // rule-policy: technical course-rooms-only 2026-12-08 owner (COURSE-ROOMS-ONLY): only the course's chosen rooms are offered; no configurable value.
  const trOpts = [...(block.trainerId && !ownTrainers.some((t) => t.staffId === block.trainerId) ? [{ staffId: block.trainerId, name: block.trainerName || "Current trainer", weekHours: 0, maxHours: 0, tier: 0 }] : []),
    ...ownTrainers];
  const missing = !block.roomId || !block.trainerId;
  const input = "w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm disabled:bg-background-100";
  return <li className={"rounded-lg border p-2.5 " + (missing || block.status === "clash" ? "border-red-200 bg-red-50/40" : "border-background-200 bg-white")} data-testid="week-block">
    <div className="flex flex-wrap items-center gap-2">
      <input type="time" aria-label={`${DAY_NAMES[block.weekday - 1]} start`} className="w-[6.5rem] rounded-md border border-background-300 px-2 py-1 text-sm" value={block.start} disabled={disabled}
        onChange={(e) => setTime("start", e.target.value)} />
      <span aria-hidden="true" className="text-foreground-500">–</span>
      <input type="time" aria-label={`${DAY_NAMES[block.weekday - 1]} end`} className="w-[6.5rem] rounded-md border border-background-300 px-2 py-1 text-sm" value={block.end} disabled={disabled}
        onChange={(e) => setTime("end", e.target.value)} />
      <span className={"rounded-full px-2 py-0.5 text-2xs font-semibold " + TYPE_TONE[block.type]}>{TYPE_LABEL[block.type]}</span>
      <span className="text-2xs text-foreground-500">{fmtH(blockHours(block))} h</span>
      <span className="ml-auto"><StatusTag block={block} /></span>
    </div>
    <div className="mt-2 grid gap-2 sm:grid-cols-2">
      <label className="text-2xs font-semibold text-foreground-600">Room
        <select className={input} value={block.roomId} disabled={disabled} onFocus={load} onMouseDown={load}
          onChange={(e) => { const r = roomOpts.find((x) => x.roomId === e.target.value); onChange({ ...block, roomId: e.target.value, roomName: r?.name ?? "", status: "changed", clashDates: [] }); }}>
          <option value="">{loading ? "Loading free rooms…" : "Pick a room"}</option>
          {roomOpts.map((r) => <option key={r.roomId} value={r.roomId}>{r.name}{r.locationName ? ` · ${r.locationName}` : ""}{r.tier === 1 ? " ★" : ""}</option>)}
        </select>
      </label>
      <label className="text-2xs font-semibold text-foreground-600">Trainer
        <select className={input} value={block.trainerId} disabled={disabled} onFocus={load} onMouseDown={load}
          onChange={(e) => { const t = trOpts.find((x) => x.staffId === e.target.value); onChange({ ...block, trainerId: e.target.value, trainerName: t?.name ?? "", status: "changed", clashDates: [] }); }}>
          <option value="">{loading ? "Loading free trainers…" : "Pick a trainer"}</option>
          {trOpts.map((t) => <option key={t.staffId} value={t.staffId}>{t.name}{t.maxHours ? ` · ${fmtH(t.weekHours)}/${fmtH(t.maxHours)} h` : ""}</option>)}
        </select>
      </label>
    </div>
    {block.reason && missing ? <p className="mt-1.5 text-xs text-red-700">{block.reason}</p> : null}
    {rooms && !ownRooms.length ? <p className="mt-1.5 text-xs text-amber-800">No room of the course is free on {shortDate(date)} at this time.</p> : null}
    {trainers && !ownTrainers.length ? <p className="mt-1.5 text-xs text-amber-800">No course trainer is free on {shortDate(date)} at this time.</p> : null}
    {error ? <p role="alert" className="mt-1.5 text-xs text-red-700">{error}</p> : null}
    {!disabled ? <div className="mt-1.5 text-right"><button type="button" className="text-xs font-semibold text-red-700 hover:underline" onClick={onRemove}>Remove</button></div> : null}
  </li>;
}

export default function WeekPreview({ blocks, onChange, courseId, from = null, seats = null, disabled = false }: {
  blocks: WeekBlock[]; onChange: (b: WeekBlock[]) => void; courseId: string; from?: string | null; seats?: number | null; disabled?: boolean }) {
  const days = [...new Set(blocks.map((b) => b.weekday))].sort((a, b) => a - b);
  if (!blocks.length) return <p className="rounded-md border border-background-200 bg-background-50 p-3 text-sm text-foreground-600">No classes in this week.</p>;
  return <div className="space-y-3" data-testid="week-preview">
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-2xs text-foreground-600">
      <span><b className="text-emerald-700">Free</b>: nothing booked then</span>
      <span><b className="text-amber-800">Shared · may be taken</b>: only pencilled classes of empty batches</span>
      <span><b className="text-red-700">Clash</b>: booked classes on the dates shown</span>
    </p>
    {days.map((d) => <section key={d} aria-label={DAY_NAMES[d - 1]}>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">{DAY_NAMES[d - 1]}</h4>
      <ul className="space-y-2">
        {blocks.filter((b) => b.weekday === d).sort((a, b) => a.start.localeCompare(b.start)).map((b) =>
          <BlockCard key={b.key} block={b} courseId={courseId} from={from} seats={seats} disabled={disabled}
            onChange={(nb) => onChange(blocks.map((x) => (x.key === b.key ? nb : x)))} onRemove={() => onChange(blocks.filter((x) => x.key !== b.key))} />)}
      </ul>
    </section>)}
  </div>;
}

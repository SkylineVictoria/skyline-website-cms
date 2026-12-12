// SUGGEST-WEEK + AUTO-PARALLEL-BATCH (owner 2026-12-08, steps 5 and 6 of resource links): the suggested master week of a course and the
// week of an extra batch beside a full one, from the course's rooms and trainers (master_week_suggest / parallel_week_suggest, read-only).
// rule-policy: technical suggest-week 2026-12-08 owner (SUGGEST-WEEK): suggestion of rooms, trainers and times from the course's links; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import type { MasterCalendar, WeekSession } from "@/pages/admin/lib/masterWeek";

export type BlockType = "theory" | "practical" | "assessment";
/** free: nothing in the way; clash: booked classes on some dates; changed: picked by hand. */
// rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): busy means busy, nothing is shared or tentative; display only, no configurable value.
export type BlockStatus = "free" | "clash" | "changed";
export interface WeekBlock {
  key: string; weekday: number; start: string; end: string; type: BlockType;
  roomId: string; roomName: string; trainerId: string; trainerName: string;
  status: BlockStatus; clashDates: string[]; reason?: string;
}
export interface Unfilled { weekday: number | null; start: string | null; reason: string }
export interface MasterSuggestion {
  blocks: WeekBlock[]; weeklyHours: number; targetHours: number; unfilled: Unfilled[]; notes: string[]; from: string;
  hasConfirmedTrainers: boolean; hasConfirmedLocations: boolean;
}
export interface ParallelSuggestion {
  sourceBatchId: string; sourceName: string; groupId: string; courseId: string; type: "regular" | "prerequisite";
  name: string; seats: number | null; blocks: WeekBlock[]; unfilled: Unfilled[]; checkProblem: string | null;
}
export type TimeOfDay = "any" | "morning" | "afternoon" | "evening";
export const TIMES_OF_DAY: { value: TimeOfDay; label: string }[] = [
  { value: "any", label: "Any time" }, { value: "morning", label: "Morning 9–1" }, { value: "afternoon", label: "Afternoon 1–6" }, { value: "evening", label: "Evening 5–9" }];
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

interface RawBlock { weekday: number; start?: string; end?: string; startTime?: string; endTime?: string; type?: string; roomId?: string | null; roomName?: string | null;
  trainerId?: string | null; trainerName?: string | null; status?: string; clashDates?: string[] | null }
interface RawUnfilled { weekday: number | null; start?: string | null; startTime?: string | null; reason: string }

let seq = 0;
const toBlock = (r: RawBlock): WeekBlock => ({
  key: `b${++seq}`, weekday: Number(r.weekday), start: (r.start ?? r.startTime ?? "").slice(0, 5), end: (r.end ?? r.endTime ?? "").slice(0, 5),
  type: (r.type === "practical" || r.type === "assessment" ? r.type : "theory"), roomId: r.roomId ?? "", roomName: r.roomName ?? "",
  // rule-policy: technical no-sharing-left 2026-12-12 owner (NO-SHARING-LEFT): busy means busy, nothing is shared or tentative; display only, no configurable value.
  trainerId: r.trainerId ?? "", trainerName: r.trainerName ?? "", status: (r.status === "clash" ? "clash" : "free") as BlockStatus,
  clashDates: r.clashDates ?? [] });
const toUnfilled = (u: RawUnfilled): Unfilled => ({ weekday: u.weekday ?? null, start: (u.start ?? u.startTime ?? null)?.slice(0, 5) ?? null, reason: u.reason });

/** Each unfilled reason on its block (same day and start), the rest (no block, e.g. "add a day") listed apart. */
function attach(blocks: WeekBlock[], unfilled: Unfilled[]) {
  const rest: Unfilled[] = [];
  for (const u of unfilled) {
    const b = blocks.find((x) => x.weekday === u.weekday && x.start === u.start);
    if (b) b.reason = u.reason; else rest.push(u);
  }
  return rest;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export async function masterWeekSuggest(courseId: string, calendar: MasterCalendar, opts: { preferredTime: TimeOfDay; days: number[]; keepExisting: boolean }): Promise<MasterSuggestion> {
  const r = await rpc<{ sessions: RawBlock[]; weeklyHours: number; targetHours: number; unfilled: RawUnfilled[]; notes: string[]; from: string;
    hasConfirmedTrainers: boolean; hasConfirmedLocations: boolean }>("master_week_suggest", { p_course: courseId, p_calendar: calendar, p_options: opts });
  const blocks = (r.sessions ?? []).map(toBlock);
  const unfilled = attach(blocks, (r.unfilled ?? []).map(toUnfilled));
  return { blocks, unfilled, weeklyHours: Number(r.weeklyHours), targetHours: Number(r.targetHours), notes: r.notes ?? [], from: r.from,
    hasConfirmedTrainers: !!r.hasConfirmedTrainers, hasConfirmedLocations: !!r.hasConfirmedLocations };
}

export async function parallelWeekSuggest(groupId: string, type: "regular" | "prerequisite" = "regular"): Promise<ParallelSuggestion> {
  const r = await rpc<{ sourceBatchId: string; sourceName: string; groupId: string; courseId: string; type: "regular" | "prerequisite"; name: string; seats: number | null;
    week: RawBlock[]; unfilled: RawUnfilled[]; checkProblem: string | null }>("parallel_week_suggest", { p_group: groupId, p_type: type });
  const blocks = (r.week ?? []).map(toBlock);
  const unfilled = attach(blocks, (r.unfilled ?? []).map(toUnfilled));
  return { ...r, blocks, unfilled };
}

/** parallel_batch_add with the edited week; returns the new batch's id. */
export const parallelBatchAdd = (groupId: string, type: "regular" | "prerequisite", name: string, seats: number | null, blocks: WeekBlock[]) =>
  rpc<{ batchId: string; name: string; classes: number }>("parallel_batch_add", { p_group: groupId, p_type: type, p_name: name, p_seats: seats,
    p_week: blocks.map((b) => ({ weekday: b.weekday, startTime: b.start, endTime: b.end, type: b.type, roomId: b.roomId, trainerId: b.trainerId })) });

export const blockHours = (b: Pick<WeekBlock, "start" | "end">) => {
  const m = (t: string) => { const [h, mi] = t.split(":").map(Number); return h * 60 + (mi || 0); };
  return Math.max(0, m(b.end) - m(b.start)) / 60;
};
export const weekHours = (blocks: WeekBlock[]) => Math.round(blocks.reduce((n, b) => n + blockHours(b), 0) * 100) / 100;
/** What still stops a save: a block without a room or trainer, an end before its start, two blocks overlapping on a day. */
export function blockProblems(blocks: WeekBlock[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    const at = `${WEEKDAYS[b.weekday - 1]} ${b.start}`;
    if (!b.start || !b.end || b.end <= b.start) out.push(`${at}: the end time must be after the start.`);
    if (!b.roomId) out.push(`${at}: pick a room${b.reason ? ` (${b.reason})` : ""}.`);
    if (!b.trainerId) out.push(`${at}: pick a trainer${b.reason ? ` (${b.reason})` : ""}.`);
  }
  for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
    const a = blocks[i], c = blocks[j];
    if (a.weekday === c.weekday && a.start < c.end && c.start < a.end) out.push(`${WEEKDAYS[a.weekday - 1]}: ${a.start} and ${c.start} overlap.`);
  }
  return [...new Set(out)];
}
export const toSessions = (blocks: WeekBlock[]): WeekSession[] =>
  [...blocks].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start))
    .map((b) => ({ weekday: b.weekday, start: b.start, end: b.end, type: b.type, roomId: b.roomId, trainerId: b.trainerId }));

/** The first date on or after `from` falling on the ISO weekday (the date the pickers check). */
export function nextDateFor(weekday: number, from?: string | null) {
  const base = from && from > today() ? from : addIso(today(), 1);
  const d = new Date(base + "T00:00:00Z");
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  return addIso(base, (weekday - dow + 7) % 7);
}
const today = () => new Date().toISOString().slice(0, 10);
const addIso = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

/** The refusal of a full intake with lms.parallel_batch_auto on carries the suggested batch (error details, hint parallel_batch_suggestion). */
export function suggestionFromError(e: { hint?: string | null; details?: string | null } | null | undefined): boolean {
  return !!e && e.hint === "parallel_batch_suggestion";
}

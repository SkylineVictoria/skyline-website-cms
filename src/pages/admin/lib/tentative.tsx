/* eslint-disable react-refresh/only-export-components -- the tag plus its small helpers in one file (SOFT-HOLD-UI) */
// SOFT-HOLD-UI (owner, 2026-12-07: "show tentative classes differently on every calendar"). A class of an empty CoE / VoE batch is soft
// (class_sessions.soft, managed by the database only): it holds no room or trainer, so other classes may be booked over it; the first
// student placed confirms it. Read through resource_calendar's `tentative` (the browser cannot read class_sessions); never written here.
// rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): display of the database's soft flag; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays } from "@/pages/admin/lib/rto";

// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): an empty class shows as "No students", never as booked.
export const TENTATIVE_TIP = "No students – no room or trainer is booked. A room and trainer are given when a student joins.";
/** Dashed outline and a lighter fill, added to a class block's own classes. */
// SLOT-STATES (owner, 2026-12-07: "colors for shared"): the same amber dashed look as Shared in Availability, on every calendar.
export const TENTATIVE_BOX = "!border-dashed !border-amber-500 !bg-amber-50 !text-amber-950 opacity-90";

export function TentativeTag({ className = "" }: { className?: string }) {
  return <span title={TENTATIVE_TIP} data-testid="tentative-tag"
    className={`inline-flex shrink-0 items-center gap-0.5 rounded border border-dashed border-amber-500 bg-amber-100 px-1 text-[9px] font-semibold uppercase leading-[14px] tracking-wide text-amber-900 ${className}`}><i className="ri-user-unfollow-line" aria-hidden="true" />No students</span>;
}

/** Badge of a batch: Tentative while every future class is soft, Booked once confirmed. */
export function HoldBadge({ tentative }: { tentative: boolean }) {
  return tentative
    ? <span title={TENTATIVE_TIP} data-testid="batch-tentative" className="rounded-full border border-dashed border-foreground-400 bg-white px-2 py-0.5 text-[11px] font-semibold text-foreground-600">No students yet</span>
    : <span title="Room and trainer booked" data-testid="batch-booked" className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800 ring-1 ring-green-200">Booked</span>;
}

/** One class as resource_calendar sends it (the fields used here). */
export interface RcClass { id: string; date: string; start: string; end: string; status: string; cohortId: string | null; roomId: string | null; trainers: { id: string }[]; tentative?: boolean }

// resource_calendar reads up to 93 days at a time (Admins and RTO Managers).
const CHUNK = 93;
/** The classes between from and to (in 93-day reads); [] when the reader may not read them. */
export async function loadRcClasses(from: string, to: string): Promise<RcClass[]> {
  const parts: [string, string][] = [];
  for (let a = from; a <= to; a = addDays(a, CHUNK)) { const b = addDays(a, CHUNK - 1); parts.push([a, b < to ? b : to]); }
  const got = await Promise.all(parts.map(([a, b]) => supabase.rpc("resource_calendar", { p_from: a, p_to: b }).then(({ data, error }) => (error ? null : (data ?? []) as RcClass[]))));
  if (got.some((g) => g === null)) return [];
  return (got as RcClass[][]).flat().filter((c) => c.status !== "cancelled");
}

/** The ids of the tentative classes between from and to (an empty set when unknown). */
export async function tentativeIds(from: string, to: string) {
  return new Set((await loadRcClasses(from, to)).filter((c) => c.tentative).map((c) => c.id));
}

const isoDow = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };
const hm = (t: string) => t.slice(0, 5);
/** Weekly keys (resource|weekday|start|end) of booked and of tentative-only classes, for the availability pickers. */
export interface HoldKeys { hard: Set<string>; soft: Set<string> }
export const holdKey = (kind: "room" | "trainer", id: string, weekday: number, start: string, end: string) => `${kind}|${id}|${weekday % 7 || 7}|${hm(start)}|${hm(end)}`;
export async function loadHoldKeys(from: string, to: string): Promise<HoldKeys> {
  const list = await loadRcClasses(from, to);
  const hard = new Set<string>(), soft = new Set<string>();
  for (const c of list) {
    const wd = isoDow(c.date), keys = [...(c.roomId ? [holdKey("room", c.roomId, wd, c.start, c.end)] : []), ...c.trainers.map((t) => holdKey("trainer", t.id, wd, c.start, c.end))];
    for (const k of keys) (c.tentative ? soft : hard).add(k);
  }
  for (const k of hard) soft.delete(k);
  return { hard, soft };
}

type Win = { weekday: number; start: string; end: string };
/** Busy windows (rto_busy_windows_from / rto_intake_busy_windows) without the times only tentative classes take: those count as free. */
export async function withoutTentative<W extends Win>(map: { rooms: Record<string, W[]>; trainers: Record<string, W[]> }, from: string) {
  const h = await loadHoldKeys(from, addDays(from, 364)).catch(() => ({ hard: new Set<string>(), soft: new Set<string>() }));
  const keep = (kind: "room" | "trainer", src: Record<string, W[]>) => Object.fromEntries(Object.entries(src ?? {}).map(([id, list]) => [id, list.filter((w) => !h.soft.has(holdKey(kind, id, w.weekday, w.start, w.end)))]));
  return { rooms: keep("room", map.rooms), trainers: keep("trainer", map.trainers) };
}

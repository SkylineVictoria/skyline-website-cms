// MASTER-RESOURCES (owner, 2026-12-08: "we have trainers and locations in the master calendar, so insert them here too, and allow changing the
// trainer and location from here; no need to change the master calendars"): the trainers and rooms a course's master calendars use, and one
// swap that changes a trainer (or a room) everywhere at once: every master-calendar week, unit week and changed day of the course
// (master_week save), then the course's class week (batch_week_save), which lays the future classes of every live Regular batch out again
// from tomorrow. Past classes, PreReq and Catch-up batches are not touched. The database checks every write (rooms, trainers, clashes).
// rule-policy: technical master-resources 2026-12-08 owner (MASTER-RESOURCES): reads and the swap through the existing master_week / batch_week RPCs; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import { masterWeekCall, type MasterCalendar, type MasterWeekSet } from "@/pages/admin/lib/masterWeek";

export type ResourceKind = "trainer" | "room";
const CALENDARS: MasterCalendar[] = ["coe", "voe", "coe_prereq", "voe_prereq"];
export const CALENDAR_LABEL: Record<MasterCalendar, string> = { coe: "CoE", voe: "VoE", coe_prereq: "CoE PreReq", voe_prereq: "VoE PreReq" };

export interface MasterResource { id: string; calendars: MasterCalendar[]; practical: boolean }
export interface MasterResources { trainers: MasterResource[]; rooms: MasterResource[]; sets: Partial<Record<MasterCalendar, MasterWeekSet>> }

type Slot = { roomId?: string; trainerId?: string; type?: string; kind?: string };
/** Every week, unit week, session and changed day of one master calendar. */
function slotsOf(set: MasterWeekSet): Slot[] {
  const out: Slot[] = [];
  // rule-policy: technical master-resources 2026-12-08 owner (MASTER-RESOURCES): reads and the swap through existing RPCs; no configurable value.
  for (const w of [set.week, ...set.units].filter(Boolean) as NonNullable<MasterWeekSet["week"]>[]) { out.push(w); for (const s of w.sessions ?? []) out.push(s); }
  for (const list of Object.values(set.days ?? {})) out.push(...list);
  return out;
}

export async function masterResources(courseId: string): Promise<MasterResources> {
  const sets: Partial<Record<MasterCalendar, MasterWeekSet>> = {};
  const found = { trainer: new Map<string, MasterResource>(), room: new Map<string, MasterResource>() };
  await Promise.all(CALENDARS.map(async (cal) => {
    const set = await masterWeekCall("get", { courseId, calendar: cal }).catch(() => null);
    if (!set || set.missing) return;
    sets[cal] = set;
    for (const s of slotsOf(set)) {
      const practical = (s.type ?? s.kind) === "practical";
      for (const [kind, id] of [["trainer", s.trainerId], ["room", s.roomId]] as const) {
        if (!id) continue;
        const r = found[kind].get(id) ?? { id, calendars: [], practical: false };
        if (!r.calendars.includes(cal)) r.calendars.push(cal);
        r.practical ||= practical;
        found[kind].set(id, r);
      }
    }
  }));
  return { trainers: [...found.trainer.values()], rooms: [...found.room.values()], sets };
}

const key = (kind: ResourceKind) => (kind === "trainer" ? "trainerId" : "roomId");
function swapAll<T>(value: T, field: string, from: string, to: string): T {
  if (Array.isArray(value)) return value.map((v) => swapAll(v, field, from, to)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, k === field && v === from ? to : swapAll(v, field, from, to)])) as T;
  }
  return value;
}

/** Replaces one trainer (or room) with another on the course's master calendars and the future classes of its Regular batches. */
export async function swapMasterResource(courseId: string, kind: ResourceKind, from: string, to: string, sets: MasterResources["sets"]): Promise<{ calendars: MasterCalendar[]; classes: number; batches: number }> {
  const field = key(kind);
  const changed: MasterCalendar[] = [];
  for (const cal of CALENDARS) {
    const set = sets[cal];
    if (!set || !slotsOf(set).some((s) => s[field] === from)) continue;
    const next = swapAll({ week: set.week, units: set.units, days: set.days }, field, from, to);
    // rule-policy: technical master-resources 2026-12-08 owner (MASTER-RESOURCES): reads and the swap through existing RPCs; no configurable value.
    await masterWeekCall("save", { courseId, calendar: cal, ...(next.week ? { week: next.week } : {}), units: next.units ?? [], days: next.days ?? {} });
    changed.push(cal);
  }
  // The class week of each calendar's Regular batches (one save per calendar re-lays every live Regular batch of it).
  let classes = 0, batches = 0;
  const { data: groups } = await supabase.from("cohort_groups").select("id, calendar").eq("course_id", courseId);
  const calOf = new Map(((groups ?? []) as { id: string; calendar: string }[]).map((g) => [g.id, g.calendar]));
  if (calOf.size) {
    const { data: rows } = await supabase.from("intake_batches").select("id, group_id, is_active, archived_at, cohort_type").in("group_id", [...calOf.keys()]).eq("cohort_type", "regular");
    const live = ((rows ?? []) as { id: string; group_id: string; is_active: boolean | null; archived_at: string | null }[]).filter((b) => !b.archived_at && b.is_active !== false);
    const one = new Map<string, string>();
    for (const b of live) if (!one.has(calOf.get(b.group_id) ?? "")) one.set(calOf.get(b.group_id) ?? "", b.id);
    for (const [cal, batchId] of one) {
      const { data: week, error } = await supabase.rpc("batch_week_get", { p_batch: batchId });
      if (error) throw new Error(error.message);
      const w = week as { sessions?: Record<string, unknown>[]; editable?: boolean } | null;
      const sessions = w?.sessions ?? [];
      if (!w?.editable || !sessions.some((s) => s[field] === from)) continue;
      const swap = (f: string) => (s: Record<string, unknown>) => (field === f && s[f] === from ? to : s[f]);
      const draft = sessions.map((s) => ({ weekday: s.weekday, startTime: s.startTime, endTime: s.endTime, type: s.type, roomId: swap("roomId")(s), trainerId: swap("trainerId")(s) }));
      const { data: out, error: e } = await supabase.rpc("batch_week_save", { p_batch: batchId, p_week: draft });
      if (e) throw new Error(e.message);
      classes += Number((out as { classes?: number } | null)?.classes ?? 0);
      batches += live.filter((b) => calOf.get(b.group_id) === cal).length;
    }
  }
  return { calendars: changed, classes, batches };
}

/** Names of rooms (with their location) for display and the room picker. */
export async function roomList(): Promise<{ id: string; name: string; locationId: string | null; location: string }[]> {
  const [{ data: rooms }, { data: locs }] = await Promise.all([
    supabase.from("classrooms").select("id, name, location_id, is_active").order("name"),
    supabase.from("locations").select("id, name"),
  ]);
  const loc = new Map(((locs ?? []) as { id: string; name: string }[]).map((l) => [l.id, l.name]));
  return ((rooms ?? []) as { id: string; name: string; location_id: string | null; is_active: boolean | null }[])
    .filter((r) => r.is_active !== false).map((r) => ({ id: r.id, name: r.name, locationId: r.location_id, location: r.location_id ? loc.get(r.location_id) ?? "" : "" }));
}

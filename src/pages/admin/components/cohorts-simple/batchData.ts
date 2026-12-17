// BATCH-SCREENS (owner 2026-12-17): the batches of one course and side for the Batches home, read in a few parallel queries.
// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): read-only data for the batch cards; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, melbourneToday, type Kind, type Side } from "./batchUtil";

export interface BatchCardData {
  id: string; name: string; kind: Kind; side: Side; active: boolean; filled: number; allowed: number | null; createdAt: string;
  start: string | null; end: string | null;
  current: { code: string; name: string; start: string; end: string } | null;
  next: { date: string; start: string; end: string } | null;
  trainer: string | null; room: string | null; week: { weekday: number; start: string; end: string }[];
  students: string[]; groupId: string | null;
}
type Named = { id: string; name: string };

export async function loadBatches(courseId: string, side: Side, rooms: Named[], staff: Named[]): Promise<BatchCardData[]> {
  const { data, error } = await supabase.from("intake_batches")
    .select("id,name,code,cohort_type,calendar,is_active,room_id,default_trainer_id,start_date,end_date,group_id,created_at")
    .eq("course_id", courseId).eq("calendar", side).in("cohort_type", ["regular", "prerequisite"]).is("archived_at", null);
  if (error) throw error;
  const rows = (data ?? []) as { id: string; name: string | null; code: string | null; cohort_type: Kind; is_active: boolean | null; room_id: string | null;
    default_trainer_id: string | null; start_date: string | null; end_date: string | null; group_id: string | null; created_at: string }[];
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const today = melbourneToday();
  const [seats, units, week, next, members] = await Promise.all([
    supabase.rpc("batch_seats", { p_batches: ids }),
    supabase.from("intake_batch_units").select("batch_id,unit_id,start_date,end_date").in("batch_id", ids),
    supabase.from("batch_week_times").select("batch_id,weekday,start_time,end_time,room_id,trainer_id").in("batch_id", ids),
    Promise.all(ids.map((id) => supabase.rpc("class_sessions_read", { p_batch: id, p_from: today, p_to: addDays(today, 120) })))
      .then((all) => ({ data: all.flatMap((x) => ((x.data ?? []) as { status: string }[]).filter((c) => c.status !== "cancelled")) })),
    supabase.from("batch_students").select("batch_id,enrolment_id").in("batch_id", ids).is("archived_at", null).is("unit_id", null),
  ]);
  const seatMap = (seats.data ?? {}) as Record<string, { filled: number; allowed: number | null }>;
  const unitRows = (units.data ?? []) as { batch_id: string; unit_id: string; start_date: string | null; end_date: string | null }[];
  const unitIds = [...new Set(unitRows.map((u) => u.unit_id))];
  const memberRows = (members.data ?? []) as { batch_id: string; enrolment_id: string }[];
  const enrolIds = [...new Set(memberRows.map((m) => m.enrolment_id))];
  const [unitNames, enrols] = await Promise.all([
    unitIds.length ? supabase.from("cms_course_units").select("id,code,name").in("id", unitIds) : Promise.resolve({ data: [] }),
    enrolIds.length ? supabase.from("intake_enrolments").select("id,student_id").in("id", enrolIds) : Promise.resolve({ data: [] }),
  ]);
  const studentIds = [...new Set(((enrols.data ?? []) as { id: string; student_id: string }[]).map((e) => e.student_id))];
  const people = studentIds.length ? await supabase.from("enrollment_students").select("id,full_name").in("id", studentIds) : { data: [] };
  const studentName = new Map(((people.data ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name ?? ""]));
  const enrolName = new Map(((enrols.data ?? []) as { id: string; student_id: string }[]).map((e) => [e.id, studentName.get(e.student_id) ?? ""]));
  const uName = new Map(((unitNames.data ?? []) as { id: string; code: string; name: string }[]).map((u) => [u.id, u]));
  const roomName = new Map(rooms.map((r) => [r.id, r.name.split(" · ")[0]]));
  const staffName = new Map(staff.map((s) => [s.id, s.name]));
  const weekRows = (week.data ?? []) as { batch_id: string; weekday: number; start_time: string; end_time: string; room_id: string | null; trainer_id: string | null }[];
  const nextRows = (next.data ?? []) as unknown as { batch_id: string; session_date: string; start_time: string; end_time: string; room_id: string | null; trainer_id: string | null }[];
  return rows.map((r) => {
    const mine = unitRows.filter((u) => u.batch_id === r.id && u.start_date && u.end_date).sort((a, b) => (a.start_date ?? "").localeCompare(b.start_date ?? ""));
    const cur = mine.find((u) => (u.end_date ?? "") >= today) ?? null;
    const wk = weekRows.filter((w) => w.batch_id === r.id).sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time));
    const nx = nextRows.find((c) => c.batch_id === r.id) ?? null;
    const trainerId = nx?.trainer_id ?? wk.find((w) => w.trainer_id)?.trainer_id ?? r.default_trainer_id;
    const roomId = nx?.room_id ?? wk.find((w) => w.room_id)?.room_id ?? r.room_id;
    const s = seatMap[r.id] ?? { filled: 0, allowed: null };
    return {
      id: r.id, name: r.name || r.code || "Batch", kind: r.cohort_type, side, active: r.is_active !== false, filled: Number(s.filled ?? 0), allowed: s.allowed ?? null, createdAt: r.created_at,
      start: mine[0]?.start_date ?? r.start_date, end: mine[mine.length - 1]?.end_date ?? r.end_date,
      current: cur ? { code: uName.get(cur.unit_id)?.code ?? "", name: uName.get(cur.unit_id)?.name ?? "", start: cur.start_date ?? "", end: cur.end_date ?? "" } : null,
      next: nx ? { date: nx.session_date, start: nx.start_time, end: nx.end_time } : null,
      trainer: trainerId ? staffName.get(trainerId) ?? null : null, room: roomId ? roomName.get(roomId) ?? null : null,
      week: wk.map((w) => ({ weekday: w.weekday, start: w.start_time, end: w.end_time })),
      students: memberRows.filter((m) => m.batch_id === r.id).map((m) => enrolName.get(m.enrolment_id) ?? "").filter(Boolean),
      groupId: r.group_id,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** The next free name of a kind: R3 (Regular), P2 (PreReq). */
export function suggestName(kind: Kind, taken: string[]): string {
  const letter = kind === "regular" ? "R" : "P";
  const label = kind === "regular" ? "Regular" : "PreReq";
  const nums = taken.map((n) => new RegExp(`^${letter}(\\d+)\\b`).exec(n)?.[1]).filter(Boolean).map(Number);
  return `${letter}${(nums.length ? Math.max(...nums) : 0) + 1} (${label})`;
}

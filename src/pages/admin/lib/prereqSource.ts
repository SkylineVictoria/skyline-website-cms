// PREREQ-SOURCE (owner 2026-12-21): the course's "PreReq for VoE students" choice and its gap report (course_prereq_source_get /
// course_prereq_gap_report). rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display helpers; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

export type PrereqSource = "coe" | "voe";
export interface PrereqSourceState {
  needed: boolean; source: PrereqSource; confirmed: boolean; confirmedAt: string | null; confirmedBy: string | null; reason: string | null;
  voeAvailable: boolean; published: boolean; canEdit: boolean;
}
export interface GapRow {
  voeStart: string; units: string | null; runStart: string | null; runEnd: string | null; runUnits: string | null; gapDays: number | null;
  holiday: string | null; holidayDays: number; waitDays: number | null; waitWeeks: number | null; offered: boolean; longRun: boolean; runHoliday: string | null;
}
export interface GapReport { source: PrereqSource; rows: GapRow[]; available: boolean }

export const PREREQ_SOURCE_LABEL: Record<PrereqSource, string> = { coe: "CoE PreReq", voe: "VoE PreReq" };

export async function prereqSourceGet(courseId: string): Promise<PrereqSourceState> {
  const { data, error } = await supabase.rpc("course_prereq_source_get", { p_course: courseId });
  if (error) throw new Error(error.message);
  return data as PrereqSourceState;
}

/** "15 starts no wait, 6 wait 1 week, 1 waits 2 weeks, 2 not offered". */
export function gapSummary(rows: GapRow[]): string {
  if (!rows.length) return "No VoE unit starts in the next 12 months.";
  // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display wording of the gap summary; no configurable value.
  const none = rows.filter((r) => r.offered && (r.waitWeeks ?? 0) === 0).length;
  const byWeeks = new Map<number, number>();
  // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display wording of the gap summary; no configurable value.
  for (const r of rows) if (r.offered && (r.waitWeeks ?? 0) > 0) byWeeks.set(r.waitWeeks as number, (byWeeks.get(r.waitWeeks as number) ?? 0) + 1);
  const off = rows.filter((r) => !r.offered).length;
  const parts: string[] = [];
  // rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): display wording of the gap summary; no configurable value.
  if (none) parts.push(`${none} start${none === 1 ? "" : "s"} no wait`);
  for (const [w, n] of [...byWeeks.entries()].sort((a, b) => a[0] - b[0])) parts.push(`${n} wait${n === 1 ? "s" : ""} ${w} week${w === 1 ? "" : "s"}`);
  if (off) parts.push(`${off} not offered`);
  return parts.join(", ");
}


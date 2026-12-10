// COURSE-ENROLMENT-PAUSE (owner 2026-12-08): an Admin stops new students enrolling in a course per CoE / VoE side and opens it again.
// Not the course status (Draft / Published, Active): those stay as they are.
// rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): an Admin's on / off switch per course side; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

export type Side = "coe" | "voe";
export interface SideState { open: boolean; reason: string | null; reopenOn: string | null; pausedAt: string | null }
export type EnrolmentState = Record<Side, SideState>;
export const SIDE_LABEL: Record<Side, string> = { coe: "CoE", voe: "VoE" };
export const OPEN_STATE: EnrolmentState = { coe: { open: true, reason: null, reopenOn: null, pausedAt: null }, voe: { open: true, reason: null, reopenOn: null, pausedAt: null } };

export const pausedSides = (s: EnrolmentState | null | undefined): Side[] => (s ? (["coe", "voe"] as Side[]).filter((k) => s[k] && !s[k].open) : []);

/** "Enrolments open" / "Enrolments paused (CoE)" / "Enrolments paused". */
export function enrolmentLabel(s: EnrolmentState | null | undefined): string {
  const p = pausedSides(s);
  return !p.length ? "Enrolments open" : p.length === 2 ? "Enrolments paused" : `Enrolments paused (${SIDE_LABEL[p[0]]})`;
}
/** The courses list's Enrolments value: Open, CoE paused, VoE paused or Paused. */
export function enrolmentTag(s: EnrolmentState | null | undefined): "Open" | "CoE paused" | "VoE paused" | "Paused" {
  const p = pausedSides(s);
  return !p.length ? "Open" : p.length === 2 ? "Paused" : p[0] === "coe" ? "CoE paused" : "VoE paused";
}

const dayText = (iso: string | null) => (iso ? new Date(iso.length === 10 ? iso + "T00:00:00" : iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "");
/** "New enrolments paused since 8 Dec 2026 – Room refit · Reopens 1 Feb 2027". */
export const pauseBanner = (s: SideState) =>
  ["New enrolments paused since " + dayText(s.pausedAt) + (s.reason ? ` – ${s.reason}` : ""), s.reopenOn ? `Reopens ${dayText(s.reopenOn)}` : ""].filter(Boolean).join(" · ");

async function call(fn: string, args: Record<string, unknown>): Promise<EnrolmentState> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as EnrolmentState;
}
export const enrolmentState = (courseId: string) => call("course_enrolment_state", { p_course: courseId });
export const pauseEnrolments = (courseId: string, side: Side | "both", reason: string, reopenOn: string) =>
  call("course_enrolment_pause", { p_course: courseId, p_calendar: side, p_reason: reason.trim() || null, p_reopen_on: reopenOn || null });
export const reopenEnrolments = (courseId: string, side: Side | "both") => call("course_enrolment_reopen", { p_course: courseId, p_calendar: side });

/** The server's refusal for a new student on a paused course side (hint 'enrolment_paused'), with its message. */
export function pausedRefusal(e: { hint?: string | null; message?: string } | null | undefined): string | null {
  return e && e.hint === "enrolment_paused" ? e.message ?? "Not taking new enrolments right now" : null;
}

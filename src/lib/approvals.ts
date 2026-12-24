// ATTENDANCE-APPROVALS (owner 2026-12-24): everything waiting for an approval, from one list in the database (approvals_waiting). The Overview card, the
// HRMS › Attendance badge and the manager's card in the Staff Portal read the same rows, so a count is always the length of its list.
// rule-policy: technical attendance-approvals 2026-12-24 owner (ATTENDANCE-APPROVALS): words and calls; who sees and decides what is checked in the database.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { decideRequest, type AttRequest } from "@/lib/attendance";
import { decideApproval } from "@/lib/financeAdmin";
import { decideLeave, decideOptionalHoliday, decideTimesheet } from "@/lib/hrmsApi";
import { useDataVersion } from "@/lib/liveData";
import { decideDeferral } from "@/lib/qualification";

export interface Approval {
  kind: string; id: string; who: string; what?: string; from?: string; to?: string; old?: string | null; new?: string | null; reason?: string | null; at: string;
  /** The signed-in person asked for this, so somebody else decides. */ mine: boolean;
  /** Why it cannot be approved yet (it can still be refused). */ cannot?: string | null; link?: string;
  att?: AttRequest; profileId?: string; periodId?: string; evidence?: string | null; sessionId?: string | null;
}
/** One line of the card per kind, in this order. `decide` missing: the decision needs more than yes or no, so it opens its own screen. */
export const APPROVAL_KINDS: { kind: string; label: string; decide?: (a: Approval, approve: boolean, note: string) => Promise<unknown> }[] = [
  { kind: "att_correction", label: "Attendance corrections", decide: (a, ok, note) => decideRequest(a.id, ok, note) },
  { kind: "att_location", label: "Location requests", decide: (a, ok, note) => decideRequest(a.id, ok, note) },
  { kind: "att_old_punch", label: "Old punches", decide: (a, ok, note) => decideRequest(a.id, ok, note) },
  { kind: "leave", label: "Staff leave", decide: (a, ok, note) => decideLeave(a.id, ok ? "approved" : "rejected", note) },
  { kind: "optional", label: "Optional holidays", decide: (a, ok, note) => decideOptionalHoliday(a.id, ok ? "approved" : "rejected", note) },
  { kind: "timesheet", label: "Timesheets", decide: (a, ok, note) => decideTimesheet(a.periodId ?? "", a.profileId ?? "", ok ? "approved" : "rejected", note) },
  { kind: "class_change", label: "Class reschedules from trainers", decide: (a, ok, note) => call("class_reschedule_decide", { p_request: a.id, p_approve: ok, p_note: note || null }) },
  { kind: "student_leave", label: "Student leave", decide: (a, ok, note) => call("student_absence_decide", { p_id: a.id, p_approve: ok, p_note: note || null }) },
  { kind: "deferral", label: "Student deferrals", decide: (a, ok, note) => decideDeferral(a.id, ok, note || undefined) },
  { kind: "deferral_return", label: "Changes to a deferral" },
  { kind: "student_break", label: "Student breaks", decide: (a, ok, note) => call("student_break_decide", { p_id: a.id, p_decision: ok ? "approved" : "rejected", p_note: note || null }) },
  { kind: "reassessment", label: "Another assessment attempt" },
  { kind: "letter", label: "Student letters" },
  { kind: "finance", label: "Finance approvals", decide: (a, ok, note) => decideApproval(a.id, ok ? "approve" : "reject", note || undefined) },
  { kind: "agency_bank", label: "Agency bank details" },
  { kind: "staff_document", label: "Staff documents" },
  { kind: "policy", label: "Policies" },
  { kind: "compliance_rule", label: "Compliance rule changes" },
  { kind: "board", label: "Student board" },
  { kind: "friend", label: "Bring a friend credits" },
  { kind: "social", label: "Social posts" },
];
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || "The decision could not be saved.");
  return data;
}
const isAttendance = (a: Approval) => a.kind.startsWith("att_");
/** The badge on HRMS › Attendance: the first three lines of the card. */
export const attendanceWaiting = (list: Approval[] | null | undefined): number => (list ?? []).filter(isAttendance).length;

/** Whole days a request has waited. */
export const waitedDays = (at: string, now = Date.now()): number => Math.max(0, Math.floor((now - new Date(at).getTime()) / 86_400_000));
export const waitedText = (at: string, now = Date.now()): string => { const d = waitedDays(at, now); return d === 0 ? "waiting less than a day" : `waiting ${d} day${d === 1 ? "" : "s"}`; };
/** Red after two days. */
export const waitedLong = (at: string, now = Date.now()): boolean => now - new Date(at).getTime() > 2 * 86_400_000;

// one load at a time for everyone asking on this screen (the menu and the card)
const store = { all: { list: undefined as Approval[] | null | undefined, busy: null as Promise<void> | null, at: 0 }, team: { list: undefined as Approval[] | null | undefined, busy: null as Promise<void> | null, at: 0 } };
const listeners = new Set<() => void>();
function load(team: boolean): Promise<void> {
  const s = store[team ? "team" : "all"];
  if (s.busy) return s.busy;
  if (s.list !== undefined && Date.now() - s.at < 1000) return Promise.resolve();
  s.busy = Promise.resolve(supabase.rpc("approvals_waiting", { p_team: team })).then(({ data, error }) => { if (!error) s.list = (data as Approval[]) ?? []; else if (!s.list) s.list = null; }, () => { if (!s.list) s.list = null; })
    .then(() => { s.at = Date.now(); s.busy = null; listeners.forEach((l) => l()); });
  return s.busy;
}
/** The waiting approvals: loaded again after any change made here and every minute, so another person's request or decision shows by itself. undefined: loading; null: could not be read. */
export function useApprovals(team = false, enabled = true): { list: Approval[] | null | undefined; reload: () => Promise<void> } {
  const key = team ? "team" : "all";
  const [list, setList] = useState(store[key].list);
  const version = useDataVersion();
  useEffect(() => { const l = () => setList(store[key].list); listeners.add(l); l(); return () => { listeners.delete(l); }; }, [key]);
  useEffect(() => {
    if (!enabled) return;
    void load(team);
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(team); }, 60_000);
    return () => window.clearInterval(timer);
  }, [team, enabled, version]);
  const reload = useCallback(async () => { store[key].at = 0; await load(team); }, [key, team]);
  return { list: enabled ? list : undefined, reload };
}

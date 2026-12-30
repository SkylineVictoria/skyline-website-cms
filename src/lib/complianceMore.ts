/**
 * COMPLIANCE-MODULE section 8 (owner 2026-12-23): pure helpers of Compliance › More (?tab=more&more=<register>): the five registers,
 * their drawer addresses (?open=<kind>:new | <kind>:<id>), row states and filters, the form checks and the greyed reasons.
 */
import { brandText } from "./brandText";
export type MoreReg = "tas" | "engagement" | "marketing" | "workforce" | "meetings";
export type MoreKind = "tas" | "engagement" | "marketing" | "workforce" | "meeting";
// rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): the five registers under More; no configurable value.
export const MORE_REGS: { id: MoreReg; kind: MoreKind; label: string; add: string; hint: string }[] = [
  { id: "tas", kind: "tas", label: "Training and assessment strategies", add: "Add a strategy", hint: "One per course and version; the CEO approves it with a signature." },
  { id: "engagement", kind: "engagement", label: "Industry engagement", add: "Add an engagement", hint: brandText("Who SLIT talked to, what they said and what SLIT changed.") },
  { id: "marketing", kind: "marketing", label: "Marketing review", add: "Add a review", hint: "Website pages, ads, agent material and social posts checked for accuracy." },
  { id: "workforce", kind: "workforce", label: "Workforce plan", add: "Add a plan", hint: "Per course and year: students expected, trainers needed and available, the gap." },
  { id: "meetings", kind: "meeting", label: "Governance meetings", add: "Add a meeting", hint: "Attendees, decisions, minutes and actions; open actions show in the calendar." },
];
export const regOf = (v: string | null): MoreReg => (MORE_REGS.some((r) => r.id === v) ? (v as MoreReg) : "tas");
export const kindOfReg = (r: MoreReg): MoreKind => MORE_REGS.find((x) => x.id === r)!.kind;
export const regOfKind = (k: string): MoreReg | null => MORE_REGS.find((x) => x.kind === k)?.id ?? null;

export const DELIVERY: [string, string][] = [["classroom", "Classroom"], ["online", "Online"], ["blended", "Blended"], ["workplace", "In the workplace"]];
export const HOW: [string, string][] = [["meeting", "Meeting"], ["visit", "Site visit"], ["phone", "Phone call"], ["email", "Email"], ["survey", "Survey"], ["event", "Industry event"], ["other", "Other"]];
export const ITEM_KINDS: [string, string][] = [["website", "Website page"], ["ad", "Advertisement"], ["agent", "Agent material"], ["social", "Social media post"]];
export const label = (list: [string, string][], v: string | null | undefined) => list.find(([k]) => k === v)?.[1] ?? (v || "—");

/** ?open= : <kind>:new | <kind>:<id>. */
export function parseMoreOpen(open: string | null): { kind: MoreKind; mode: "new" } | { kind: MoreKind; mode: "record"; id: string } | null {
  const m = /^(tas|engagement|marketing|workforce|meeting):(.+)$/.exec(open ?? "");
  if (!m) return null;
  return m[2] === "new" ? { kind: m[1] as MoreKind, mode: "new" } : { kind: m[1] as MoreKind, mode: "record", id: m[2] };
}

export type MoreRow = {
  id: string; kind: MoreKind; on_date: string | null; plan_year: number | null; course_id: string | null; course_version: string | null; course_ids: string[];
  cohort: string | null; delivery_mode: string | null; duration: string | null; resources: string | null; trainers: string | null; assessment: string | null; engagement_ids: string[];
  state: string | null; approver_name: string | null; approved_on: string | null;
  organisation: string | null; person: string | null; how: string | null; what_said: string | null; what_changed: string | null;
  item_kind: string | null; item: string | null; result: string | null; fix_note: string | null; fixed_on: string | null;
  students_expected: number | null; trainers_needed: number | null; trainers_available: number | null; gap: number | null; action: string | null;
  attendees: string | null; decisions: string | null; file_path: string | null; file_name: string | null; created_at: string;
};
export type ActionRow = { id: string; meeting_id: string; action: string; owner_name: string; due_on: string; done_on: string | null; done_by_name: string | null };

export type RowState = { key: string; label: string; chip: string };
const GREEN = "bg-emerald-100 text-emerald-800", AMBER = "bg-amber-100 text-amber-900", RED = "bg-red-100 text-red-800", GREY = "bg-background-200 text-foreground-700", BLUE = "bg-sky-100 text-sky-800";
// rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): how each register row's state is shown; no configurable value.
export function rowState(r: MoreRow, actions: ActionRow[], today: string): RowState {
  if (r.kind === "tas") return r.state === "approved" ? { key: "approved", label: "Approved", chip: GREEN } : { key: "draft", label: "Draft", chip: AMBER };
  if (r.kind === "engagement") return r.what_changed ? { key: "changed", label: brandText("SLIT changed something"), chip: BLUE } : { key: "nochange", label: "No change recorded", chip: GREY };
  if (r.kind === "marketing") return r.result === "ok" ? { key: "ok", label: "OK", chip: GREEN } : r.fixed_on ? { key: "fixed", label: "Fixed", chip: GREEN } : { key: "fix", label: "To fix", chip: RED };
  if (r.kind === "workforce") return (r.gap ?? 0) > 0 ? { key: "gap", label: `Gap of ${r.gap}`, chip: RED } : { key: "covered", label: "Covered", chip: GREEN };
  const mine = actions.filter((a) => a.meeting_id === r.id);
  const open = mine.filter((a) => !a.done_on);
  if (!mine.length) return { key: "none", label: "No actions", chip: GREY };
  if (!open.length) return { key: "done", label: "All actions done", chip: GREEN };
  return open.some((a) => a.due_on < today) ? { key: "overdue", label: "Action overdue", chip: RED } : { key: "open", label: `${open.length} open action${open.length === 1 ? "" : "s"}`, chip: AMBER };
}
export const FILTERS: Record<MoreKind, [string, string][]> = {
  tas: [["all", "All"], ["draft", "Draft"], ["approved", "Approved"]],
  engagement: [["all", "All"], ["changed", brandText("SLIT changed something")], ["nochange", "No change recorded"]],
  marketing: [["all", "All"], ["fix", "To fix"], ["fixed", "Fixed"], ["ok", "OK"]],
  workforce: [["all", "All"], ["gap", "Gap"], ["covered", "Covered"]],
  meeting: [["all", "All"], ["open", "Actions open"], ["overdue", "Action overdue"], ["done", "All actions done"], ["none", "No actions"]],
};
export const matchesFilter = (s: RowState, f: string) => f === "all" || s.key === f || (f === "open" && s.key === "overdue");

type AccessLike = { edit?: boolean; ceo?: boolean; switchView?: boolean };
export function moreEditReason(a: AccessLike): string {
  if (a.switchView) return "Switch view is read-only.";
  if (a.ceo && !a.edit) return "The CEO reads these registers; an Admin or RTO Manager keeps them.";
  return a.edit ? "" : "Only an Admin or RTO Manager can change these registers.";
}
export function approveWhy(a: AccessLike, r: MoreRow, signed: boolean): string {
  if (r.state === "approved") return "This strategy is already approved.";
  if (a.switchView) return "Switch view is read-only.";
  if (!a.ceo) return "Only the CEO approves a training and assessment strategy.";
  if (!r.cohort || !r.duration || !r.resources || !r.trainers || !r.assessment) return "Fill in the cohort, duration, resources, trainers and assessment before approval.";
  return signed ? "" : "Draw your signature first.";
}

export type MoreForm = {
  courseId: string; version: string; cohort: string; deliveryMode: string; duration: string; resources: string; trainers: string; assessment: string; engagementIds: string[];
  onDate: string; organisation: string; person: string; how: string; whatSaid: string; whatChanged: string; courseIds: string[];
  itemKind: string; item: string; result: string; fixNote: string; fixedOn: string;
  year: string; studentsExpected: string; trainersNeeded: string; trainersAvailable: string; action: string;
  attendees: string; decisions: string;
};
export const blankForm = (today: string): MoreForm => ({
  courseId: "", version: "", cohort: "", deliveryMode: "", duration: "", resources: "", trainers: "", assessment: "", engagementIds: [],
  onDate: today, organisation: "", person: "", how: "", whatSaid: "", whatChanged: "", courseIds: [],
  itemKind: "", item: "", result: "", fixNote: "", fixedOn: "",
  year: String(Number(today.slice(0, 4)) + 1), studentsExpected: "", trainersNeeded: "", trainersAvailable: "", action: "",
  attendees: "", decisions: "",
});
export function formOf(r: MoreRow, today: string): MoreForm {
  const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  return { ...blankForm(today), courseId: s(r.course_id), version: s(r.course_version), cohort: s(r.cohort), deliveryMode: s(r.delivery_mode), duration: s(r.duration),
    resources: s(r.resources), trainers: s(r.trainers), assessment: s(r.assessment), engagementIds: r.engagement_ids ?? [],
    onDate: s(r.on_date) || today, organisation: s(r.organisation), person: s(r.person), how: s(r.how), whatSaid: s(r.what_said), whatChanged: s(r.what_changed), courseIds: r.course_ids ?? [],
    itemKind: s(r.item_kind), item: s(r.item), result: s(r.result), fixNote: s(r.fix_note), fixedOn: s(r.fixed_on),
    year: s(r.plan_year) || String(Number(today.slice(0, 4)) + 1), studentsExpected: s(r.students_expected), trainersNeeded: s(r.trainers_needed), trainersAvailable: s(r.trainers_available), action: s(r.action),
    attendees: s(r.attendees), decisions: s(r.decisions) };
}
const num = (v: string) => /^\d{1,6}$/.test(v.trim());
export function formWhy(kind: MoreKind, f: MoreForm, today: string): string {
  if (kind === "tas") {
    if (!f.courseId) return "Choose the course.";
    if (!f.version.trim()) return "Write the course version.";
    if (!f.deliveryMode) return "Choose the delivery mode.";
    return "";
  }
  if (kind === "engagement") {
    if (!f.onDate || f.onDate > today) return "Choose the date (not in the future).";
    if (f.organisation.trim().length < 2) return "Write the organisation.";
    if (!f.how) return "Choose how it happened.";
    if (f.whatSaid.trim().length < 3) return "Write what they said.";
    return "";
  }
  if (kind === "marketing") {
    if (!f.onDate || f.onDate > today) return "Choose the date (not in the future).";
    if (!f.itemKind) return "Choose what was checked.";
    if (f.item.trim().length < 3) return "Write which page, ad, material or post.";
    if (!f.result) return "Choose OK or To fix.";
    if (f.result === "fix" && f.fixNote.trim().length < 3) return "Write what needs fixing.";
    if (f.result === "fix" && f.fixedOn && (f.fixedOn < f.onDate || f.fixedOn > today)) return "The fix day is on or after the review day and not in the future.";
    return "";
  }
  if (kind === "workforce") {
    const y = Number(f.year), now = Number(today.slice(0, 4));
    if (!f.courseId) return "Choose the course.";
    if (!(y >= now && y <= now + 5)) return "Choose a year from this year to five years ahead.";
    if (!num(f.studentsExpected) || !num(f.trainersNeeded) || !num(f.trainersAvailable)) return "Fill in students expected, trainers needed and trainers available.";
    if (Number(f.trainersNeeded) > Number(f.trainersAvailable) && f.action.trim().length < 3) return "Write the action for the gap.";
    return "";
  }
  if (!f.onDate) return "Choose the meeting date.";
  if (f.attendees.trim().length < 2) return "Write who attended.";
  return "";
}
export const gapOf = (f: MoreForm) => Math.max((Number(f.trainersNeeded) || 0) - (Number(f.trainersAvailable) || 0), 0);
export function payload(kind: MoreKind, f: MoreForm, id?: string) {
  return { id: id ?? null, kind, ...f, fixedOn: f.result === "fix" ? f.fixedOn || null : null, year: f.year ? Number(f.year) : null,
    studentsExpected: f.studentsExpected === "" ? null : Number(f.studentsExpected), trainersNeeded: f.trainersNeeded === "" ? null : Number(f.trainersNeeded),
    trainersAvailable: f.trainersAvailable === "" ? null : Number(f.trainersAvailable) };
}
export function actionWhy(a: { action: string; owner: string; dueOn: string }): string {
  if (a.action.trim().length < 3) return "Write the action.";
  if (a.owner.trim().length < 2) return "Write who owns the action.";
  return a.dueOn ? "" : "Choose the due date.";
}
// rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): files are PDF, Word or an image of at most 20 MB; no configurable value.
export function fileProblem(f: { type: string; size: number }): string {
  const ok = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/png", "image/jpeg"].includes(f.type);
  return !ok ? "Add a PDF, Word file or image." : f.size > 20 * 1024 * 1024 ? "The file is larger than 20 MB." : "";
}
export function rowSearch(r: MoreRow, course: (id: string | null) => string): string {
  return [r.course_version, course(r.course_id), r.organisation, r.person, r.what_said, r.item, r.fix_note, r.action, r.attendees, r.decisions, ...(r.course_ids ?? []).map(course)]
    .filter(Boolean).join(" ").toLowerCase();
}

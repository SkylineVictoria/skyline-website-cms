/**
 * COMPLIANCE-MODULE section 7 (owner 2026-12-23): pure helpers of auditor access (staff side and the auditor's /audit/<link> page):
 * what can be shared, the latest end date, greyed reasons, drawer addresses and the words of the access log.
 */
export type AuditPart = "pack" | "policies" | "registers" | "validation" | "students";
// rule-policy: technical compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): what an auditor can be shown; never student wellbeing; no configurable value.
export const AUDIT_PARTS: [AuditPart, string, string][] = [
  ["pack", "Self-assurance pack", "One pack that is ready or approved, with its PDF."],
  ["policies", "Policies", "Every current policy and its approved file."],
  ["registers", "Registers", "Risks, improvements, conflicts of interest, complaints and appeals (kind, dates and outcome only) and third parties. Never student wellbeing."],
  ["validation", "Validation plan", "Each course's risk, due date and past validations."],
  ["students", "Sample student files", "Only the students you pick, one by one."],
];
export const partLabel = (p: string) => AUDIT_PARTS.find(([k]) => k === p)?.[1] ?? p;
// rule-policy: security compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): what the auditor is told about personal details; no configurable value.
export const PRIVACY_NOTE = "Date of birth, passport, visa, USI and bank details are never shown here, except inside the files of a student who was picked for this review.";

export type AuditorForm = { name: string; email: string; organisation: string; endsOn: string; parts: AuditPart[]; packId: string; students: { id: string; name: string }[]; studentDownloads: boolean; note: string };
export function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export function auditorWhy(f: AuditorForm, today: string, maxDays: number): string {
  if (f.name.trim().length < 2) return "Write the auditor's name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return "Write the auditor's email address.";
  if (f.organisation.trim().length < 2) return "Write the auditor's organisation.";
  if (!f.endsOn) return "Choose when the access ends.";
  if (f.endsOn < today || f.endsOn > addDaysIso(today, maxDays)) return `The access ends between today and ${maxDays} days from now.`;
  if (!f.parts.length) return "Choose what the auditor sees.";
  if (f.parts.includes("pack") && !f.packId) return "Choose the pack.";
  if (f.parts.includes("students") && !f.students.length) return "Pick the students whose files the auditor sees.";
  if (f.students.length > 50) return "Pick at most 50 students.";
  return "";
}
export type LinkState = "active" | "ended" | "stopped";
export const LINK_STATE: Record<LinkState, { label: string; chip: string }> = {
  active: { label: "Active", chip: "bg-emerald-100 text-emerald-800" },
  ended: { label: "Ended", chip: "bg-background-200 text-foreground-700" },
  stopped: { label: "Stopped", chip: "bg-red-100 text-red-800" },
};
export const LINK_FILTERS: [string, string][] = [["active", "Active"], ["all", "All"], ["ended", "Ended or stopped"]];
export const matchesLinkFilter = (s: LinkState, f: string) => f === "all" || (f === "active" ? s === "active" : s !== "active");
export const EVENT_WORDS: Record<string, string> = {
  created: "Access created", emailed: "Link emailed", code_sent: "Code emailed", code_wrong: "Wrong code typed", verified: "Code confirmed on a device",
  opened: "Opened", file: "Opened a file", stopped: "Stopped", after_end: "Tried to open after it ended",
};
/** ?open= on the staff side: auditor:new | auditor:<id>. */
export function parseAuditorOpen(open: string | null): { mode: "new" } | { mode: "record"; id: string } | null {
  const m = /^auditor:(.+)$/.exec(open ?? "");
  if (!m) return null;
  return m[1] === "new" ? { mode: "new" } : { mode: "record", id: m[1] };
}
/** ?open= on the auditor's page: policy:<id> | student:<id> | reg:<list>:<id> | course:<code>. */
export function parseAuditOpen(open: string | null): { kind: "policy" | "student" | "reg" | "course"; id: string; list?: string } | null {
  const m = /^(policy|student|course):(.+)$/.exec(open ?? "");
  if (m) return { kind: m[1] as "policy" | "student" | "course", id: m[2] };
  const r = /^reg:(risks|improvements|conflicts|cases|thirdParties):(.+)$/.exec(open ?? "");
  return r ? { kind: "reg", list: r[1], id: r[2] } : null;
}
export const sessionKey = (token: string) => `skyline.audit.${token.slice(0, 12)}`;
type AccessLike = { edit?: boolean; ceo?: boolean; switchView?: boolean };
export function auditorEditReason(a: AccessLike): string {
  if (a.switchView) return "Switch view is read-only.";
  if (a.ceo && !a.edit) return "The CEO reads auditor access; an Admin or RTO Manager gives or stops it.";
  return a.edit ? "" : "Only an Admin or RTO Manager can give or stop auditor access.";
}

// COMPLIANCE-MODULE section 5 (owner 2026-12-23): Compliance › Registers. Pure helpers (no React, no Supabase) shared by RegistersTab
// and scripts/test-staff-registration.ts: the six registers, what each list row says, the states a list filters on, which drawer an
// address opens, and why an action is greyed.

export type RegId = "risks" | "improvements" | "complaints" | "conflicts" | "wellbeing" | "support" | "third-parties";
export type Counts = { open: number; dueSoon: number; overdue: number };
export type Summary = Partial<Record<"risks" | "improvements" | "complaints" | "conflicts" | "wellbeing" | "support" | "thirdParties", Counts | null>> & { wellbeingAllowed?: boolean };
export type AccessLike = { edit: boolean; switchView: boolean; ceo?: boolean; studentSupport?: boolean };

// rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): the six registers of Compliance › Registers and the drawer each record opens; no configurable value.
export const REGISTERS: { id: RegId; label: string; one: string; key: keyof Omit<Summary, "wellbeingAllowed">; open: string; icon: string }[] = [
  { id: "risks", label: "Risks", one: "risk", key: "risks", open: "risk", icon: "ri-alarm-warning-line" },
  { id: "improvements", label: "Improvements", one: "improvement", key: "improvements", open: "improvement", icon: "ri-line-chart-line" },
  { id: "complaints", label: "Complaints and appeals", one: "complaint or appeal", key: "complaints", open: "case", icon: "ri-feedback-line" },
  { id: "conflicts", label: "Conflicts of interest", one: "declaration", key: "conflicts", open: "conflict", icon: "ri-scales-3-line" },
  { id: "wellbeing", label: "Student wellbeing", one: "wellbeing record", key: "wellbeing", open: "wellbeing", icon: "ri-heart-pulse-line" },
  // rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): the Student Support Register beside the others; no configurable value.
  { id: "support", label: "Student support", one: "support case", key: "support", open: "support", icon: "ri-hand-heart-line" },
  { id: "third-parties", label: "Third parties", one: "third party", key: "thirdParties", open: "party", icon: "ri-shake-hands-line" },
];
export const regOf = (open: string | null): RegId | null => {
  const kind = (open ?? "").split(":")[0];
  return REGISTERS.find((r) => r.open === kind)?.id ?? null;
};
/** "risk:new" | "risk:<id>" | "improvement:from:complaint:<id>" -> what the drawer shows. */
export function parseOpen(open: string | null): { reg: RegId; mode: "new" | "record"; id?: string; from?: { kind: FromKind; ref: string } } | null {
  if (!open) return null;
  const [kind, a, b, c] = open.split(":");
  const reg = REGISTERS.find((r) => r.open === kind)?.id;
  if (!reg || !a) return null;
  if (a === "new") return { reg, mode: "new" };
  if (a === "from" && reg === "improvements" && FROM_KINDS.some(([k]) => k === b) && c) return { reg, mode: "new", from: { kind: b as FromKind, ref: c } };
  if (!/^[0-9a-f-]{36}$/i.test(a)) return null;
  return { reg, mode: "record", id: a };
}

// rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): what an improvement can come from (staff confirm, never automatic); no configurable value.
export type FromKind = "complaint" | "risk" | "audit" | "check" | "improvement";
export const FROM_KINDS: [FromKind, string][] = [["complaint", "A resolved complaint"], ["risk", "A high risk"], ["audit", "An audit finding"], ["check", "A failed compliance check"], ["improvement", "An improvement that did not work"]];
/** Prefill of "Add improvement" from where it came from (staff confirm and can change everything). */
export function improvementPrefill(kind: FromKind, title: string): { title: string; source: string } {
  const t = title.trim().slice(0, 150);
  if (kind === "complaint") return { title: `Improve after complaint: ${t}`, source: "complaint" };
  if (kind === "risk") return { title: `Reduce risk: ${t}`, source: "monitoring" };
  if (kind === "audit") return { title: `Act on audit finding: ${t}`, source: "audit" };
  if (kind === "check") return { title: `Fix compliance check: ${t}`, source: "monitoring" };
  return { title: `Follow-up: ${t}`, source: "monitoring" };
}

// rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): a risk rated 15 or more (likelihood x consequence) is high, 8 or more medium; no configurable value.
export const riskLevel = (l?: number | null, c?: number | null) => {
  const s = (l ?? 0) * (c ?? 0);
  return s >= 15 ? { label: "High", chip: "bg-red-100 text-red-800", score: s, high: true } : s >= 8 ? { label: "Medium", chip: "bg-amber-100 text-amber-800", score: s, high: false } : { label: "Low", chip: "bg-emerald-100 text-emerald-800", score: s, high: false };
};

// rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): the state a register row shows (overdue past its date, due soon within the due-soon days); no configurable value.
export type RowState = "overdue" | "due" | "open" | "check" | "closed";
export const ROW_STATE: Record<RowState, { label: string; chip: string }> = {
  overdue: { label: "Overdue", chip: "bg-red-100 text-red-800" },
  due: { label: "Due soon", chip: "bg-amber-100 text-amber-800" },
  open: { label: "Open", chip: "bg-sky-100 text-sky-800" },
  check: { label: "Check due", chip: "bg-violet-100 text-violet-800" },
  closed: { label: "Closed", chip: "bg-background-100 text-foreground-700" },
};
export function rowState(open: boolean, date: string | null | undefined, today: string, soonDays: number, checkPending = false): RowState {
  if (!open) return checkPending ? (date && date < today ? "overdue" : "check") : "closed";
  if (!date) return "open";
  if (date < today) return "overdue";
  return date <= addDays(today, soonDays) ? "due" : "open";
}
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
export const STATE_FILTERS: [string, string][] = [["", "All"], ["active", "Open"], ["overdue", "Overdue"], ["due", "Due soon"], ["closed", "Closed"]];
export function matchesState(s: RowState, filter: string) {
  if (!filter) return true;
  if (filter === "active") return s !== "closed";
  if (filter === "due") return s === "due" || s === "check";
  return s === filter;
}
export const matchesSearch = (q: string, ...parts: (string | null | undefined)[]) => {
  const t = q.trim().toLowerCase();
  return !t || parts.some((p) => (p ?? "").toLowerCase().includes(t));
};

/** Why an add / change button is greyed (empty = allowed). Wellbeing: Student Support and Admins; the rest: Admin or RTO Manager. */
export function editReason(a: AccessLike, reg: RegId): string {
  if (a.switchView) return "Switch view is read-only.";
  if (reg === "wellbeing") return a.studentSupport ? "" : "Only Student Support and Admins can see student wellbeing records.";
  if (a.ceo && !a.edit) return "The CEO reads the registers; an Admin or RTO Manager changes them.";
  return a.edit ? "" : "Only an Admin or RTO Manager can change the registers.";
}
/** The "did it work?" check: greyed until its day and once answered. */
export function checkReason(item: { status: string; check_due_on: string | null; check_answer: string | null }, today: string): string {
  if (item.status !== "closed" || !item.check_due_on) return "The check comes 30 days after the improvement is closed.";
  if (item.check_answer) return "This check is already answered.";
  return item.check_due_on > today ? `The check opens on its day.` : "";
}

// rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): the kinds of wellbeing record and of third party; no configurable value.
export const WELLBEING_KINDS: [string, string][] = [["study_support", "Study support"], ["personal", "Personal"], ["welfare", "Welfare"], ["referral", "Referral"], ["critical_incident", "Critical incident"]];
export const PARTY_KINDS: [string, string][] = [["delivery_partner", "Delivery partner"], ["agent", "Education agent"], ["marketing", "Marketing"], ["other", "Other"]];
export const labelOf = (list: [string, string][], v: string | null | undefined) => list.find(([k]) => k === v)?.[1] ?? (v || "—");
// rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): an ABN is 11 digits (spaces allowed when typed); no configurable value.
export const abnOk = (v: string) => !v.trim() || /^[0-9]{11}$/.test(v.replace(/\s/g, ""));
export const countsText = (c: Counts | null | undefined) => c ? `${c.open} open · ${c.dueSoon} due soon · ${c.overdue} overdue` : "Not shown to you";

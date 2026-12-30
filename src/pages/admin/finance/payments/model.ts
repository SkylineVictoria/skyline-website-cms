// PAYMENT-CHARTS (owner 2026-12-09, the client's charts 01-05F): Finance › Payments, the shared types, labels, formatters and hooks of the
// finance views (library, approvals, credit notes, fees, enrolment changes, refunds, bad debt, reports). Every rule (roles, approvals,
// amounts, dates) is enforced in the database; the screens show its messages as they are.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): labels and display of database values; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { myFinanceRoles, type FinanceRoles } from "@/lib/financeAdmin";

export type Tone = "primary" | "accent" | "secondary" | "success" | "muted" | "warn";

/** One approval step of a subject (finance_approval_json). */
export interface ApprovalStep { id: string; round: number; step: number; action: string; role: string; roleLabel: string; status: string; summary: string | null;
  requestedBy: string | null; requestedAt: string; decidedBy: string | null; decidedRole: string | null; comments: string | null; decidedAt: string | null }

/** PAYMENT-PLAN-ROWS: how a library plan's rows are made: n x an amount, a number of equal instalments, or its own (Custom) rows. */
export type CalcMode = "amount" | "count" | "custom";
/** A Custom plan's row: its amount and the k-th frequency date from the course start, or (an edited date) days after the start. */
export interface CustomRow { amountCents: number; k?: number | null; dueDays?: number | null }
/** PLAN-SIDE (owner 2026-12-10): a library plan is for CoE students, VoE students or Both; the letter / induction take the plan matching the student's side. */
export type StudyLoad = "coe" | "voe" | "both";
export const STUDY_LOAD: Record<StudyLoad, string> = { both: "CoE and VoE", coe: "CoE students", voe: "VoE students" };
export interface LibraryDef { name: string; courseId: string; frequency: string; customDays: number | null; issueDaysBefore: number | null; feeOverrideCents: number | null;
  feeOverrideReason: string; description: string; calcMode: CalcMode; amountCents?: number | null; instalmentCount?: number | null; rows?: CustomRow[];
  /** PLAN-SIDE (owner 2026-12-10): the students the plan is for. */
  studyLoad?: StudyLoad;
  /** COMMISSION-IN-PLANS (owner 2026-12-11): agency commission is earned on the plan's instalments (each student's plan copies it). */
  commissionEligible?: boolean;
  /** Only an older plan's read-only preview (new plans put the balance last). */
  balancePosition?: "first" }
export interface PreviewRow { seq: number; amountCents: number; dueDate: string; issueDate: string; balance: boolean; k?: number | null; dueDays?: number; errors?: string[] }
export interface Preview { courseFeeCents: number | null; totalCents: number | null; startDate: string; courseEndDate: string | null; rows: PreviewRow[]; instalments: number;
  errors: string[]; warnings: string[]; calcMode?: CalcMode; regularCents?: number | null; sumCents?: number; differenceCents?: number; sumMessage?: string | null;
  rowErrors?: boolean; roundTo?: string;
  /** PLAN-INTAKE-END (owner 2026-12-10): where the course end comes from (the dated intake(s) starting on the sample start, else the course length),
   *  those intakes' ends, and the coming year's dated intakes to try. */
  courseEndSource?: "intake" | "course" | "given"; intakeEnds?: { studyLoad: string | null; endDate: string; name: string }[];
  intakes?: { startDate: string; sides: { studyLoad: string | null; endDate: string }[] }[] }
/** Who changed a library plan's rows (payment_template_log). */
export interface LibraryLogEntry { at: string; by: string | null; action: "created" | "saved" | "copied" | "total" | "commission";
  /** before / after: the rows of a save, or the Commission eligible switch of a "commission" entry (COMMISSION-IN-PLANS). */
  detail: { calcMode?: CalcMode; before?: { seq: number; amountCents: number; dueDays: number }[] | boolean | null; after?: { seq: number; amountCents: number; dueDays: number }[] | boolean;
    kind?: string; courseFeeCents?: number | null; beforeCents?: number | null; afterCents?: number | null; reason?: string | null; beforeReason?: string | null } }
export interface LibraryPlan { id: string; lineageId: string; version: number; previousId: string | null; name: string; status: string; courseId: string | null;
  courseCode: string | null; courseTitle: string | null; feeCents: number | null; feeOverrideCents: number | null; feeOverrideReason: string | null; totalCents: number | null;
  amountCents: number | null; frequency: string | null; customDays: number | null; balancePosition: "first" | "last" | null; issueDaysBefore: number | null; description: string | null;
  calcMode?: CalcMode; instalmentCount?: number | null; customRows?: CustomRow[] | null; log?: LibraryLogEntry[]; studyLoad?: StudyLoad; commissionEligible?: boolean;
  instalments: number; legacy: boolean; createdAt: string; createdBy: string | null; updatedAt: string | null; updatedBy: string | null; submittedAt: string | null;
  submittedBy: string | null; approvedAt: string | null; deactivatedAt: string | null; deactivatedBy: string | null; deactivationReason: string | null;
  studentPlans: number; versionStudentPlans: number; newerDraft: string | null;
  preview?: Preview; approvals?: ApprovalStep[]; versions?: { id: string; version: number; status: string; approvedAt: string | null }[] }
export interface LibraryCourse { id: string; code: string | null; name: string | null; tuitionCents: number; durationWeeks: number | null }
export interface LibraryList { roles: FinanceRoles; counts: Record<string, number>; plans: LibraryPlan[]; courses: LibraryCourse[] }

export const PLAN_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "muted" }, pending_rto: { label: "Waiting for the RTO Manager", tone: "warn" }, pending_ceo: { label: "Waiting for the CEO", tone: "warn" },
  returned: { label: "Returned for changes", tone: "accent" }, rejected: { label: "Rejected", tone: "secondary" }, active: { label: "Active", tone: "success" },
  inactive: { label: "Inactive", tone: "muted" },
};
export const FREQUENCY: Record<string, string> = { weekly: "Weekly", fortnightly: "Fortnightly", monthly: "Monthly", quarterly: "Quarterly", half_yearly: "Half-yearly", custom: "Every N days" };
export const APPROVAL_STATUS: Record<string, { label: string; tone: Tone }> = {
  waiting: { label: "Waiting", tone: "muted" }, pending: { label: "Pending", tone: "warn" }, approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "secondary" }, returned: { label: "Returned", tone: "accent" }, cancelled: { label: "Cancelled", tone: "muted" },
};
export const SUBJECT_LABEL: Record<string, string> = { plan_template: "Library plan", plan_variation: "Plan variation", credit_note: "Credit note", refund: "Refund", refund_exception: "Refund exception (student has started)",
  write_off: "Write-off", write_off_reversal: "Write-off reversal", debt_release: "Debt release", external_referral: "External referral", fee_type: "Fee type",
  fee_charge: "Fee to charge", fee_waiver: "Fee waiver", fee_reversal: "Fee reversal", credit_transfer: "Credit transfer",
  plan_activation: "Plan activation (Qualification end / offer tuition)", scholarship: "Scholarship", offer_tuition: "Offer tuition (scholarship / override)", plan_change: "Plan change (commission or charge)",
  // ACM (client 2026-12-10): commission variations and moves of a student to another agency
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  acm_variation: "Commission variation", acm_reassignment: "Move to another agency", friend_credit: "Bring a friend credit" };

/** A generic status pill: a known label, else the status with its underscores as spaces. */
export const statusOf = (map: Record<string, { label: string; tone: Tone }>, status: string | null | undefined) =>
  map[status ?? ""] ?? { label: (status ?? "—").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), tone: "muted" as Tone };

const pad = (n: number) => String(n).padStart(2, "0");
/** DD/MM/YYYY of a date (YYYY-MM-DD) or a timestamp (shown in Melbourne time). */
export function day(value: string | null | undefined): string {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString("en-AU", { timeZone: rtoZone(), day: "2-digit", month: "2-digit", year: "numeric" });
}
/** DD/MM/YYYY HH:MM of a timestamp, Melbourne time. */
export function when(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : `${day(value)} ${d.toLocaleTimeString("en-AU", { timeZone: rtoZone(), hour: "2-digit", minute: "2-digit", hour12: false })}`;
}
/** Today in Melbourne as YYYY-MM-DD (the date inputs). */
export const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });
export const yesterdayIso = () => { const d = new Date(`${todayIso()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
/** Dollars typed by staff ("1,250.50", "$300") to cents; null when empty or not a number. */
export function toCents(dollars: string): number | null {
  const t = dollars.replace(/[$,\s]/g, "");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
export const centsInput = (cents: number | null | undefined) => (cents == null ? "" : (cents / 100).toFixed(2));
export const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** The signed-in person's finance roles; `act` is false in Switch view and while loading (screens are read-only then). */
export function useFinanceRoles() {
  const [roles, setRoles] = useState<FinanceRoles | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { void myFinanceRoles().then(setRoles).catch((e) => setError(errorText(e, "Your finance roles could not be read."))); }, []);
  const act = Boolean(roles && !roles.switchView);
  return { roles, error, act, admin: act && Boolean(roles?.admin), rto: act && Boolean(roles?.rtoManager), ceo: act && Boolean(roles?.ceo), accountant: act && Boolean(roles?.accountant) };
}
export type RoleState = ReturnType<typeof useFinanceRoles>;

/** Why the signed-in roles cannot do an action (null when they can): shown on the disabled button. */
export function whyNot(roles: RoleState, ok: boolean, who: string): string | null {
  if (!roles.roles) return "Reading your roles…";
  if (roles.roles.switchView) return "Switch view is read-only.";
  return ok ? null : `Only the ${who} can do this.`;
}

/** The open item of a view, kept in the address (?open=<id>, or another key) so a reload or a shared link reopens its drawer. With `local`
 *  (a panel embedded in another screen) it is kept in the component instead. */
export function useOpenItem(key = "open", local = false): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const [own, setOwn] = useState<string | null>(null);
  const set = useCallback((id: string | null) => {
    if (local) { setOwn(id); return; }
    setParams((p) => { const n = new URLSearchParams(p); if (id) n.set(key, id); else n.delete(key); return n; }, { replace: true });
  }, [key, local, setParams]);
  return [local ? own : params.get(key), set];
}

/** A list loader: rows, error, busy and reload. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    setBusy(true); setError("");
    try { setData(await run()); } catch (e) { setError(errorText(e, "The list could not be loaded.")); } finally { setBusy(false); }
  }, [run]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, busy, reload, setData };
}

export interface ReportSheet { name: string; columns: string[]; rows: (string | number | boolean | null)[][] }
export interface FinanceReport { day: string; kind: string; title: string; sheets: ReportSheet[] }

/** The day's report as an Excel workbook, one sheet per register (amounts are dollars already). */
export async function downloadReportWorkbook(report: FinanceReport): Promise<void> {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const cell = (v: string | number | boolean | null) => (v == null ? null : typeof v === "number" ? { type: Number, value: v }
    : typeof v === "boolean" ? { type: String, value: v ? "Yes" : "No" } : { type: String, value: String(v) });
  const sheets = (report.sheets.length ? report.sheets : [{ name: "Report", columns: ["Nothing to report"], rows: [] }]).map((s) => ({
    sheet: s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31),
    data: [s.columns.map((value) => ({ value, fontWeight: "bold" as const })), ...s.rows.map((r) => r.map(cell))],
    columns: s.columns.map((c) => ({ width: Math.min(Math.max(c.length + 4, 12), 40) })),
  }));
  await writeXlsxFile(sheets).toFile(`finance-${report.kind}-${report.day}.xlsx`);
}

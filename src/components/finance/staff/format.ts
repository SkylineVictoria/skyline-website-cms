// PAYMENT-CHARTS (owner 2026-12-09): shared helpers of Student › Fees & payments (staff): dates as DD/MM/YYYY, money from cents, labels,
// and what the signed-in staff member may do (the database checks every action again; Switch view is read-only).
import { rtoZone } from "@/lib/brandText";
import type { FinanceRoles } from "@/lib/financeAdmin";
import { institutionToday } from "@/lib/timeZone";
import { isoDateIn } from "@/lib/hrTime";
import type { BadgeTone } from "@/lib/studentPaymentsRules";

export { centsToDollars as money } from "@/lib/financeAdmin";
export { parseMoney, centsToInput } from "@/lib/studentPaymentsRules";

/** DD/MM/YYYY from an ISO date, or from a timestamp in Melbourne time (MELBOURNE-DATES 2026-12-18: an offer accepted at 05:19 on
 *  18 Dec in Melbourne showed 17/12, the UTC date); "—" when empty. */
export const day = (iso: string | null | undefined) => {
  const s = String(iso ?? "");
  const local = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s) && !Number.isNaN(new Date(s).getTime()) ? isoDateIn(s) : s;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(local);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
};
/** DD/MM/YYYY HH:mm in Melbourne time from a timestamp. */
export const when = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-AU", { timeZone: rtoZone(), day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
};
export const today = () => institutionToday();
export const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** What the signed-in staff member may do here (Switch view: nothing). Mirrors the database's finance_require lists. */
export interface Can {
  readOnly: boolean; editDraft: boolean; note: boolean; propose: boolean; recordPayment: boolean; remind: boolean; raiseFee: boolean; waiveFee: boolean;
  hold: boolean; refund: boolean; /** REFUND-RULES-2: raise a refund exception (Admin or RTO Manager). */ refundException: boolean; decide: (role: string) => boolean;
  /** OFFER-TUITION: remove a draft's $0 instalments (Admin, RTO Manager or CEO). */
  removeZero: boolean;
  /** PLAN-LAST-INSTALMENT: add an extended CoE / VoE or correct the course end (Admin or RTO Manager). */
  extendEnd: boolean;
}
export function canFrom(r: FinanceRoles | null | undefined): Can {
  const ro = !r || Boolean(r.switchView) || !(r.admin || r.rtoManager || r.ceo || r.accountant);
  const a = !ro && r!.admin, m = !ro && r!.rtoManager, c = !ro && r!.ceo, acc = !ro && r!.accountant;
  return {
    readOnly: ro, editDraft: a, removeZero: a || m || c, note: a || acc, propose: a || m || c, recordPayment: a || acc, remind: !ro, raiseFee: a || m, waiveFee: a || m || c,
    hold: a || m || c, refund: a || m || c, refundException: a || m, extendEnd: a || m,
    decide: (role: string) => !ro && (role === "rto_manager" ? m : role === "ceo" ? c : role === "rto_or_ceo" ? m || c : false),
  };
}

// rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): status labels of the database's statuses; no configurable value.
export const INSTALMENT: Record<string, { label: string; tone: BadgeTone }> = {
  draft: { label: "Draft", tone: "muted" }, upcoming: { label: "Upcoming", tone: "muted" }, due: { label: "Due", tone: "warn" }, overdue: { label: "Overdue", tone: "accent" },
  partially_paid: { label: "Partially paid", tone: "secondary" }, paid: { label: "Paid", tone: "success" }, credited: { label: "Credited", tone: "success" },
  waived: { label: "Waived", tone: "muted" }, on_hold: { label: "On hold", tone: "secondary" }, excluded: { label: "Excluded", tone: "muted" }, cancelled: { label: "Cancelled", tone: "muted" },
};
export const PLAN: Record<string, { label: string; tone: BadgeTone }> = {
  draft: { label: "Draft", tone: "warn" }, active: { label: "Active", tone: "primary" }, on_hold: { label: "On hold", tone: "secondary" },
  completed: { label: "Paid in full", tone: "success" }, cancelled: { label: "Cancelled", tone: "muted" }, awaiting_signature: { label: "Awaiting signature", tone: "warn" },
};
export const STAGE: Record<string, string> = {
  warning_1: "First warning", warning_2: "Second warning", final: "Final notice", urgent_review: "Urgent RTO Manager review",
};
export const ROLE: Record<string, string> = { rto_manager: "RTO Manager", ceo: "CEO", rto_or_ceo: "RTO Manager or CEO", admin: "Admin", accountant: "Accountant" };
export { methodLabel as methodName } from "@/lib/studentPaymentsRules";
export const CREDIT_KIND: Record<string, string> = {
  correction: "Correction", conditional_waiver: "Fee waived", reduction: "Reduction", refund: "Refund", write_off: "Write-off",
};
export const statusWords = (s: string) => s.replace(/_/g, " ");

/** A small text button used in tables and lists. */
export const linkButton = "text-xs font-semibold text-primary-700 hover:underline disabled:opacity-50";

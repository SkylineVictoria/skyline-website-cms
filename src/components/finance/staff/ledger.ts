// PAYMENT-CHARTS (owner 2026-12-09): a Qualification's invoices for the ledger lists. With a plan they are the plan's own invoices (scoped to the
// Qualification, with their ledger kind); the lines come from the student's invoice list when it has them. Without a plan the student's
// invoices of the same course are shown (an older invoice has no kind: it is read from its lines).
import type { Invoice, InvoiceItem } from "@/pages/admin/lib/invoices";
import type { PlanInvoice } from "@/lib/studentPayments";

export interface LedgerInvoice {
  id: string; number: string | null; kind: string | null; description: string | null; date: string | null; dueDate: string | null; totalCents: number;
  paidCents: number; creditedCents: number; balanceCents: number; isVoid: boolean; items: InvoiceItem[];
}

export function ledgerInvoices(planInvoices: PlanInvoice[] | null | undefined, studentInvoices: Invoice[], courseId: string | null): LedgerInvoice[] {
  const byId = new Map(studentInvoices.map((i) => [i.id, i]));
  if (planInvoices) return planInvoices.map((v) => ({
    id: v.id, number: v.number, kind: v.kind, description: v.description, date: v.invoiceDate, dueDate: v.dueDate, totalCents: v.totalCents, paidCents: v.paidCents,
    creditedCents: v.creditedCents, balanceCents: v.balanceCents, isVoid: v.void, items: byId.get(v.id)?.items ?? [],
  }));
  return studentInvoices.filter((i) => courseId && i.courseId === courseId).map((i) => ({
    id: i.id, number: i.number, kind: null, description: i.description, date: i.date, dueDate: i.dueDate, totalCents: i.totalCents, paidCents: i.paidCents,
    creditedCents: i.creditedCents, balanceCents: i.balanceCents, isVoid: i.status === "void", items: i.items,
  }));
}

// rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): labels of the ledger's invoice kinds; no configurable value.
const KIND: Record<string, string> = {
  tuition: "Tuition", non_tuition: "Non-tuition", late_fee: "Late fee", reassessment: "Reassessment", other: "Other",
};
/** The invoice's kind as staff read it; the initial fees invoice (non-tuition, enrolment and material lines) is named as such. */
export function invoiceKind(i: LedgerInvoice): string {
  const types = i.items.map((x) => String(x.feeType));
  const initial = /^initial fees/i.test(i.description ?? "") || (types.includes("enrolment") && types.includes("materials"));
  if (i.kind) return i.kind === "non_tuition" && initial ? "Initial fees (non-tuition)" : KIND[i.kind] ?? i.kind;
  if (types.includes("late_fee")) return "Late fee";
  if (initial) return "Initial fees (non-tuition)";
  return types.length && types.every((t) => t === "tuition") ? "Tuition" : "Non-tuition";
}
/** PAYMENTS-LAYOUT (owner 2026-12-18): the fee section an invoice belongs to on the Payments tab (non-tuition, tuition, other). */
export function invoiceSection(i: LedgerInvoice): "tuition" | "non_tuition" | "other" {
  if (i.kind === "tuition" || i.kind === "non_tuition") return i.kind;
  if (i.kind) return "other";
  const k = invoiceKind(i);
  return k === "Tuition" ? "tuition" : k === "Late fee" ? "other" : "non_tuition";
}
export function invoiceStatus(i: LedgerInvoice, todayIso: string): string {
  if (i.isVoid) return "void";
  if (i.totalCents > 0 && i.balanceCents === 0) return i.creditedCents >= i.totalCents ? "credited" : "paid";
  if (i.dueDate && i.dueDate < todayIso) return "overdue";
  return i.paidCents > 0 ? "part paid" : "unpaid";
}

type PillTone = "success" | "accent" | "warn" | "muted";
// PAYMENTS-ROWS (owner 2026-12-21)
/** "Initial fees" rather than "Initial fees (non-tuition) · Initial fees": the description, else the kind, never both. */
export function invoiceLabel(i: LedgerInvoice): string {
  const clean = (s: string) => s.replace(/\s*\(non-tuition\)/gi, "").trim();
  return clean(i.description ?? "") || clean(invoiceKind(i));
}
/** Paid / Part paid / Due / Overdue (and Credited / Void) with its colour. */
export function invoicePill(i: LedgerInvoice, now: string): { label: string; tone: PillTone } {
  const s = invoiceStatus(i, now);
  if (s === "paid") return { label: "Paid", tone: "success" };
  if (s === "credited") return { label: "Credited", tone: "success" };
  if (s === "void") return { label: "Void", tone: "muted" };
  if (s === "overdue") return { label: i.paidCents > 0 ? "Overdue (part paid)" : "Overdue", tone: "accent" };
  if (s === "part paid") return { label: "Part paid", tone: "warn" };
  return { label: "Due", tone: "muted" };
}

// INITIAL-FEES part 2 (owner 2026-12-11): a student's fees in three sections (tuition; non-tuition = enrolment and material, initial fees
// included; other fees = library, custom, late and reassessment fees) with invoiced, paid, credited, outstanding and overdue, plus every
// invoice with something left to pay (the dues). Staff read it with student_fee_summary_get (finance staff / admins), the student with
// portal_my_fee_summary (null when the signed-in user is not a student). Void invoices are left out by the database.
import { supabase } from "@/pages/admin/lib/supabase";

export type FeeSectionKey = "tuition" | "non_tuition" | "other";
export interface FeeSection {
  key: FeeSectionKey; label: string; invoices: number; invoicedCents: number; paidCents: number; creditedCents: number; balanceCents: number;
  overdueCents: number; /** Tuition only: plan instalments not invoiced yet. */ scheduledCents: number;
}
export interface FeeDue {
  invoiceId: string; number: string | null; section: FeeSectionKey; description: string | null; courseCode: string | null; dueDate: string | null;
  balanceCents: number; overdue: boolean; initialFee: boolean; applicationId: string | null; enrolmentId: string | null;
  /** A charged library or custom fee: the student pays it with Pay now (portal_invoice_payment). */ otherFee: boolean;
}
export interface FeeSummary { today: string; sections: FeeSection[]; outstandingCents: number; overdueCents: number; dues: FeeDue[] }

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
const normalise = (d: Partial<FeeSummary> | null): FeeSummary | null => d ? {
  today: d.today ?? "", sections: d.sections ?? [], outstandingCents: Number(d.outstandingCents ?? 0), overdueCents: Number(d.overdueCents ?? 0), dues: d.dues ?? [],
} : null;

/** Staff: the student's fee summary (Student › Fees & payments). */
export const staffFeeSummary = async (studentId: string) => normalise(await rpc<Partial<FeeSummary> | null>("student_fee_summary_get", { p_student: studentId }));
/** Student portal: the signed-in student's own fee summary (null when not a student). */
export const myFeeSummary = async () => normalise(await rpc<Partial<FeeSummary> | null>("portal_my_fee_summary"));

export const SECTION_SHORT: Record<FeeSectionKey, string> = { tuition: "Tuition", non_tuition: "Non-tuition (enrolment and material)", other: "Other fees" };

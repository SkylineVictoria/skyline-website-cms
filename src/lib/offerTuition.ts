// OFFER-TUITION (owner 2026-12-14): the tuition on an offer letter, per course (standard, the agency's default scholarship, a promo code
// or a manual tuition the CEO approves), promo codes and the agency default scholarship. Every rule (who may set what, when the CEO
// decides, code validity, the send guard) is the database's; its messages are shown as they are.
import { supabase } from "@/pages/admin/lib/supabase";

/**
 * OFFER-TUITION-SLUG (owner 2026-12-17): the application courses whose stored course is not a course id. The tuition is worked out by the
 * database from the course id, so such a course would show $0: the drawer shows "Course not found" for it and keeps Send blocked instead.
 * A failed lookup blocks nothing (the database still refuses what it must).
 */
export async function coursesNotFound(ids: string[]): Promise<string[]> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return [];
  const { data, error } = await supabase.from("cms_courses").select("id").in("id", wanted);
  if (error) return [];
  const found = new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
  return wanted.filter((id) => !found.has(id));
}

export type TuitionChoice = "standard" | "agency" | "promo" | "override";
export type TuitionStatus = "ready" | "awaiting_ceo" | "approved";

export interface TuitionState {
  applies: boolean; choice?: TuitionChoice; virtual?: boolean; status?: TuitionStatus; finalCents?: number | null; standardCents?: number | null;
  scholarshipCents?: number | null; scholarshipName?: string | null; approvedCents?: number | null; code?: string | null; overrideCents?: number | null;
  label?: string; source?: string; legacyPercent?: number;
}
export interface OfferTuitionCourse {
  courseId: string; code: string | null; title: string | null; standardCents: number | null; state: TuitionState; legacyPercent: number | null;
  reason: string | null; requestedBy: string | null; requestedAt: string | null; lastDecision: "approved" | "rejected" | "returned" | null;
  decidedBy: string | null; decidedAt: string | null; decisionComment: string | null; approvalId: string | null;
}
export interface OfferTuitionLog { at: string; action: string; courseId: string | null; by: string | null; reason: string | null }
export interface OfferTuition {
  applicationId: string; agencyDefault: { name: string; cents: number } | null; courses: OfferTuitionCourse[]; canSet: boolean; canDecide: boolean; signed: boolean;
  log: OfferTuitionLog[];
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc(fn, args);
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

export const offerTuition = (applicationId: string) => rpc<OfferTuition>("offer_tuition_get", { p_application: applicationId });

export interface TuitionInput { choice: TuitionChoice; amountCents?: number | null; code?: string; overrideCents?: number | null; reason?: string }
export const setOfferTuition = (applicationId: string, courseId: string, input: TuitionInput) =>
  rpc<OfferTuition>("offer_tuition_set", { p_application: applicationId, p_course: courseId, p_data: input });

/** True while any course's tuition waits for the CEO (the offer cannot be sent). */
export const tuitionAwaiting = (t: OfferTuition | null) => (t?.courses ?? []).filter((c) => c.state.status === "awaiting_ceo").length;

export interface PromoCode {
  id: string; code: string; name: string; amountCents: number; courseId: string | null; courseCode: string | null; validFrom: string | null; validTo: string | null;
  maxUses: number | null; uses: number; active: boolean; updatedBy: string | null; updatedAt: string;
}
export const promoCodes = () => rpc<{ canEdit: boolean; codes: PromoCode[] }>("tuition_promo_admin", { p_action: "list", p_data: {} });
export const savePromoCode = (data: Partial<PromoCode> & { code: string; name: string; amountCents: number }) =>
  rpc<{ canEdit: boolean; codes: PromoCode[] }>("tuition_promo_admin", { p_action: "save", p_data: data });

export interface AgencyScholarship { agencyId: string; name: string | null; amountCents: number | null; setBy: string | null; setAt: string | null; canEdit: boolean }
export const agencyScholarship = (agencyId: string) => rpc<AgencyScholarship>("agency_scholarship_admin", { p_action: "get", p_data: { agencyId } });
export const setAgencyScholarship = (agencyId: string, name: string | null, amountCents: number | null) =>
  rpc<AgencyScholarship>("agency_scholarship_admin", { p_action: "set", p_data: { agencyId, name, amountCents } });

/** Dollars typed by staff ("1,500" or "1500.50") to cents; null when it is not an amount. */
export function dollarsToCents(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

// TRAINER-WEEK-HOURS (owner 2026-12-20): a trainer's Max hours a week = Billable + Non-billable, set by an Admin / RTO Manager; each batch
// is marked billable or non-billable; a trainer is never booked over their Max in a week (the database refuses it).
// rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): calls to the database functions; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

export type TrainerWeekRow = {
  id: string; isTrainer: boolean; max: number | null; billable: number | null; nonBillable: number | null;
  booked: number; bookedBillable: number; bookedNonBillable: number;
};

const num = (v: unknown) => (v == null ? null : Number(v));

export async function trainerWeekHours(monday: string): Promise<Record<string, TrainerWeekRow>> {
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  const { data, error } = await supabase.rpc("trainer_week_hours", { p_monday: monday });
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  if (error) throw new Error(error.message || "The trainers' hours a week could not be loaded.");
  const rows = ((data as { rows?: Record<string, unknown>[] } | null)?.rows ?? []).map((r): TrainerWeekRow => ({
    id: String(r.id), isTrainer: !!r.isTrainer, max: num(r.max), billable: num(r.billable), nonBillable: num(r.nonBillable),
    booked: Number(r.booked ?? 0), bookedBillable: Number(r.bookedBillable ?? 0), bookedNonBillable: Number(r.bookedNonBillable ?? 0),
  }));
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}

export async function setTrainerWeekLimits(profileId: string, max: number | null, billable: number | null, nonBillable: number | null) {
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  const { error } = await supabase.rpc("trainer_week_limits_set", { p_profile: profileId, p_max: max, p_billable: billable, p_non_billable: nonBillable });
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  if (error) throw new Error(error.message || "The hours a week were not saved.");
}

export async function batchBillableGet(batchId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("batch_billable_get", { p_batch: batchId });
  if (error) throw new Error(error.message || "The batch's billing could not be read.");
  return data !== false;
}

export async function batchBillableSet(batchId: string, billable: boolean) {
  const { error } = await supabase.rpc("batch_billable_set", { p_batch: batchId, p_billable: billable });
  if (error) throw new Error(error.message || "The batch's billing was not saved.");
}

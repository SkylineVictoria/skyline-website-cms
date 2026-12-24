import { supabase } from "@/pages/admin/lib/supabase";
import { readAgentForm } from "../../supabase/functions/_shared/agent-form";
import type { AddedField } from "../../supabase/functions/_shared/document-form";

/** SLIT's own questions of the agent documents in use now (all, or one document's). */
export async function staffQuestions(systemKeys: readonly string[]): Promise<AddedField[]> {
  const { data, error } = await supabase.rpc("agency_onboarding_templates");
  if (error) throw new Error(error.message);
  const list = ((data ?? []) as { systemKey: string; form?: unknown }[]).filter((t) => systemKeys.includes(t.systemKey)).flatMap((t) => readAgentForm(t.form)?.added ?? []);
  return list.filter((f, i) => f.by === "staff" && f.type !== "signature" && list.findIndex((x) => x.key === f.key) === i);
}

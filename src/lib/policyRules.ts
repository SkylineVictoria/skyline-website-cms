// POLICY-RULE-VARIABLES (owner 2027-01-02): the compliance values a policy can use as variables, and the ones a policy relies on.
// rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

/** One compliance value as a variable: what it is called, how it reads now, and the text to put in the policy. */
export interface RuleVariable { key: string; label: string; area?: string; words: string; source: string; token: string; chosen?: boolean; inText?: boolean }
const fail = (e: { message: string } | null) => { if (e) throw new Error(/function .* does not exist|schema cache/.test(e.message) ? "The rule variables need a database update that is not applied yet." : e.message); };
export async function ruleVariables(): Promise<RuleVariable[]> { const r = await supabase.rpc("studio_rule_variables"); fail(r.error); return (r.data ?? []) as RuleVariable[]; }
export async function itemRules(item: string): Promise<RuleVariable[]> { const r = await supabase.rpc("studio_item_rules", { p_item: item }); fail(r.error); return (r.data ?? []) as RuleVariable[]; }
export async function setItemRules(item: string, keys: string[]): Promise<RuleVariable[]> { const r = await supabase.rpc("studio_item_rules_set", { p_item: item, p_keys: keys }); fail(r.error); return (r.data ?? []) as RuleVariable[]; }
export const tokenText = (token: string) => `{{${token}}}`;

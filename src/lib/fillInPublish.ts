// STUDIO-SIMPLE (owner 2026-12-29: "no need publish and use, directly save and publish"): a fill-in form of a department is for that
// department's people; Save and publish also puts the new version in their workspaces, keeping the answer settings it already has.
// rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): publishing a fill-in form puts it in its department's workspaces; the server checks it; display and steps only.
import { supabase } from "@/pages/admin/lib/supabase";
import { audienceOfDepartment } from "@/lib/formsNeeded";
import type { StudioItem } from "@/lib/studioApi";

const LABEL: Record<string, string> = { student: "Students", staff: "Staff", agent: "Agents" };
/** Who fills in a form of this department ("" = not known: they are picked under Publish & Use). */
export const knownAudience = (department: string | null | undefined) => { const a = audienceOfDepartment(department); return a === "management" ? "staff" : a; };

interface Live { audiences: string[]; allow_changes: boolean; anonymous: boolean; repeatable: boolean; opens_at: string | null; closes_at: string | null }
const call = async <T,>(action: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc("studio_forms", { p_action: action, p_args: args });
  if (error) throw new Error(error.message);
  return data as T;
};
/** Puts the version in use in the workspaces of the form's people; "" when its people are not known. */
export async function publishToWorkspaces(item: StudioItem): Promise<string> {
  const who = knownAudience(item.department);
  if (!who) return "";
  const live = (await call<{ live: Live | null }>("responses", { item: item.id })).live;
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form already in workspaces keeps its people and answer settings; the server checks it; display and steps only.
  const audiences = live?.audiences?.length ? live.audiences : [who];
  await call("publish", { item: item.id, audiences, allow_changes: live?.allow_changes ?? false, anonymous: live?.anonymous ?? false, repeatable: live?.repeatable ?? false, opens_at: live?.opens_at ?? null, closes_at: live?.closes_at ?? null });
  return `It is in the ${audiences.map((a) => LABEL[a] ?? a).join(", ")} workspace now.`;
}

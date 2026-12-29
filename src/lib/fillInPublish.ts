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
/** FORM-DESTINATIONS (owner 2026-12-29: department, audience and destination are managed apart): publishing a version never puts a form in a
 *  workspace by itself. A form an admin already made available follows its new version, in the same workspaces with the same settings;
 *  otherwise "" (the admin picks the workspaces under "Make it available"). */
export async function publishToWorkspaces(item: StudioItem): Promise<string> {
  const live = (await call<{ live: (Live & { open?: boolean }) | null }>("responses", { item: item.id })).live;
  // rule-policy: technical form-destinations 2026-12-29 owner (FORM-DESTINATIONS): a form already in workspaces keeps its people and answer settings; a new one goes nowhere until an admin picks; display and steps only.
  if (!live?.open || !live.audiences?.length) return "";
  const audiences = live.audiences;
  await call("publish", { item: item.id, audiences, allow_changes: live?.allow_changes ?? false, anonymous: live?.anonymous ?? false, repeatable: live?.repeatable ?? false, opens_at: live?.opens_at ?? null, closes_at: live?.closes_at ?? null });
  return `It is in the ${audiences.map((a) => LABEL[a] ?? a).join(", ")} workspace now.`;
}

// CHANGE-LOG (owner 2026-12-26): the recorded links between Document Studio versions (what uses what), for the change log and the tree view.
// rule-policy: technical change-log 2026-12-26 owner (CHANGE-LOG): reading the links between items; display only, no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import type { StudioVersion } from "@/lib/studioApi";

export interface StudioLink { parent_version_id: string; role: string; child_item_id: string; child_version_id: string; mode: string }
export async function loadLinks(): Promise<StudioLink[]> {
  const { data, error } = await supabase.from("studio_links").select("parent_version_id, role, child_item_id, child_version_id, mode");
  if (error) throw new Error("The links between items could not be loaded.");
  return (data ?? []) as StudioLink[];
}
export const newest = (vs: StudioVersion[]) => [...vs].sort((a, z) => z.major - a.major || z.minor - a.minor || z.patch - a.patch || z.revision - a.revision)[0];
export const latestPublished = (versions: StudioVersion[], item: string) => newest(versions.filter((v) => v.item_id === item && v.state === "published"));

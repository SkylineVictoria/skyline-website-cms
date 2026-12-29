// Opens the floating communication popup (admin area) from anywhere: a person's Message button, the Communication Hub, etc.
import { supabase } from "@/pages/admin/lib/supabase";
export type CommPopupTarget = { conversationId?: string; teamId?: string; tab?: "conversations" | "people" | "teams" };
export const COMM_POPUP_EVENT = "skyline:comm-popup";
export function openCommPopup(target: CommPopupTarget = {}): void {
  window.dispatchEvent(new CustomEvent<CommPopupTarget>(COMM_POPUP_EVENT, { detail: target }));
}
/** Opens the messages with one person: "" when it opened, otherwise what went wrong. */
export async function openPersonMessages(kind: string, refId: string): Promise<string> {
  const { data, error } = await supabase.rpc("comm_open_conversation", { p_kind: kind, p_ref: refId });
  if (error) return error.message;
  openCommPopup({ conversationId: String(data) });
  return "";
}

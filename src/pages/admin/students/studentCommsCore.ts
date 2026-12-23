// STUDENT-FOUR-FOLDERS (owner 2026-12-23): the Communications folder's list: types, labels, the filter and the read (public.student_communications).

export type CommKind = "email" | "sms" | "whatsapp" | "note" | "notice" | "letter";
export interface CommItem { id: string; kind: CommKind; direction: string; subject: string; by: string; at: string; status: string; body: string | null; hidden: boolean }

export const KIND_LABEL: Record<CommKind, string> = { email: "Email", sms: "SMS", whatsapp: "WhatsApp", note: "Note", notice: "System notice", letter: "Letter" };
// rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
export const STATUS_LABEL: Record<string, string> = { delivered: "Delivered", sent: "Sent", failed: "Failed", not_sent: "Not sent", sending: "Sending", saved: "Saved", received: "Received" };

/** The items a filter and a search leave (search: subject, sender and text, any case). */
export function filterComms(items: CommItem[], kind: CommKind | "all", q: string): CommItem[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => (kind === "all" || i.kind === kind) && words.every((w) => `${i.subject} ${i.by} ${i.body ?? ""}`.toLowerCase().includes(w)));
}



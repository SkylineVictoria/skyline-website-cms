// STUDENT-FOUR-FOLDERS (owner 2026-12-23): the read of the Communications list (public.student_communications, read only).
import { supabase } from "@/pages/admin/lib/supabase";
import type { CommItem } from "./studentCommsCore";

/** The student's list (read only); null limit = the whole list (up to 300). */
export async function studentCommunications(studentId: string, limit?: number): Promise<{ items: CommItem[]; lastEmailAt: string | null }> {
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  const { data, error } = await supabase.rpc("student_communications", { p_student: studentId, ...(limit ? { p_limit: limit } : {}) });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { items?: CommItem[]; lastEmailAt?: string | null };
  return { items: d.items ?? [], lastEmailAt: d.lastEmailAt ?? null };
}

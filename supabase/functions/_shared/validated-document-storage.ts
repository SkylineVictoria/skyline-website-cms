import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkedDocumentCategory } from "./document-category.ts";

export async function recordDocumentCategory(admin: SupabaseClient, bucket: string, path: string, category: string, passportId: string | null, passportFirstName?: string | null): Promise<boolean> {
  if (!checkedDocumentCategory(category)) return true;
  // PASSPORT-NAME-ONLY: a passport upload stores the first name it read with its receipt (migration 20261218210000).
  const { data, error } = await admin.rpc("record_passport_matched_document", {
    p_bucket: bucket, p_path: path, p_category: category, p_passport_id: passportId,
    ...(category === "Passport" ? { p_first_name: passportFirstName ?? null } : {}),
  });
  return !error && data === true;
}

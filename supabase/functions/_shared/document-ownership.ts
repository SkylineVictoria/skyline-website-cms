import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { CheckDocumentCategory, DocumentCategoryProblem, DocumentToClassify } from "./document-extraction/classify.ts";

export type DocumentOwnership =
  | { ok: true; passportId: string | null; passportFirstName?: string | null }
  | ({ ok: false } & DocumentCategoryProblem);
export type CheckDocumentOwnership = (document: DocumentToClassify, ownerId: string) => Promise<DocumentOwnership>;

// rule-policy: technical passport-name-only 2026-12-18 owner (PASSPORT-NAME-ONLY): which uploads read or compare the passport first name; no configurable value.
const NAME_CHECKED = new Set(["Passport", "Visa", "English", "English Test", "English Certificate", "PTE"]);

export function checkDocumentOwnership(
  admin: SupabaseClient,
  bucket: "enrollment-documents" | "staff-documents",
  checkCategory: CheckDocumentCategory,
): CheckDocumentOwnership {
  return async (document, ownerId) => {
    const { data: current, error } = await admin.rpc("current_upload_passport", { p_bucket: bucket, p_owner: ownerId });
    if (error) return { ok: false, status: 503, error: "Passport checking is temporarily unavailable. Please try again." };
    // STAFF-NO-PASSPORT-FIRST (owner 2026-12-21: "dont make passport as mendatory"): a staff member's other documents do not wait for a
    // passport; only the uploads compared with its name (visa, English) still need it. Student uploads keep the passport first.
    // rule-policy: technical staff-no-passport-first 2026-12-21 owner: which uploads wait for the passport; no configurable value.
    if (!current && document.category !== "Passport" && (bucket !== "staff-documents" || NAME_CHECKED.has(document.category))) {
      return { ok: false, status: 422, error: "Upload the passport identity page before uploading other documents." };
    }
    // PASSPORT-NAME-TEXT (owner 2026-12-17): never send the passport file with another upload; its stored first name is compared as text.
    const passportFirstName = current && typeof current.firstName === "string" ? current.firstName : null;
    // PASSPORT-NAME-ONLY (owner 2026-12-18): the passport gives its first name; visa and English are compared with it; academic and
    // the rest are not compared with a name.
    const verifyName = NAME_CHECKED.has(document.category);
    let read: string | null | undefined;
    const problem = await checkCategory({ ...document, verifyName, passportFirstName, onPassportFirstName: (name) => { read = name; } });
    return problem ? { ok: false, ...problem } : { ok: true, passportId: current?.id ?? null, ...(read !== undefined ? { passportFirstName: read } : {}) };
  };
}

import { brandText } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";

/**
 * STUDENT-PROFILE-LOCK (owner 2026-12-22): the identity details a student cannot change from their own login (the database refuses
 * them in public.student_profile_save, migration 20261222140000). SLIT staff correct them.
 * APPLICATION-IDENTITY-LOCK (owner 2026-12-22, migration 20261222160000): once the student has a signed or submitted application or a
 * Qualification, agents and agency admins cannot change them either (profile and new applications); an application SLIT sent back stays
 * correctable. The database decides (public.identity_lock_state); the screens only show it.
 */
// rule-policy: technical student-profile-lock 2026-12-22 owner (STUDENT-PROFILE-LOCK): identity details a student may not change themselves; fixed, no configurable value.
export const STUDENT_LOCKED_FIELDS: ReadonlySet<string> = new Set([
  "title", "first_name", "middle_name", "last_name", "gender", "dob", "birth_city", "place_of_birth", "birth_country", "nationality", "citizenship",
]);

/** The database's refusal, word for word. */
export const STUDENT_LOCKED_MESSAGE = brandText("This detail can only be corrected by SLIT staff. Please contact student support.");

/** May this person change this detail on the student profile? Students never change the locked ones; agents not once the student is locked. */
// rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): agents and agency admins are locked once the student has a signed application or a Qualification; no configurable value.
export const profileFieldEditable = (field: string, mode: "staff" | "student" | "agent", identityLocked = false) =>
  !((mode === "student" || (mode === "agent" && identityLocked)) && STUDENT_LOCKED_FIELDS.has(field));

/** Is the student's identity locked for the signed-in person (on this application, when given)? Staff: never. */
export async function identityLockState(studentId: string | null, applicationId?: string | null): Promise<boolean> {
  const { data, error } = await supabase.rpc("identity_lock_state", { p_student: studentId, p_application: applicationId ?? null });
  if (error) return false; // the database still refuses; the screen only loses the lock icon
  return Boolean((data as { locked?: boolean } | null)?.locked);
}

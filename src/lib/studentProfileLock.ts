/**
 * STUDENT-PROFILE-LOCK (owner 2026-12-22): the identity details a student cannot change from their own login (the database refuses
 * them in public.student_profile_save, migration 20261222140000). SLIT staff correct them; agents and agency admins are unchanged.
 * A student changes their Australian address, mobile, phone, alternative email, preferred name and emergency contact.
 */
// rule-policy: technical student-profile-lock 2026-12-22 owner (STUDENT-PROFILE-LOCK): identity details a student may not change themselves; fixed, no configurable value.
export const STUDENT_LOCKED_FIELDS: ReadonlySet<string> = new Set([
  "title", "first_name", "middle_name", "last_name", "gender", "dob", "birth_city", "birth_country", "nationality", "citizenship",
]);

/** The database's refusal, word for word. */
export const STUDENT_LOCKED_MESSAGE = "This detail can only be corrected by SLIT staff. Please contact student support.";

/** May this person change this detail on the student profile? (students: not the locked ones; everyone else: as before). */
export const profileFieldEditable = (field: string, mode: "staff" | "student" | "agent") =>
  !(mode === "student" && STUDENT_LOCKED_FIELDS.has(field));

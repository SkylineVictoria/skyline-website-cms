/** MARK-FROM-ADMIN (owner 2026-12-02): what a screen offers for marking an attempt, read from the server's answer (no client of its own). */
export const NO_STAFF_PROFILE = "You need an active staff profile to mark. Ask HR to add one.";
export const markingPath = (attemptId: string) => `/staff/assessments/attempts/${encodeURIComponent(attemptId)}`;

export type MarkAccess = { kind: "can" } | { kind: "no"; message: string } | { kind: "unknown" };

/** asm_trainer attempt_get: an error, or the attempt with canAssess. */
export function readMarkAccess(error: { message?: string } | null, data: unknown): MarkAccess {
  if (error) {
    const m = error.message ?? "";
    if (/only active staff can assess/i.test(m)) return { kind: "no", message: NO_STAFF_PROFILE };
    if (/not your student|not your assignment/i.test(m)) return { kind: "no", message: "You are not the batch's trainer or an assessor of this assignment, so you cannot mark it." };
    if (/jwt|expired|sign in/i.test(m)) return { kind: "unknown" };
    return { kind: "no", message: m || "You cannot mark this attempt." };
  }
  const canAssess = !!(data && typeof data === "object" && (data as { canAssess?: boolean }).canAssess);
  return canAssess ? { kind: "can" } : { kind: "no", message: "Only a trainer with the trainer role, a named assessor or an administrator can mark this attempt." };
}

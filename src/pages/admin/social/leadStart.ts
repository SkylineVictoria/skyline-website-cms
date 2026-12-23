// SOCIAL: a lead's enrolment form. Fills the first step, and moves the lead to Enrolling once the application is started.
import { social } from "./api";
export interface LeadStart { firstName: string; lastName: string; email: string; phone: string; courseId: string | null }
export async function leadForEnrolment(id: string): Promise<LeadStart> {
  const l = await social<{ name: string; email: string | null; phone: string | null; courseId: string | null }>("social_lead_get", { p_id: id });
  const words = l.name.trim().split(/\s+/);
  return { firstName: words[0] ?? "", lastName: words.slice(1).join(" "), email: l.email ?? "", phone: l.phone ?? "", courseId: l.courseId };
}
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export const leadEnrolmentStarted = (id: string) => social("social_lead_step", { p_id: id, p_step: "enrol" }, true);

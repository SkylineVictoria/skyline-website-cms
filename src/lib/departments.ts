// DEPARTMENTS-ONE (owner 2026-12-29: "dept need to be same across board, student, staff, agent and website, so all can inherit"): the one list
// of departments every Document Studio screen uses (the departments of the policy catalogue). A department saved under an older name is read
// as its new one; an item without one takes the department the catalogue lists it under. Display only: nothing stored is rewritten.
// rule-policy: technical departments-one 2026-12-29 owner (DEPARTMENTS-ONE): one department list across Document Studio; display only.
import { POLICIES_NEEDED } from "@/lib/policiesNeeded";
import { FORMS_NEEDED } from "@/lib/formsNeeded";

/** The departments, in catalogue order (the "Conditional" group is a kind of policy, not a department). */
export const DEPARTMENTS: readonly string[] = POLICIES_NEEDED.filter((g) => g.code !== "I").map((g) => g.group);
const OLD: Record<string, string> = { hr: "Human Resources", "agent management": "Education Agents", academic: "Academic and LMS", compliance: "Compliance and Management",
  "student services": "Student Services", admissions: "Admissions", finance: "Finance" };
/** A stored department under its current name ("" when none). */
export const departmentName = (d: string | null | undefined) => { const t = (d ?? "").trim(); if (!t) return ""; return DEPARTMENTS.find((x) => x.toLowerCase() === t.toLowerCase()) ?? OLD[t.toLowerCase()] ?? t; };
const norm = (s: string) => s.trim().toLowerCase();
/** An item's department: its own, else where the catalogue lists a policy or form of that name. inherited says it came from the catalogue. */
export function departmentOf(i: { name: string; kind: string; department?: string | null }): { name: string; inherited: boolean } {
  const own = departmentName(i.department); if (own) return { name: own, inherited: false };
  const n = norm(i.name);
  const g = i.kind === "form_template" ? FORMS_NEEDED.find((f) => norm(f.name) === n)?.dept : POLICIES_NEEDED.find((x) => x.list.some((p) => norm(p.name) === n))?.group;
  return g && g !== "Conditional" ? { name: g, inherited: true } : { name: "", inherited: false };
}

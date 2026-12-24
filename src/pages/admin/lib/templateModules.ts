/**
 * TEMPLATES-HUB (owner 2026-12-22): the modules the Templates page is split into, in the sidebar order. Each template belongs to one
 * module by its kind (category) or, for a document to sign, by who signs it.
 */
import { isTemplateType } from "../../../../supabase/functions/_shared/hr-template";

export type TemplateModule = "all" | "students" | "agents" | "hr" | "documents" | "messages" | "flyers" | "certificates" | "check" | "kept";
export const TEMPLATE_MODULES: { id: TemplateModule; label: string; icon: string; description: string }[] = [
  // DOCUMENT-LIBRARY (owner 2026-12-24): every document to sign in one list; the other entries are filters of the same library
  { id: "all", label: "All documents", icon: "ri-folders-line", description: "Every document in one place: the same way to add, preview, use and change each one." },
  { id: "students", label: "Students & Admissions", icon: "ri-graduation-cap-line", description: "Letter of Offer, scholarship letter, the printed application form and the agreements students sign." },
  // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display / design data; no configurable value.
  { id: "agents", label: "Agents", icon: "ri-briefcase-4-line", description: "Agreements and forms for agents and agencies (onboarding, commission)." },
  { id: "hr", label: "HR", icon: "ri-user-star-line", description: "Offer letters, onboarding emails and the documents employees sign." },
  { id: "documents", label: "Other documents", icon: "ri-file-text-line", description: "Other documents sent for signature." },
  { id: "messages", label: "Messages", icon: "ri-chat-3-line", description: "Message templates used in Communication (email, SMS, chat)." },
  { id: "flyers", label: "Course flyers", icon: "ri-image-line", description: "Designs for the course flyer (Courses › a course › Flyer)." },
  { id: "certificates", label: "Certificates", icon: "ri-award-line", description: "Designs for the Certificate and Statement of Attainment with the record of results (LMS › Completion)." },
  // DOCUMENT-CENTRE (owner 2026-12-24): the check of every document, and the earlier files that new uploads replaced
  { id: "check", label: "Document check", icon: "ri-shield-check-line", description: "What needs attention in the documents: kinds with nothing in use, documents that cannot be signed, and more." },
  { id: "kept", label: "Kept files", icon: "ri-archive-line", description: "Earlier files that a new upload replaced. They are kept and can be opened; they can never be changed or removed." },
];
// rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): which module lists a template; display only.
const STUDENT_CATEGORIES = new Set(["student_offer_letter", "scholarship_letter", "application_form", "enrolment_agreement", "consent_form", "fee_agreement",
  "completion_letter", "enrolment_letter", "attendance_letter", "holiday_letter", "bank_address_letter", "other_letter", "transcript_letter", "leave_letter"]);
// rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): which module lists a template; display only.
const AGENT_CATEGORIES = new Set(["agency_agreement", "commission_agreement", "individual_agent_agreement"]);
// rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): which module lists a template; display only.
const HR_CATEGORIES = new Set(["employment_contract", "offer_letter", "hr_declaration"]);

export function templateModule(t: { category: string; audience: string }): TemplateModule {
  if (isTemplateType(t.category) || HR_CATEGORIES.has(t.category)) return "hr";
  if (STUDENT_CATEGORIES.has(t.category)) return "students";
  if (AGENT_CATEGORIES.has(t.category) || t.audience === "agent" || t.audience === "agency") return "agents";
  if (t.audience === "student") return "students";
  if (t.audience === "employee") return "hr";
  return "documents";
}
export const isTemplateModule = (v: string | null): v is TemplateModule => TEMPLATE_MODULES.some((m) => m.id === v);

/** DOCUMENT-LIBRARY: the library's filters that list documents to sign (the others open their own designer in the same page). */
export const SIGNING_MODULES: readonly TemplateModule[] = ["students", "agents", "hr", "documents"];
/** DOCUMENT-LIBRARY: the short chip names (the menu shows one Documents link). */
export const CHIP_LABEL: Partial<Record<TemplateModule, string>> = { all: "All", students: "Students", agents: "Agents", hr: "Staff", documents: "Other", messages: "Messages", flyers: "Flyers", certificates: "Certificates" };

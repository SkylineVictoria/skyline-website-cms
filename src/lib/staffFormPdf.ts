// STUDIO-FORMS-REST (owner 2026-12-28, "Finish remaining"): the staff registration form as a PDF. It is made here from the questions and the
// answers on file with the document PDF builder and the letterhead in use; nothing is stored, and a signed or issued document is never changed.
// rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the printed staff registration form (fixed rules STUDIO-FORMS-REST); display only, no configurable value.
import { loadStudio, versionInUse, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import { esc, renderPdf, type TemplateContent } from "@/lib/studioTemplates";
import { STAFF_FORM_STEPS, staffFormStep, staffFormValues, staffSections } from "@/lib/staffForm";
import { answerText, conditionHolds, type AddedField } from "../../supabase/functions/_shared/document-form";
import { EMPTY_STAFF_DETAILS, type StaffDetails } from "../../supabase/functions/_shared/validation/staff-onboarding";

const TITLE = "Staff registration form";
const day = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
// an answer is printed as it was typed: braces would read as a variable of the document
const cell = (text: string) => esc(text).replace(/[{}]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\n/g, "<br>");

/** The form as it prints: Skyline's own questions and the added ones, step by step, each with its answer (a question that does not apply is left out). */
export function staffFormHtml(details: StaffDetails, added: readonly AddedField[], answers: Record<string, string>, who: string, label?: string | null): string {
  const values = staffFormValues(details, answers);
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the printed staff registration form (fixed rules STUDIO-FORMS-REST); display only, no configurable value.
  const own = (name: string) => (name in values && !name.startsWith("x_") && typeof values[name] === "string" && ["is_australian_citizen", "tax_residency", "tax_free_threshold", "study_loan"].includes(name)
    ? String(values[name]) : name === "date_of_birth" ? day(details.date_of_birth) : String((details as unknown as Record<string, unknown>)[name] ?? ""));
  const row = (question: string, answer: string) => `<tr><td style="width:45%">${cell(question)}</td><td>${answer.trim() ? cell(answer) : "&mdash;"}</td></tr>`;
  const parts = staffSections.map((s, i) => {
    const rows = [...s.fields.filter((f) => conditionHolds(f.showIf, values)).map((f) => row(f.label, own(f.name))),
      ...added.filter((f) => staffFormStep(f) === STAFF_FORM_STEPS[i]?.id && conditionHolds(f.showIf, values)).map((f) => row(f.label, answerText(f, answers[f.key] ?? "")))];
    return `<h2>${cell(s.title)}</h2><table>${rows.join("")}</table>`;
  });
  return `<h1>${TITLE}</h1><p>${cell(who)}${label ? `, form version ${cell(label)}` : ""}</p>${parts.join("")}`;
}

/** The PDF, on the letterhead in use (none set: plain pages). */
export async function staffFormPdf(html: string, studio?: { items: StudioItem[]; versions: StudioVersion[] }, title = TITLE): Promise<Uint8Array> {
  const { items, versions } = studio ?? await loadStudio();
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the printed staff registration form (fixed rules STUDIO-FORMS-REST); display only, no configurable value.
  const letterhead = items.find((i) => i.kind === "letterhead" && i.is_default && i.status === "active");
  const version = versionInUse(versions, letterhead?.id);
  const content: TemplateContent = { title, variables: [], blocks: [{ type: "text", html }], ...(letterhead && version ? { letterhead: { item: letterhead.id, version: version.id, mode: "inherit" as const } } : {}) };
  return renderPdf(content, versions, {}, title, true);
}

/** Made-up details for the preview in Document Studio. */
export const SAMPLE_STAFF: StaffDetails = { ...EMPTY_STAFF_DETAILS, is_australian_citizen: false, first_name: "Alex", last_name: "Sample", date_of_birth: "1990-05-06", nationality: "Indian", passport_number: "P1234567",
  visa_subclass: "485", phone: "+61 412 345 678", address_street: "1 Sample St", address_suburb: "Melbourne", address_state: "VIC", address_postcode: "3000", address_country: "Australia",
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the printed staff registration form (fixed rules STUDIO-FORMS-REST); display only, no configurable value.
  emergency_name: "Sam Sample", emergency_phone: "+61 422 333 444", emergency_relationship: "Sibling", tax_residency: "resident", tax_free_threshold: "yes", study_loan: "no" };

/** UNIVERSAL-FORMS: a fill-in form as it prints: its questions with one person's answers (a question that does not apply is left out). */
// rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in, printed (fixed rules UNIVERSAL-FORMS); display only.
// FORM-SIGNATURE (owner 2026-12-29: "with form it must add sections"): the included policies print after the answers, and a signature
// question prints as its own section at the end: what is signed, the signature and the date, not as a table row.
// rule-policy: technical form-signature 2026-12-29 owner (FORM-SIGNATURE): how a signed fill-in form prints; display only.
export function answersHtml(title: string, added: readonly AddedField[], answers: Record<string, string>, who: string, label?: string | null, policies = "", signedOn = "", intro = ""): string {
  const shown = added.filter((f) => conditionHolds(f.showIf, answers));
  const rows = shown.filter((f) => f.type !== "signature").map((f) => { const a = answerText(f, answers[f.key] ?? ""); return `<tr><td style="width:45%">${cell(f.label)}</td><td>${a.trim() ? cell(a) : "&mdash;"}</td></tr>`; });
  const signs = shown.filter((f) => f.type === "signature").map((f) => { const v = answers[f.key] ?? "";
    const mark = /^data:image\/(png|jpeg);base64,/.test(v) ? `<img src="${v}" alt="Signature" style="height:60px">` : `<div style="height:48px;border-bottom:1px solid #333;width:60%"></div>`;
    const said = (f.help ?? "").split(/\n+|\s+-\s+/).map((l) => l.replace(/^(##\s*|-\s*)/, "").trim()).filter((l) => l && !/^declaration$/i.test(l));
    return `<section style="margin-top:18px"><h3>Declaration and signature</h3>${said.length ? `<ul>${said.map((l) => `<li>${cell(l)}</li>`).join("")}</ul>` : ""}${mark}<p style="font-size:11px">${cell(f.label)}${signedOn ? ` \u00b7 Date: ${cell(signedOn)}` : " \u00b7 Date:"}</p></section>`; });
  return `<h1>${cell(title)}</h1><p>${cell(who)}${label ? `, form version ${cell(label)}` : ""}</p>${intro ? `<section style="margin-bottom:12px">${intro}</section>` : ""}<table>${rows.join("")}</table>${policies ? `<section style="margin-top:18px">${policies}</section>` : ""}${signs.join("")}`;
}

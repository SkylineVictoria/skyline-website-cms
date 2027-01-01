// STUDIO-FORMS (owner 2026-12-28): the questions of a Document Studio form. They are the FormDelta the live form already uses, kept in the Studio
// version (content.form), so the one question editor, the one renderer and the one PDF serve both. Nothing here changes the live form.
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
import { rtoZone } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";
import { signingAdmin, type SigningTemplate } from "@/lib/signingApi";
import { formSpecOf, type FormSpec } from "@/lib/documentForms";
import { formPreview } from "@/lib/documentPreview";
import { isStudentLetterCategory } from "@/lib/offerLetters";
import { WORKFLOWS, isFillInForm, isQuestionForm, ofWorkflow, assemble, assembleForApplicationForm, applicationFormParts, renderPdf, type TemplateContent } from "@/lib/studioTemplates";
import { loadBrand } from "@/lib/letterheadDesigner";
import type { StudioItem, StudioVersion } from "@/lib/studioApi";
import { withPrinted } from "@/lib/agentFormSpots";
import { EMPTY_FORM, currentFields, readForm, type FormDelta } from "../../supabase/functions/_shared/document-form";

// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
export const takesForm = (workflow: string) => workflow !== "agency_agreement" && workflow !== "scholarship_letter";
export const workflowName = (id?: string) => (isFillInForm(id) ? "form" : WORKFLOWS.find((w) => w.id === id)?.label ?? id ?? "");

/** The live document a workflow uses: its default, or its only active one. */
export async function liveTemplate(workflow: string): Promise<SigningTemplate | null> {
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
  const live = ((await signingAdmin<{ templates: SigningTemplate[] }>("list")).templates ?? []).filter((t) => ofWorkflow(t, workflow) && t.status === "active");
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
  return live.find((t) => t.is_default) ?? (live.length === 1 ? live[0] : null);
}
/** What the form's questions are made of; a letter's also depends on its wording as this draft has it. */
export function specOfContent(c: TemplateContent, versions: StudioVersion[]): FormSpec | null {
  if (!c.form_kind) return null;
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  if (isQuestionForm(c.form_kind)) return formSpecOf({ category: "other", system_key: c.form_kind, kind: "text", title: "", form: c.form ?? null } as unknown as SigningTemplate);
  let body = "";
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  if (c.form_kind !== "application_form") { try { body = applicationFormParts(c, versions, c.title ?? "", c.form_kind).body_html; } catch { body = ""; } }
  return formSpecOf({ category: c.form_kind, system_key: null, kind: "text", title: c.title ?? "", body: "", body_html: body, form: c.form ?? null } as unknown as SigningTemplate);
}
/** Why Skyline needs each question, from the database (the same reasons the live form is checked with). */
export async function questionReasons(workflow: string, spec: FormSpec): Promise<Record<string, string>> {
  if (spec.letter || isFillInForm(workflow)) return {};
  const tpl = await liveTemplate(workflow);
  if (!tpl) return {};
  const { data, error } = await supabase.rpc("document_form_state", { p_id: tpl.id, p_names: currentFields(spec.sections, null, spec.steps).map((f) => f.name) });
  if (error) throw new Error(error.message);
  return ((data as { reasons?: Record<string, string> } | null)?.reasons ?? {});
}
/** The live form's questions, to start managing them here. An empty form is a real answer: Skyline's own questions, unchanged. */
export async function liveQuestions(workflow: string): Promise<{ form: FormDelta; form_kind: string }> {
  const tpl = await liveTemplate(workflow);
  if (!tpl) throw new Error(`There is no ${workflowName(workflow)} in use to take the questions from.`);
  return { form: readForm(tpl.form) ?? EMPTY_FORM, form_kind: workflow };
}
/** The PDF this draft prints, with the questions and made-up answers, made by the live form's own PDF code. Nothing is saved. */
/** FORM-BODY (owner 2026-12-29: "preview should be a combination of body, policy and form"): a fill-in form's policies and own wording,
 *  in their order, with SLIT's organisation details filled in and any other variable shown as [its name]. */
// rule-policy: technical form-body 2026-12-29 owner (FORM-BODY): how a fill-in form's policies and body read in the preview; display only.
export async function fillInSections(c: TemplateContent, versions: StudioVersion[]): Promise<{ intro: string; policies: string }> {
  if (!(c.blocks ?? []).some((b) => b.type === "part" || b.type === "text")) return { intro: "", policies: "" };
  const org = await loadBrand().then((b) => b as unknown as Record<string, string | null>, () => ({} as Record<string, string | null>));
  const FROM: Record<string, string> = { name: "name", legal_name: "legal_name", address: "address", phone: "phone", email: "email", website: "website", rto_code: "rto", cricos_code: "cricos", abn: "abn" };
  const vals: Record<string, string> = {};
  for (const v of c.variables ?? []) { const f = v.source.kind === "record" ? String((v.source as { field?: string }).field ?? "") : "", m = /^organisation\.(.+)$/.exec(f);
    vals[v.key] = (m && org[FROM[m[1]] ?? m[1]]) || `[${v.label}]`; }
  // FULL-FORM: the form's wording opens it; the policies follow the questions
  const of = (type: "part" | "text") => { try { return assemble({ ...c, blocks: (c.blocks ?? []).filter((b) => b.type === type) }, versions, vals).body; } catch { return ""; } };
  return { intro: of("text"), policies: of("part") };
}
export async function formPdf(item: StudioItem, c: TemplateContent, versions: StudioVersion[], answers: Record<string, string>, items?: StudioItem[]): Promise<Uint8Array> {
  const kind = c.form_kind ?? "application_form";
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the printed staff registration form (fixed rules STUDIO-FORMS-REST); display only, no configurable value.
  if (kind === "staff_registration_form") {
    const { SAMPLE_STAFF, staffFormHtml, staffFormPdf } = await import("@/lib/staffFormPdf");
    return staffFormPdf(staffFormHtml(SAMPLE_STAFF, (c.form ?? EMPTY_FORM).added, answers, "Alex Sample (made-up answers)"), items ? { items, versions } : undefined);
  }
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  if (isFillInForm(kind)) {
    const { answersHtml, staffFormPdf } = await import("@/lib/staffFormPdf");
    // the policies, clauses and signature sections it includes, as printed on the letterhead
    const policies = await fillInSections(c, versions);
    return staffFormPdf(answersHtml(c.title || item.name, (c.form ?? EMPTY_FORM).added, answers, "Made-up answers", null, policies.policies, new Date().toLocaleDateString("en-AU", { timeZone: rtoZone() }), policies.intro), items ? { items, versions } : undefined, c.title || item.name);
  }
  if (isQuestionForm(kind)) {
    const live = await liveTemplate(kind);
    if (!live) throw new Error(`The ${workflowName(kind)} is not set up yet.`);
    return formPreview(live, await withPrinted(live, c.form ?? EMPTY_FORM), answers);
  }
  // letters to staff and agents are printed by document-signing from the live template, so a draft is printed here by the same PDF builder
  if (kind !== "application_form" && !isStudentLetterCategory(kind)) return renderPdf(c, versions, answers, c.title || item.name);
  const parts = await assembleForApplicationForm(c, versions, c.title || item.name, kind);
  return formPreview({ ...parts, header_html: parts.header_html || null, footer_html: parts.footer_html || null, body: "", kind: "text", category: kind, system_key: null, form: c.form ?? null } as unknown as SigningTemplate, c.form ?? null, answers);
}

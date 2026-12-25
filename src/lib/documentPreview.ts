import { pdfBytes, signingAction, type SigningTemplate } from "@/lib/signingApi";
import { agentDocOf, isLetter, letterHtml } from "@/lib/documentForms";
import { buildLetterPdf, isStudentLetterCategory, loadLetterRegistry, sampleValues } from "@/lib/offerLetters";
import { letterAnswers, placeQuestions, questionVariables } from "../../supabase/functions/_shared/letter-questions";
import { readForm } from "../../supabase/functions/_shared/document-form";
import { printedDocument } from "../../supabase/functions/_shared/document-version";
import type { FormDelta } from "../../supabase/functions/_shared/document-form";

/** DYNAMIC-DOCUMENTS: the document's PDF with made-up answers, in the form as it is being edited (nothing is saved). */
export async function formPreview(t: SigningTemplate, form: FormDelta | null, answers: Record<string, string>, version?: number): Promise<Uint8Array> {
  t = printedDocument(t); // PRINTED-VERSION
  if (agentDocOf(t)) return pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "agent_onboarding_form_preview", systemKey: t.system_key, form, answers, ...(version ? { version } : {}) })).pdfBase64);
  if (isLetter(t)) {
    if (!isStudentLetterCategory(t.category)) return pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", id: t.id, form: form ?? { added: [] }, values: answers })).pdfBase64);
    const registry = await loadLetterRegistry();
    const printed = Object.fromEntries(Object.entries(letterAnswers(form, answers).values).map(([k, value]) => [k, { value, raw: value, source: "Sample", missing: false }]));
    return (await buildLetterPdf({ template: { title: t.title, headerHtml: t.header_html ?? null, bodyHtml: placeQuestions(letterHtml(t), readForm(t.form), form), footerHtml: t.footer_html ?? null },
      registry: [...registry, ...questionVariables(form)], values: { ...sampleValues(registry), ...printed }, sample: true })).bytes;
  }
  const { previewApplicationForm } = await import("@/pages/agency/lib/applicationPdf");
  return previewApplicationForm({ title: t.title, header_html: t.header_html ?? null, body_html: t.body_html ?? "", footer_html: t.footer_html ?? null }, null, { form, answers });
}

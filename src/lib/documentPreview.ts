import { pdfBytes, signingAction, type SigningTemplate } from "@/lib/signingApi";
import { agentDocOf } from "@/lib/documentForms";
import type { FormDelta } from "../../supabase/functions/_shared/document-form";

/** DYNAMIC-DOCUMENTS: the document's PDF with made-up answers, in the form as it is being edited (nothing is saved). */
export async function formPreview(t: SigningTemplate, form: FormDelta | null, answers: Record<string, string>, version?: number): Promise<Uint8Array> {
  if (agentDocOf(t)) return pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "agent_onboarding_form_preview", systemKey: t.system_key, form, answers, ...(version ? { version } : {}) })).pdfBase64);
  const { previewApplicationForm } = await import("@/pages/agency/lib/applicationPdf");
  return previewApplicationForm({ title: t.title, header_html: t.header_html ?? null, body_html: t.body_html ?? "", footer_html: t.footer_html ?? null }, null, { form, answers });
}

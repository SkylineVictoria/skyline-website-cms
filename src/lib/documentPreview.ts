import type { SigningTemplate } from "@/lib/signingApi";
import type { FormDelta } from "../../supabase/functions/_shared/document-form";

/** DYNAMIC-DOCUMENTS: the document's PDF with made-up answers, in the form as it is being edited (nothing is saved). */
export async function formPreview(t: SigningTemplate, form: FormDelta | null, answers: Record<string, string>): Promise<Uint8Array> {
  const { previewApplicationForm } = await import("@/pages/agency/lib/applicationPdf");
  return previewApplicationForm({ title: t.title, header_html: t.header_html ?? null, body_html: t.body_html ?? "", footer_html: t.footer_html ?? null }, null, { form, answers });
}

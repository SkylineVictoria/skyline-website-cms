// SCHOLARSHIPS (client 2026-12-10): a student letter built from a sectioned template (header / later-page header / body / footer HTML with
// {{variables}}) and the values the database gives (payment_scholarship_letter_data): the same builder for the staff preview (browser)
// and the official copy (document-signing, server). Runtime-neutral; the pictures are read by the caller and passed in.
import { buildDocumentPdf, linkedImages } from "./document-pdf.ts";
import { expandLetterBlocks, letterKeys, letterResolver, type LetterValue, type LetterVariable } from "./letter-variables.ts";

export interface StudentLetterSource {
  template: { id?: string; title: string | null; headerHtml: string | null; headerLaterHtml: string | null; bodyHtml: string | null; footerHtml: string | null };
  registry: LetterVariable[];
  values: Record<string, LetterValue>;
  fileName?: string;
}

const expand = (html: string | null | undefined) => html ? expandLetterBlocks(html, 1, { charges: 1, gst: false, discounts: [false] }) : null;

/** The pictures the letter needs: those in its HTML (template-assets) and picture variables with a URL value (the institute's logo). */
export function studentLetterImages(source: StudentLetterSource): string[] {
  const t = source.template;
  const parts = [expand(t.headerHtml), expand(t.headerLaterHtml), expand(t.bodyHtml), expand(t.footerHtml)];
  const used = new Set(letterKeys(parts.filter(Boolean).join("\n")));
  const pictures = source.registry.filter((v) => v.format === "image" && used.has(v.key)).map((v) => source.values[v.key]?.value)
    .filter((url): url is string => Boolean(url && /^https?:\/\//.test(url)));
  return [...new Set([...linkedImages(...parts), ...pictures])];
}

/** The letter as a PDF, with the variables still without a value (`missing`: an official copy is not made while one is left). */
export async function buildStudentLetterPdf(source: StudentLetterSource, images: Record<string, Uint8Array>, sample = false) {
  const t = source.template;
  return await buildDocumentPdf({
    title: t.title || "Letter", header: expand(t.headerHtml), headerLater: expand(t.headerLaterHtml), body: expand(t.bodyHtml) || "<p></p>", footer: expand(t.footerHtml),
    values: {}, brackets: false, images, curly: letterResolver(source.registry, source.values, [], "", sample),
  });
}

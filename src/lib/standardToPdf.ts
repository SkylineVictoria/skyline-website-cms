// rule-policy: technical standard-pdf-version 2026-12-24 owner (STANDARD-PDF-VERSION): a PDF made from the standard form keeps every box of the version in use; no configurable value.
// STANDARD-PDF-VERSION (owner 2026-12-24: "yes build save as pdf version"): the standard form made from an uploaded PDF, printed as a PDF in
// the browser (the same document engine the server uses), with every box of the version in use moved to where it now prints. Each box
// keeps its link, role, type and required flag, so a flow that fills or reads the PDF (agent onboarding) works with the new version
// unchanged. A box that cannot be found in the new layout stops the save: nothing is published with a box missing.
import type { TemplateField, SigningTemplate } from "@/lib/signingApi";
import { pdfToDocumentHtml } from "@/lib/pdfToStandard";
import { printedDocument } from "../../supabase/functions/_shared/document-version";
import { nextNumber } from "@/pages/admin/components/signing/documentFlows";
import { rebuildDocument } from "@/pages/admin/components/signing/standardTemplate";

const marker = (i: number) => `Box ${i + 1}`;
// rule-policy: technical standard-pdf-version 2026-12-24 owner (STANDARD-PDF-VERSION): page geometry of a signature box (height and least width as page fractions); layout, no configurable value.
const SIGNATURE_H = 0.045, SIGNATURE_MIN_W = 0.3;
/** Right edge of the body (15 mm margin) less a cell's padding, as a fraction of the page width. */
const RIGHT_EDGE = 0.92;

export interface StandardPdf { bytes: Uint8Array; fields: TemplateField[]; pages: number }

/** Where box i landed, from the engine's field labels "[Box n]" (the first copy when a box prints twice). */
export function placeBoxes(original: readonly TemplateField[], placed: ReadonlyArray<{ label: string; page: number; x: number; y: number; w: number; h: number }>): { fields: TemplateField[]; missing: string[] } {
  const at = new Map<number, (typeof placed)[number]>();
  for (const p of placed) {
    const m = /^\[Box (\d{1,4})\]$/.exec(p.label);
    if (m && !at.has(Number(m[1]) - 1)) at.set(Number(m[1]) - 1, p);
  }
  const missing: string[] = [];
  const fields = original.map((f, i) => {
    const p = at.get(i);
    if (!p) { missing.push(f.label || f.key || `box ${i + 1}`); return f; }
    if (f.type === "signature") {
      // a signature needs room above its line
      // rule-policy: technical standard-pdf-version 2026-12-24 owner (STANDARD-PDF-VERSION): a signature box at least SIGNATURE_H tall, ending on its printed line; layout, no configurable value.
      const h = Math.max(p.h, SIGNATURE_H), w = Math.min(Math.max(p.w, SIGNATURE_MIN_W), 1 - p.x);
      return { ...f, page: p.page, x: p.x, y: Math.max(0, p.y + p.h - h), w, h };
    }
    // the printed line is as long as its marker; the box keeps the width it had (as far as the right margin) so answers print in full
    return { ...f, page: p.page, x: p.x, y: p.y, w: Math.max(p.w, Math.min(f.w, RIGHT_EDGE - p.x)), h: p.h };
  });
  return { fields, missing };
}

/** The standard form of an uploaded PDF as a PDF, its boxes placed. Throws when a box is not found or a character cannot print. */
export async function standardFormPdf(template: SigningTemplate, source: Uint8Array): Promise<StandardPdf> {
  // every box, whatever it is, prints as a numbered blank so the engine reports where it went
  const numbered = template.fields.map((f, i) => ({ ...f, role: "signer", type: "text", label: marker(i), value: null, key: null })) as unknown as TemplateField[];
  const read = await pdfToDocumentHtml(source, numbered as never);
  // a signature gets two empty lines above its line, so the box has room to sign in
  template.fields.forEach((f, i) => { if (f.type === "signature") read.html = read.html.replace(`[${marker(i)}]`, `&nbsp;<br>&nbsp;<br>[${marker(i)}]`); });
  const first = read.html.match(/^<h2>(.*?)<\/h2>\n?/);
  const title = first ? new DOMParser().parseFromString(first[1], "text/html").body.textContent?.trim() || template.title || template.name : template.title || template.name;
  const body = first ? read.html.slice(first[0].length) : read.html;
  if (!body.trim()) throw new Error("No words could be read from this PDF (it may be a scan), so a standard form cannot be made from it.");
  // PRINTED-VERSION: a ready-made PDF cannot be filled later, so it prints the number it is saved with
  const rebuilt = printedDocument(await rebuildDocument({ ...template, kind: "text", title, body_html: body, body: null, header_html: "", footer_html: "" }), nextNumber(template, true));
  const { buildDocumentPdf, linkedImages } = await import("../../supabase/functions/_shared/document-pdf");
  const images: Record<string, Uint8Array> = {};
  for (const src of linkedImages(rebuilt.header_html, rebuilt.body_html, rebuilt.footer_html)) {
    const response = await fetch(src).catch(() => null);
    if (response?.ok) images[src] = new Uint8Array(await response.arrayBuffer());
  }
  const made = await buildDocumentPdf({ title, header: rebuilt.header_html, body: rebuilt.body_html, footer: rebuilt.footer_html, values: {}, brackets: true, sample: false, images });
  if (made.unsupported) throw new Error(`The PDF cannot print "${made.unsupported}". Make it editable and change that text first.`);
  const { fields, missing } = placeBoxes(template.fields, made.fields);
  if (missing.length) throw new Error(`These boxes are not in the standard form, so it was not saved: ${missing.join(", ")}. Make it editable and add them, or keep the uploaded PDF.`);
  return { bytes: made.bytes, fields, pages: made.pages };
}

/**
 * ONE-NEW-DOCUMENT: a new upload's words, tables and boxes as a standard-form draft. Its boxes are found and linked as on the PDF editor
 * (a record detail prints as a blue variable, anything else becomes a box the signer fills in); the first heading is the title.
 */
export async function uploadToStandard(bytes: Uint8Array, audience: string, fallbackTitle: string): Promise<{ title: string; header_html: string; body_html: string; footer_html: string }> {
  if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new Error("Choose a PDF. A Word document can be saved as a PDF first.");
  const { boxesToFields, boxTargets, readBoxes } = await import("@/lib/documentBoxMap");
  const fields = boxesToFields(await readBoxes(bytes, null), boxTargets(audience, null), "signer");
  const read = await pdfToDocumentHtml(bytes, fields as never);
  const first = read.html.match(/^<h2>(.*?)<\/h2>\n?/);
  const title = first ? new DOMParser().parseFromString(first[1], "text/html").body.textContent?.trim() || fallbackTitle : fallbackTitle;
  const body = first ? read.html.slice(first[0].length) : read.html;
  if (!body.trim()) throw new Error("No words could be read from this PDF (it may be a scan). Start blank and type it, or upload a PDF made from a document.");
  const rebuilt = await rebuildDocument({ id: "", name: title, title, kind: "text", category: "other", audience, body_html: body, body: null, header_html: "", footer_html: "", fields: [], roles: [] } as never);
  return { title, ...rebuilt };
}

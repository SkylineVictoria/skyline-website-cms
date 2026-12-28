// STUDIO-REMAINING: the text of a PDF read on this device (used by Import a file and the policy writer's upload).
import { sanitizeRichHtml } from "../../supabase/functions/_shared/rich-html";

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);

/** The text of a PDF as paragraphs (one per line of the page), for a starting draft. */
export async function pdfToHtml(bytes: Uint8Array): Promise<string> {
  const [pdf, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdf.getDocument({ data: bytes.slice() }).promise;
  const out: string[] = [];
  // rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): a PDF of up to 60 pages can be brought in; no configurable value.
  for (let n = 1; n <= Math.min(doc.numPages, 60); n++) {
    const text = await (await doc.getPage(n)).getTextContent();
    let line = "";
    for (const it of text.items as Array<{ str?: string; hasEOL?: boolean }>) { line += it.str ?? ""; if (it.hasEOL) { if (line.trim()) out.push(`<p>${esc(line.trim())}</p>`); line = ""; } }
    if (line.trim()) out.push(`<p>${esc(line.trim())}</p>`);
  }
  if (!out.length) throw new Error("No text was found in this PDF (it may be a scan). Use the Word file, or type the document in.");
  return sanitizeRichHtml(out.join(""));
}

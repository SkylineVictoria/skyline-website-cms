import { sha256Hex } from "@/lib/assessment/pdfTemplate/api";

/** DYNAMIC-DOCUMENTS: a blank PDF or Word document, read in the browser: its text, or pictures of its pages when it is a scan. */
export interface BlankDocument { file: File; sha256: string; text: string; pages: string[] }
const MAX_PAGES = 12;
const MAX_PICTURES = 5_000_000;

export async function readBlankDocument(file: File): Promise<BlankDocument> {
  // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): the size a document can have on the way to the server (its own limit); no configurable value.
  if (file.size > 7 * 1024 * 1024) throw new Error("Choose a file of 7 MB or smaller.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha256 = await sha256Hex(bytes);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const { docxToTemplateHtml } = await import("@/lib/docxImport");
    const { html } = await docxToTemplateHtml(bytes);
    const text = new DOMParser().parseFromString(html.replace(/<\/(p|td|th|li|h\d|tr)>|<br\s*\/?>/g, "$&\n"), "text/html").body.textContent ?? "";
    return { file, sha256, text: text.replace(/\n{3,}/g, "\n\n").trim(), pages: [] };
  }
  if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new Error("Choose a PDF or a Word (.docx) document.");
  const [pdf, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({ data: bytes.slice() });
  try {
    const doc = await task.promise;
    const lines: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const notes = await page.getAnnotations() as Array<{ fieldType?: string; fieldValue?: unknown; fieldName?: string; alternativeText?: string }>;
      if (notes.some((a) => (a.fieldType === "Tx" && String(a.fieldValue ?? "").trim() !== "") || (a.fieldType === "Sig" && a.fieldValue))) throw new Error("This document is filled in or signed. Use the blank one.");
      const items = (await page.getTextContent()).items as Array<{ str?: string; hasEOL?: boolean }>;
      lines.push(items.map((i) => (i.str ?? "") + (i.hasEOL ? "\n" : " ")).join(""), notes.filter((a) => a.fieldType).map((a) => a.alternativeText || a.fieldName || "").filter(Boolean).join("\n"));
    }
    const text = lines.join("\n").replace(/[ \t]+/g, " ").trim();
    const pages: string[] = [];
    // a scan has (nearly) no text: its pages are sent as pictures
    if (text.length < 200) for (let n = 1, size = 0; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1100 / page.getViewport({ scale: 1 }).width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
      const picture = canvas.toDataURL("image/jpeg", 0.7);
      canvas.width = 0;
      if ((size += picture.length) > MAX_PICTURES) break;
      pages.push(picture);
    }
    if (!text && !pages.length) throw new Error("Nothing could be read in this file.");
    return { file, sha256, text, pages };
  } finally { void task.destroy(); }
}

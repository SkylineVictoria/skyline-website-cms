// rule-policy: technical pdf-to-standard 2026-12-24 owner (PDF-TO-STANDARD): reads an uploaded PDF's wording and boxes into an editable draft; no configurable value.
// PDF-TO-STANDARD (owner 2026-12-24: "we extract variable and language from doc and u create one version"): the words of an uploaded
// PDF, line by line, with each of its boxes put where it sits on the page: a box the office fills becomes its {{variable}}, a box the
// signer fills becomes a [Label] the signer types in. Signature boxes are left out: the signing adds the signer's signature itself.
// Nothing is saved here; the result opens in the editor as a new document.
import type { TemplateField } from "@/lib/signingApi";

interface Piece { x: number; y: number; h: number; text: string; box?: boolean }
interface TextItem { str: string; transform: number[]; width: number; height: number }

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const BULLET = /^[•▪●◦‣\-–]\s*/;

/** The token a box becomes in the written document (null: left out). */
export function boxToken(f: TemplateField & { key?: string }): string | null {
  if (f.type === "signature") return null;
  const value = String(f.value ?? "").trim();
  if (f.role === "sender") {
    if (/^\{\{\s*[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?\s*\}\}$/.test(value)) return value.replace(/\s+/g, "");
    const key = String(f.key ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^[^a-z]+/, "");
    return key ? `{{${key.slice(0, 40)}}}` : null;
  }
  const label = String(f.label ?? f.key ?? "").replace(/[[\]{}]/g, "").trim();
  return label ? `[${label.slice(0, 60)}]` : null;
}

/** Lines of one page: text pieces and boxes grouped by height on the page, left to right. */
function linesOf(pieces: Piece[]): Piece[][] {
  const sorted = pieces.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Piece[][] = [];
  for (const p of sorted) {
    const line = lines.find((l) => Math.abs(l[0].y - p.y) <= Math.max(l[0].h, p.h, 0.006) * 0.6);
    if (line) line.push(p); else lines.push([p]);
  }
  for (const l of lines) l.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => a[0].y - b[0].y);
}

/** The PDF's wording as simple HTML (paragraphs, headings, lists) with its boxes as variables, and the tokens used. */
export async function pdfToDocumentHtml(bytes: Uint8Array, fields: ReadonlyArray<TemplateField & { key?: string }>): Promise<{ html: string; tokens: string[] }> {
  const [pdf, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const out: string[] = [];
  const tokens = new Set<string>();
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const view = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const pieces: Piece[] = [];
      for (const raw of content.items as unknown as TextItem[]) {
        if (typeof raw.str !== "string" || !raw.str.trim()) continue;
        const h = Math.abs(raw.height || raw.transform[3] || 10);
        pieces.push({ x: raw.transform[4] / view.width, y: 1 - (raw.transform[5] + h / 2) / view.height, h: h / view.height, text: raw.str });
      }
      for (const f of fields.filter((x) => Number(x.page) === n)) {
        const token = boxToken(f);
        if (!token) continue;
        tokens.add(token);
        pieces.push({ x: f.x, y: f.y + f.h / 2, h: Math.min(f.h, 0.02), text: token, box: true });
      }
      const lines = linesOf(pieces);
      const heights = pieces.filter((p) => !p.box).map((p) => p.h).sort((a, b) => a - b);
      const body = heights[Math.floor(heights.length / 2)] ?? 0.012;
      let para: string[] = [];
      let list: string[] = [];
      let last: Piece[] | null = null;
      const flush = () => {
        if (para.length) out.push(`<p>${para.join(" ")}</p>`);
        if (list.length) out.push(`<ul>${list.map((li) => `<li>${li}</li>`).join("")}</ul>`);
        para = []; list = [];
      };
      for (const line of lines) {
        const text = line.map((p) => (p.box ? p.text : escape(p.text))).join(" ").replace(/\s+/g, " ").trim();
        if (!text) continue;
        const words = line.filter((p) => !p.box);
        const size = words.length ? Math.max(...words.map((p) => p.h)) : body;
        const gap = last ? line[0].y - last[0].y : 0;
        if (words.length && size > body * 1.15 && text.length < 120) { flush(); out.push(`<h2>${text}</h2>`); last = line; continue; }
        if (BULLET.test(text)) { if (para.length) { out.push(`<p>${para.join(" ")}</p>`); para = []; } list.push(text.replace(BULLET, "")); last = line; continue; }
        if (list.length || (last && gap > body * 2.2)) flush();
        // A form line (one with a box, or a label ending in a colon) stands on its own line.
        if (line.some((p) => p.box) || /:$/.test(text)) { flush(); out.push(`<p>${text}</p>`); last = line; continue; }
        para.push(text);
        last = line;
      }
      flush();
    }
  } finally { void task.destroy(); }
  return { html: out.join("\n"), tokens: [...tokens] };
}

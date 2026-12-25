// rule-policy: technical pdf-to-standard 2026-12-24 owner (PDF-TO-STANDARD): reads an uploaded PDF's wording and boxes into an editable draft; no configurable value.
// PDF-TO-STANDARD (owner 2026-12-24: "we extract variable and language from doc and u create one version"): the words of an uploaded
// PDF with each of its boxes put where it sits on the page: a box the office fills becomes its {{variable}}, a box the signer fills
// becomes a [Label] the signer types in. Signature boxes are left out: the signing adds the signer's signature itself.
// Tables drawn on the PDF (found with the workbook reader's closed boxes) stay tables; the PDF's own letterhead and footer lines are
// left out, because the standard letterhead replaces them. Nothing is saved here; the result opens in the editor as a new document.
import type { TemplateField } from "@/lib/signingApi";
import type { Box, PageText } from "@/lib/assessment/pdfTemplate/pageModel";
import { lookupVariable } from "../../supabase/functions/_shared/template-variables";

interface Piece { x: number; y: number; h: number; text: string; box?: boolean }

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const BULLET = /^[•▪●◦‣\-–]\s*/;
/** Lines of a letterhead or a page footer: an address, contact details, codes, the page number, the form's version. */
const CHROME_LINE = /(\bRTO\b|\bCRICOS\b|\bABN\b|phone|email|www\.|@|\blevel \d|\bstreet\b|\b(VIC|NSW|QLD|WA|SA|TAS|ACT|NT)\b.*\d{4}|page \d+ of \d+|\bversion\b)/i;

/** The token a box becomes in the written document (null: left out). */
export function boxToken(f: TemplateField & { key?: string | null }): string | null {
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

/** Lines: pieces grouped by height on the page, left to right. */
export function linesOf(pieces: Piece[]): Piece[][] {
  const sorted = pieces.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Piece[][] = [];
  for (const p of sorted) {
    const line = lines.find((l) => Math.abs(l[0].y - p.y) <= Math.max(l[0].h, p.h, 0.006) * 0.6);
    if (line) line.push(p); else lines.push([p]);
  }
  for (const l of lines) l.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => a[0].y - b[0].y);
}
const lineText = (line: Piece[]) => line.map((p) => (p.box ? p.text : escape(p.text))).join(" ").replace(/\s+/g, " ").trim();

/** The page's letterhead band (top 12%) and footer band (bottom 7%): a line there that reads like contact details is left out. */
export function isChrome(p: Piece, line: string): boolean {
  return !p.box && (p.y < 0.12 || p.y > 0.93) && CHROME_LINE.test(line);
}

/** Cells of tables (fractions of the page) grouped into tables by touching edges; frames around other cells are dropped. */
export function tablesOf(cells: Box[]): Box[][] {
  const inner = cells.filter((c) => !cells.some((o) => o !== c && o.x >= c.x - 0.002 && o.y >= c.y - 0.002 && o.x + o.w <= c.x + c.w + 0.002 && o.y + o.h <= c.y + c.h + 0.002 && o.w * o.h < c.w * c.h));
  const touch = (a: Box, b: Box) => a.x <= b.x + b.w + 0.004 && b.x <= a.x + a.w + 0.004 && a.y <= b.y + b.h + 0.004 && b.y <= a.y + a.h + 0.004;
  const groups: Box[][] = [];
  for (const c of inner) {
    const hit = groups.filter((g) => g.some((o) => touch(o, c)));
    const merged = [c, ...hit.flat()];
    for (const h of hit) groups.splice(groups.indexOf(h), 1);
    groups.push(merged);
  }
  return groups.map((g) => g.sort((a, b) => a.y - b.y || a.x - b.x)).sort((a, b) => a[0].y - b[0].y);
}

/** One table as HTML: rows by top edge, a cell's lines joined with <br>, a cell spanning the table's width gets a colspan. */
export function tableHtml(cells: Box[], pieces: Piece[]): { html: string; used: Set<Piece> } {
  const used = new Set<Piece>();
  const rows: Box[][] = [];
  for (const c of cells) { const r = rows.find((row) => Math.abs(row[0].y - c.y) < 0.004); if (r) r.push(c); else rows.push([c]); }
  rows.forEach((r) => r.sort((a, b) => a.x - b.x));
  const cols = Math.max(...rows.map((r) => r.length));
  const html = rows.map((r) => `<tr>${r.map((c, i) => {
    // rule-policy: technical pdf-to-standard 2026-12-24 owner (CONVERT-REFEREE-FORM): the words and boxes inside a table cell make that cell's text; no configurable value.
    const mine = pieces.filter((p) => p.x + 0.002 >= c.x && p.x < c.x + c.w && p.y >= c.y && p.y <= c.y + c.h);
    mine.forEach((p) => used.add(p));
    // rule-policy: technical pdf-to-standard 2026-12-24 owner (CONVERT-REFEREE-FORM): a cell's lines are joined with line breaks and a short row's last cell spans the table; no configurable value.
    const text = linesOf(mine).map(lineText).filter(Boolean).join("<br>");
    const span = i === r.length - 1 && r.length < cols ? ` colspan="${cols - r.length + 1}"` : "";
    return `<td${span}>${text || "&nbsp;"}</td>`;
  }).join("")}</tr>`).join("");
  return { html: `<table>${html}</table>`, used };
}

/** The PDF's wording as simple HTML (paragraphs, headings, lists, tables) with its boxes as variables, and the tokens used. */
export async function pdfToDocumentHtml(bytes: Uint8Array, fields: ReadonlyArray<TemplateField & { key?: string | null }>): Promise<{ html: string; tokens: string[] }> {
  const [pdf, worker, { pageModel }, { closedBoxes }] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
    import("@/lib/assessment/pdfTemplate/pageModel"), import("@/lib/assessment/pdfTemplate/candidates")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const out: string[] = [];
  const tokens = new Set<string>();
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const m = await pageModel(pdf as never, await doc.getPage(n) as never, n);
      const pieces: Piece[] = m.texts.filter((t: PageText) => t.s.trim()).map((t: PageText) => ({ x: t.x / m.W, y: (t.y + t.h / 2) / m.H, h: t.h / m.H, text: t.s }));
      for (const f of fields.filter((x) => Number(x.page) === n)) {
        const token = boxToken(f);
        if (!token) continue;
        tokens.add(token);
        pieces.push({ x: f.x, y: f.y + f.h / 2, h: Math.min(f.h, 0.02), text: token, box: true });
      }
      // the PDF's own letterhead and footer: the standard letterhead replaces them
      const kept = linesOf(pieces).filter((l) => !isChrome(l[0], lineText(l))).flat();
      const tables = tablesOf(closedBoxes(m).filter((b: Box) => b.w < m.W * 0.98).map((b: Box) => ({ x: b.x / m.W, y: b.y / m.H, w: b.w / m.W, h: b.h / m.H })));
      const blocks: { y: number; html: string }[] = [];
      const inTable = new Set<Piece>();
      for (const t of tables) { const { html, used } = tableHtml(t, kept); used.forEach((p) => inTable.add(p)); blocks.push({ y: t[0].y, html }); }
      const lines = linesOf(kept.filter((p) => !inTable.has(p)));
      const heights = kept.filter((p) => !p.box).map((p) => p.h).sort((a, b) => a - b);
      const body = heights[Math.floor(heights.length / 2)] ?? 0.012;
      let para: string[] = []; let list: string[] = []; let at = 0;
      let last: Piece[] | null = null;
      const flush = () => {
        if (para.length) blocks.push({ y: at, html: `<p>${para.join(" ")}</p>` });
        if (list.length) blocks.push({ y: at, html: `<ul>${list.map((li) => `<li>${li}</li>`).join("")}</ul>` });
        para = []; list = [];
      };
      for (const line of lines) {
        const text = lineText(line);
        if (!text) continue;
        const words = line.filter((p) => !p.box);
        const size = words.length ? Math.max(...words.map((p) => p.h)) : body;
        const gap = last ? line[0].y - last[0].y : 0;
        if (!para.length && !list.length) at = line[0].y;
        if (words.length && size > body * 1.15 && text.length < 120) { flush(); blocks.push({ y: line[0].y, html: `<h2>${text}</h2>` }); last = line; continue; }
        if (BULLET.test(text)) { if (para.length) { blocks.push({ y: at, html: `<p>${para.join(" ")}</p>` }); para = []; } at = at || line[0].y; list.push(text.replace(BULLET, "")); last = line; continue; }
        if (list.length || (last && gap > body * 2.2) || tables.some((t) => t[0].y > (last?.[0].y ?? 0) && t[0].y < line[0].y)) { flush(); at = line[0].y; }
        // A form line (one with a box, or a label ending in a colon) stands on its own line.
        if (line.some((p) => p.box) || /:$/.test(text)) { flush(); blocks.push({ y: line[0].y, html: `<p>${text}</p>` }); last = line; continue; }
        para.push(text);
        last = line;
      }
      flush();
      out.push(...blocks.sort((a, b) => a.y - b.y).map((b) => b.html));
    }
  } finally { void task.destroy(); }
  return { html: out.join("\n"), tokens: [...tokens] };
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const AUTOMATIC = /^(page number|total pages|date|today's date|student initial)$/i;
const keyWords = (key: string) => key.replace(/[._]+/g, " ").replace(/\b(referee|form)$/i, "").trim().replace(/^\w/, (c) => c.toUpperCase());

/**
 * The document's HTML with its variables as coloured labels (the editor's chip colours): {{variables}} and [record details] blue,
 * [Page Number] / [Student Initial] / {{#if}} blocks purple (filled or decided automatically), any other [token] yellow (the signer fills it in).
 * `brackets` off: square brackets are plain text (a document that does not use [Variables]).
 */
export function withChips(html: string, labels: Record<string, string>, opts: { brackets?: boolean } = {}): string {
  const out = html
    .replace(/\{\{\s*#if\s+([a-z][a-z0-9_.]*)\s*\}\}/gi, (_, key: string) => `<span class="var-chip" data-block title="Shown only when this applies">If ${escAttr(labels[key] ?? keyWords(key))}</span>`)
    .replace(/\{\{\s*else\s*\}\}/gi, `<span class="var-chip" data-block>Otherwise</span>`)
    .replace(/\{\{\s*\/if\s*\}\}/gi, `<span class="var-chip" data-block>End</span>`)
    .replace(/\{\{\s*([a-z][a-z0-9_.]*)(?:\|[^}]*)?\s*\}\}/gi, (_, key: string) =>
      `<span class="var-chip" title="Filled from the record">${escAttr(labels[key] ?? keyWords(key))}</span>`);
  if (opts.brackets === false) return out;
  return out.replace(/\[([^[\]<>]{1,80})\]/g, (_, name: string) => {
    const spec = lookupVariable(name);
    if (AUTOMATIC.test(name.trim()) || spec?.render || spec?.field) return `<span class="var-chip" data-block title="Filled in automatically">${escAttr(spec?.name ?? name)}</span>`;
    if (spec) return `<span class="var-chip" title="Filled from the record">${escAttr(spec.name)}</span>`;
    return `<span class="var-chip" data-signer title="The signer fills this in">Signer fills in · ${escAttr(name)}</span>`;
  });
}

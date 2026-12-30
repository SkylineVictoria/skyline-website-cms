import { brandText } from "@/lib/brandText";
import { LETTER_CATEGORY, SCHOLARSHIP_LETTER_CATEGORY, isStudentLetterCategory } from "@/lib/offerLetters";
import { listTemplateParts, signingAdmin, type SigningTemplate } from "@/lib/signingApi";
import { supabase } from "@/pages/admin/lib/supabase";
import { richPlainText, sanitizeRichHtml } from "../../../../../supabase/functions/_shared/rich-html";
import { isTemplateType, sanitizeTemplateHtml, templateText, textToHtml } from "../../../../../supabase/functions/_shared/hr-template";
import { DOCUMENT_VERSION, typedVersion } from "../../../../../supabase/functions/_shared/document-version";
import { missingTokens } from "@/lib/templateVariablesUsed";
import { APPLICATION_FORM_CATEGORY } from "../../../../../supabase/functions/_shared/notification/application-form";

// ONE-DOCUMENT-FORM (owner 2026-12-24: "just grab variable and language from doc and create one template for each doc, forget current one
// and allow user to change templates"): every written document is rebuilt in one standard form. Its own wording and variables are kept
// word for word; its old design (fonts, colours, sizes, boxes, its own header and footer) is dropped for the standard letterhead, title
// and footer of its kind. The result is saved as a new version (the old one stays on file and can be restored) and can be edited freely.
// rules-register: ONE-DOCUMENT-FORM (fixedRules.ts)
// rule-policy: technical one-document-form 2026-12-24 owner (ONE-DOCUMENT-FORM): the standard layout of a rebuilt document; no configurable value.
const KEEP = new Set(["P", "H1", "H2", "H3", "UL", "OL", "LI", "STRONG", "B", "EM", "I", "U", "BR", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH"]);
const BLOCK = new Set(["DIV", "SECTION", "ARTICLE", "HEADER", "FOOTER", "BLOCKQUOTE", "H4", "H5", "H6", "PRE", "CENTER"]);

/** The wording of a document without its design: headings, paragraphs, lists, tables and bold / italic stay; every style goes. */
export function standardBody(html: string, title: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement;
  const clean = (el: Element) => {
    for (const child of [...el.children]) {
      clean(child);
      if (child.tagName === "IMG" || child.tagName === "STYLE" || child.tagName === "SCRIPT" || child.tagName === "HR") { child.remove(); continue; }
      if (KEEP.has(child.tagName)) {
        for (const attr of [...child.attributes]) if (!(attr.name === "colspan" || attr.name === "rowspan")) child.removeAttribute(attr.name);
        continue;
      }
      if (BLOCK.has(child.tagName)) {
        // A box or a sub-heading becomes a paragraph (or its own paragraphs when it holds some).
        const hasBlocks = [...child.children].some((c) => KEEP.has(c.tagName) && c.tagName !== "STRONG" && c.tagName !== "B" && c.tagName !== "EM" && c.tagName !== "I" && c.tagName !== "U" && c.tagName !== "BR");
        if (hasBlocks) { child.replaceWith(...child.childNodes); continue; }
        const p = doc.createElement(/^H[456]$/.test(child.tagName) ? "h3" : "p");
        p.append(...child.childNodes);
        child.replaceWith(p);
        continue;
      }
      child.replaceWith(...child.childNodes); // span, font, a, … : the text stays
    }
  };
  clean(root);
  // Empty paragraphs and lone line breaks are dropped; text outside any block becomes a paragraph.
  for (const node of [...root.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) { const p = doc.createElement("p"); p.textContent = node.textContent.trim(); node.replaceWith(p); }
    else if (node.nodeType === Node.TEXT_NODE) node.remove();
  }
  root.querySelectorAll("p, h1, h2, h3, li").forEach((el) => { if (!el.textContent?.trim()) el.remove(); });
  // One title at the top: the document's title, unless its text already starts with it.
  root.querySelectorAll("h1").forEach((h, i) => { if (i > 0) { const h2 = doc.createElement("h2"); h2.append(...h.childNodes); h.replaceWith(h2); } });
  const first = root.firstElementChild;
  const firstText = first?.textContent?.trim().toLowerCase() ?? "";
  if (title.trim() && !(firstText && firstText.replace(/\s+/g, " ") === title.trim().toLowerCase().replace(/\s+/g, " "))) {
    const h1 = doc.createElement("h1"); h1.textContent = title.trim(); root.prepend(h1);
  } else if (first && first.tagName !== "H1") { const h1 = doc.createElement("h1"); h1.append(...first.childNodes); first.replaceWith(h1); }
  else if (first?.tagName === "H1") { /* already the title */ }
  return root.innerHTML;
}

export type Rebuildable = SigningTemplate;
/** Which documents can be rebuilt: written ones (a PDF has no wording to take). */
export const canRebuild = (t: SigningTemplate) => t.kind !== "pdf";
// rule-policy: technical enrolment-form-look 2026-12-24 owner (ENROLMENT-FORM-LOOK): the enrolment form keeps its own design; no configurable value.
/** The enrolment form keeps its own design: Rebuild all leaves it out, and rebuilding it alone is confirmed beside the document now. */
export const keepsItsDesign = (t: Pick<SigningTemplate, "category">) => t.category === APPLICATION_FORM_CATEGORY;

let houseParts: Promise<{ header: string; footer: string }> | null = null;
const house = () => (houseParts ??= listTemplateParts().then((parts) => ({
  header: parts.find((p) => p.kind === "header" && p.name === brandText("SLIT house letterhead"))?.html ?? "",
  footer: parts.find((p) => p.kind === "footer" && p.name === brandText("SLIT house footer"))?.html ?? "",
}), () => ({ header: "", footer: "" })));

// rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): only a document the student signs has the initials blank; no configurable value.
/** The standard footer has a "Student Initial ____" blank: it stays only on the document the student signs and initials (the Letter of Offer). */
export const footerFor = (category: string, footer: string) => (category === LETTER_CATEGORY ? footer : footer.replace(/\s*[|·]\s*(?:Student Initial\s*_*|\[Student Initial\])/gi, ""));

// rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): the standard letterhead already prints the institute's details and the page number; no configurable value.
const LETTERHEAD_DETAIL = /^[{[\s]*(institute\.|page\.|document\.version|page number|total pages)/i;

/** Details only the old header or footer printed go into the footer's first line, before the page number: never a second line. */
export function footerWith(footer: string, details: string[]): string {
  if (!details.length) return footer;
  const text = details.join("  |  ");
  const page = footer.search(/Page\s+(\{\{\s*page\.number|\[Page Number\])/i);
  if (page >= 0) return `${footer.slice(0, page)}${text}  |  ${footer.slice(page)}`;
  const end = footer.search(/(<\/(span|strong|em|b|i)>)*<\/p>/i);
  return end >= 0 ? `${footer.slice(0, end)}  |  ${text}${footer.slice(end)}` : `<p>${text}</p>`;
}

/** The standard header and footer of a document's kind (none for HR letters and emails: they print the body only). */
async function standardFrame(t: SigningTemplate): Promise<{ header: string; footer: string } | null> {
  if (isTemplateType(t.category) || t.kind === "email") return null;
  if (isStudentLetterCategory(t.category) || t.category === APPLICATION_FORM_CATEGORY) {
    const title = (t.title || (t.category === SCHOLARSHIP_LETTER_CATEGORY ? "SCHOLARSHIP LETTER" : t.name)).toUpperCase();
    // rule-policy: technical one-document-form 2026-12-24 owner (ONE-DOCUMENT-FORM): one document form; no configurable value.
    const [h, f] = await Promise.all([supabase.rpc("letter_standard_header"), supabase.rpc("letter_standard_footer", { p_title: title, p_version: `Version ${DOCUMENT_VERSION}` })]);
    if (h.error || f.error) throw new Error("The standard letterhead could not be loaded. Please try again.");
    const footer = footerFor(t.category, String(f.data ?? ""));
    // PRINTED-VERSION: the enrolment form prints a version only when it already did
    // rule-policy: technical printed-version 2026-12-24 owner (PRINTED-VERSION): the version a document prints is a detail, never typed; no configurable value.
    const prints = t.category !== APPLICATION_FORM_CATEGORY || typedVersion(t.footer_html) !== null || (t.footer_html ?? "").includes("document.version");
    return { header: String(h.data ?? ""), footer: prints ? footer : footer.replace(`Version ${DOCUMENT_VERSION}  |  `, "") };
  }
  const frame = await house();
  return { header: frame.header, footer: footerFor(t.category, frame.footer) };
}

/** The document rebuilt in the standard form: its wording and variables, the standard frame of its kind. Nothing is saved. */
export async function rebuildDocument(t: SigningTemplate): Promise<{ body_html: string; header_html: string; footer_html: string }> {
  const source = t.body_html?.trim() ? t.body_html : textToHtml(t.body ?? "");
  const frame = await standardFrame(t);
  const hr = !frame;
  const body = standardBody(source, t.kind === "email" ? "" : hr ? (t.title ?? "") : (t.title || t.name));
  const rebuilt = { body_html: body, header_html: frame?.header ?? "", footer_html: frame?.footer ?? "" };
  // Every detail the old version filled is kept: one its old header or footer printed that the standard frame does not goes into the
  // footer's own line, so the flows that use the document still fill the same details.
  const missing = missingTokens([t.header_html ?? "", t.footer_html ?? "", source].join(" "), [rebuilt.header_html, rebuilt.footer_html, rebuilt.body_html].join(" ")).filter((x) => !LETTERHEAD_DETAIL.test(x));
  if (missing.length) {
    if (hr) rebuilt.body_html += `<p>${missing.join(" · ")}</p>`; else rebuilt.footer_html = footerWith(rebuilt.footer_html, missing);
  }
  return rebuilt;
}

/** Saves the rebuilt document as a new version through the same save as the editor (every check of the database applies). */
export async function saveRebuilt(t: SigningTemplate, rebuilt: { body_html: string; header_html: string; footer_html: string }): Promise<void> {
  // rule-policy: technical enrolment-form-look 2026-12-24 owner (ENROLMENT-FORM-LOOK): the enrolment form keeps its own design; no configurable value.
  if (keepsItsDesign(t)) throw new Error("The enrolment form keeps its own design. Rebuild it on its own, from its menu.");
  const hr = isTemplateType(t.category) || t.kind === "email";
  const student = isStudentLetterCategory(t.category) || t.category === APPLICATION_FORM_CATEGORY;
  const body_html = hr ? sanitizeTemplateHtml(rebuilt.body_html) : sanitizeRichHtml(rebuilt.body_html);
  await signingAdmin("template_save", t.id, {
    name: t.name, title: (t.kind === "email" ? t.subject ?? t.title : t.title) ?? t.name, subject: t.kind === "email" ? t.subject ?? null : null,
    body_html, body: hr ? templateText(body_html) : richPlainText(body_html).slice(0, 200000) || null, kind: t.kind,
    ...(hr ? {} : { header_html: sanitizeRichHtml(rebuilt.header_html), footer_html: sanitizeRichHtml(rebuilt.footer_html), bracket_variables: !student }),
    audience: student ? "student" : t.audience, category: t.category,
    signing_mode: t.signing_mode, expiry_days: t.expiry_days, reminder_days: t.reminder_days, roles: t.roles, fields: t.fields,
  });
}

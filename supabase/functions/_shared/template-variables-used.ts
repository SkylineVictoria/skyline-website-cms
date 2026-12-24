import { CURLY_TOKEN, isBlockMarker, parseCurly } from "./letter-variables.ts";

// Runtime-neutral (browser, Deno, Node tests): src/lib/templateVariablesUsed.ts re-exports it (template-variables.ts is the PDF token helper, a different file); document-signing checks AI designs with it.
/**
 * TEMPLATES-HUB (owner 2026-12-22: "allow to be replaced with same variable in case user dont like preview"): the variables a template
 * uses, read from every part of it ({{name}} placeholders and [Variable] tokens in the title, subject, text, header, footer and
 * sender-filled fields). A replacement must keep them, so it fills the same details as the template it replaces.
 * DOCUMENT-WORKFLOW-COMPATIBILITY (owner 2026-12-24): read with the letter renderer's own grammar, so {{key|modifier}} counts as {{key}}
 * (a changed modifier is a design change), {{course.name#1}} as its own course slot, and the repeating / conditional blocks
 * ({{#each courses}}, {{#each other_fees}}, {{#if multiple_courses}}, {{#if gst}}, {{#if discount}}) count too: dropping one is caught.
 */
export interface TemplateParts {
  title?: string | null; subject?: string | null; body?: string | null; body_html?: string | null;
  header_html?: string | null; footer_html?: string | null; fields?: Array<{ role?: string; value?: string }> | null;
}
export function usedVariables(t: TemplateParts): string[] {
  // the plain copy counts only where there is no formatted wording: beside one it may be older and name details no longer printed
  const text = [t.title, t.subject, t.body_html?.trim() ? null : t.body, t.body_html, t.header_html, t.footer_html, ...(t.fields ?? []).filter((f) => f.role === "sender").map((f) => f.value)]
    .filter(Boolean).join("\n").replace(/<[^>]+>/g, " ");
  const found = new Set<string>();
  for (const m of text.matchAll(CURLY_TOKEN)) {
    const inner = m[1].trim();
    // rule-policy: technical document-workflow-compatibility 2026-12-24 owner (DOCUMENT-WORKFLOW-COMPATIBILITY): opening blocks are part of what a document needs; no configurable value.
    if (isBlockMarker(inner)) { if (inner.startsWith("#")) found.add(`{{${inner.replace(/\s+/g, " ").toLowerCase()}}}`); continue; }
    const { key } = parseCurly(inner);
    // PRINTED-VERSION: the document's own version is filled by itself: it is never a detail a version gains or loses
    if (key.toLowerCase() === "document.version") continue;
    if (/^[a-z][\w.#]*$/i.test(key)) found.add(`{{${key}}}`);
  }
  for (const m of text.matchAll(/\[([A-Z][A-Za-z0-9 ]{1,40})\]/g)) found.add(`[${m[1].trim()}]`);
  return [...found].sort();
}
/** The variables of `before` that `after` no longer uses. */
export const droppedVariables = (before: string[], after: TemplateParts) => {
  const now = new Set(usedVariables(after));
  return before.filter((v) => !now.has(v));
};
